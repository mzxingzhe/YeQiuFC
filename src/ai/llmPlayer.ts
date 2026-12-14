import { storageGet, storageSet } from '../data/storage';
import {
  clampHeight,
  clampStat,
  clampTendency,
  computeOvrFromDetailed,
  deriveTraits,
  expandDetailedStats,
  inferPreferredFoot,
  summarizeDetailedToSix,
} from '../data/teams';
import {
  BlunderStyle,
  FoulStyle,
  PlayerDetailedStats,
  PlayerPlayStyle,
  PlayerProfile,
  PlayerStats,
  PlayerTrait,
  PreferredFoot,
  RoleGroup,
  TeamTactic,
} from '../game/types';

export interface LlmConfig {
  apiUrl: string;
  apiKey: string;
  model: string;
}

export interface LlmPreset {
  id: string;
  label: string;
  apiUrl: string;
  model: string;
  needKey: boolean;
}

export const LLM_PRESETS: LlmPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    apiUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    needKey: true,
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    apiUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-72B-Instruct',
    needKey: true,
  },
  {
    id: 'qwen',
    label: '通义千问',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    needKey: true,
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    apiUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    needKey: true,
  },
  {
    id: 'moonshot',
    label: 'Moonshot Kimi',
    apiUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    needKey: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    apiUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    needKey: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    apiUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    needKey: true,
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    apiUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
    needKey: false,
  },
];

const URL_STORAGE = 'campus_fifa_llm_api_url';
const KEY_STORAGE = 'campus_fifa_llm_api_key';
const MODEL_STORAGE = 'campus_fifa_llm_model';

export const DEFAULT_LLM_URL = 'https://api.deepseek.com/v1';
export const DEFAULT_LLM_MODEL = 'deepseek-chat';

export function loadLlmConfig(): LlmConfig {
  return {
    apiUrl: storageGet(URL_STORAGE) || DEFAULT_LLM_URL,
    apiKey: storageGet(KEY_STORAGE) ?? '',
    model: storageGet(MODEL_STORAGE) || DEFAULT_LLM_MODEL,
  };
}

export function saveLlmConfig(cfg: LlmConfig) {
  storageSet(URL_STORAGE, cfg.apiUrl.trim().replace(/\/+$/, '') || DEFAULT_LLM_URL);
  storageSet(KEY_STORAGE, cfg.apiKey.trim());
  storageSet(MODEL_STORAGE, cfg.model.trim() || DEFAULT_LLM_MODEL);
}

/**
 * Resolves ANY user-entered API URL into the right chat endpoint & protocol:
 * - Full endpoints ending in `/chat/completions`, `/messages`, `/responses` are used as-is.
 * - Base URLs like `https://xxx.com`, `https://xxx.com/v1`, `https://xxx.com/api/paas/v4`
 *   automatically resolve to `<base>/v1/chat/completions` or `<base>/chat/completions`.
 */
function resolveLlmEndpoint(rawUrl: string): {
  endpoint: string;
  modelsUrl: string;
  protocol: 'openai' | 'anthropic' | 'responses';
} {
  const clean = (rawUrl.trim() || DEFAULT_LLM_URL).replace(/\/+$/, '');
  if (/\/messages$/i.test(clean) || (/anthropic\.com/i.test(clean) && !/\/chat\/completions$/i.test(clean))) {
    const endpoint = /\/messages$/i.test(clean)
      ? clean
      : /\/v\d+$/i.test(clean)
      ? `${clean}/messages`
      : `${clean}/v1/messages`;
    const base = endpoint.replace(/\/messages$/i, '');
    return { endpoint, modelsUrl: `${base}/models`, protocol: 'anthropic' };
  }
  if (/\/responses$/i.test(clean)) {
    const base = clean.replace(/\/responses$/i, '');
    return { endpoint: clean, modelsUrl: `${base}/models`, protocol: 'responses' };
  }
  if (/\/chat\/completions$/i.test(clean)) {
    const base = clean.replace(/\/chat\/completions$/i, '');
    return { endpoint: clean, modelsUrl: `${base}/models`, protocol: 'openai' };
  }
  // Base URL: if it already ends with /v1, /v2, /v3, /v4, /compatible-mode/v1, append /chat/completions directly
  if (/\/v\d+(?:alpha|beta)?$/i.test(clean) || /\/openai$/i.test(clean)) {
    return {
      endpoint: `${clean}/chat/completions`,
      modelsUrl: `${clean}/models`,
      protocol: 'openai',
    };
  }
  return {
    endpoint: `${clean}/v1/chat/completions`,
    modelsUrl: `${clean}/v1/models`,
    protocol: 'openai',
  };
}

function isLocalhostUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url);
}

/** Robustly strips <think>...</think> reasoning tags & markdown code fences, then extracts JSON. */
function extractJSON(text: string): unknown {
  let cleaned = text.trim();
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    // Fallback: slice outermost { ... } object
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1));
    }
    throw new Error('模型返回的文本不是有效 JSON，请重试或更换指令跟随更好的模型。');
  }
}

async function callUniversalLlmJSON(prompt: string, config: LlmConfig): Promise<unknown> {
  const apiUrl = config.apiUrl.trim();
  const apiKey = config.apiKey.trim();
  const model = config.model.trim();
  if (!apiUrl) throw new Error('请先填写接口地址。');
  if (!model) throw new Error('请先填写模型名称，或点击拉取模型选择。');
  if (!apiKey && !isLocalhostUrl(apiUrl)) {
    throw new Error('请先填写 API Key（本地模型可留空）。');
  }

  const { endpoint, protocol } = resolveLlmEndpoint(apiUrl);
  const sysMsg =
    '你是精通中国校园足球的数值策划师，必须只输出严格合法的 JSON 对象，不要包含任何多余的说明文字或 Markdown 围栏。';

  if (protocol === 'anthropic') {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
    if (apiKey) headers['x-api-key'] = apiKey;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0.7,
        system: sysMsg,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(await formatHttpError(res));
    const data = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
    const text = data.content?.find((c) => typeof c.text === 'string')?.text ?? '';
    if (!text) throw new Error('模型未返回有效文本内容。');
    return extractJSON(text);
  }

  if (protocol === 'responses') {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        instructions: sysMsg,
        input: prompt,
        temperature: 0.7,
      }),
    });
    if (!res.ok) throw new Error(await formatHttpError(res));
    const data = (await res.json()) as {
      output_text?: string;
      output?: Array<{ content?: Array<{ text?: string }> }>;
    };
    const text = data.output_text ?? data.output?.[0]?.content?.[0]?.text ?? '';
    if (!text) throw new Error('模型未返回有效文本内容。');
    return extractJSON(text);
  }

  // Universal OpenAI-compatible Chat Completions (with automatic fallback if response_format is rejected!)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const doPost = (withJsonFormat: boolean) => {
    const body: Record<string, unknown> = {
      model,
      temperature: 0.72,
      messages: [
        { role: 'system', content: sysMsg },
        { role: 'user', content: prompt },
      ],
    };
    if (withJsonFormat) {
      body.response_format = { type: 'json_object' };
    }
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  };

  let res = await doPost(true);
  if (!res.ok && (res.status === 400 || res.status === 422)) {
    // Many relays / reasoning models reject response_format; retry seamlessly without it
    res = await doPost(false);
  }
  if (!res.ok) throw new Error(await formatHttpError(res));

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const rawContent = data.choices?.[0]?.message?.content;
  const text =
    typeof rawContent === 'string'
      ? rawContent
      : Array.isArray(rawContent)
      ? rawContent.map((p) => p.text ?? '').join('')
      : '';
  if (!text) {
    throw new Error('大模型 API 未返回有效内容，请检查模型名称或 API 地址。');
  }
  return extractJSON(text);
}

async function formatHttpError(res: Response): Promise<string> {
  let detail = `${res.status} ${res.statusText}`;
  try {
    const j = (await res.json()) as { error?: { message?: string } | string; message?: string };
    if (typeof j.error === 'string') detail = j.error;
    else if (j.error?.message) detail = j.error.message;
    else if (j.message) detail = j.message;
  } catch {
    // ignore
  }
  return `大模型 API 请求失败：${detail}`;
}

/** Fetches available model IDs from `<baseUrl>/models` so the user can pick without memorizing names. */
export async function fetchAvailableModels(config: LlmConfig): Promise<string[]> {
  const { modelsUrl, protocol } = resolveLlmEndpoint(config.apiUrl);
  const headers: Record<string, string> = {};
  if (config.apiKey.trim()) {
    if (protocol === 'anthropic') {
      headers['x-api-key'] = config.apiKey.trim();
      headers['anthropic-version'] = '2023-06-01';
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    } else {
      headers.Authorization = `Bearer ${config.apiKey.trim()}`;
    }
  }
  const res = await fetch(modelsUrl, { method: 'GET', headers });
  if (!res.ok) throw new Error(await formatHttpError(res));
  const data = (await res.json()) as { data?: Array<{ id?: string }>; models?: Array<{ id?: string; name?: string }> };
  const list = (data.data ?? data.models ?? [])
    .map((m) => String(m.id ?? (m as { name?: string }).name ?? '').trim())
    .filter(Boolean);
  if (list.length === 0) {
    throw new Error('该接口未返回模型列表，请手动输入模型名称。');
  }
  return Array.from(new Set(list)).sort();
}

/** Quick connectivity test against the configured API endpoint & model. */
export async function testLlmConnection(config: LlmConfig): Promise<string> {
  const t0 = performance.now();
  await callUniversalLlmJSON('请只回复这个 JSON：{"ok":true,"msg":"pong"}', config);
  const ms = Math.round(performance.now() - t0);
  return `连接正常，模型 ${config.model} 耗时 ${ms} ms`;
}

const VALID_ROLES: RoleGroup[] = ['GK', 'DEF', 'MID', 'FWD'];
const VALID_POSITIONS = ['GK', 'LB', 'CB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'ST'];
const VALID_TRAITS: PlayerTrait[] = [
  'NO_AERIAL',
  'NO_DEFENSE',
  'CLUMSY_FEET',
  'BALL_HOG',
  'LOW_STAMINA',
  'CARRY_STAR',
  'AERIAL_TOWER',
  'PLAYMAKER',
  'SPEEDSTER',
];
const VALID_PLAY_STYLES: PlayerPlayStyle[] = [
  'balanced',
  'dribble_solo',
  'pass_master',
  'poacher',
  'long_shooter',
  'wing_crosser',
  'target_man',
  'destroyer',
  'lazy_walker',
];
const VALID_TACTICS: TeamTactic[] = [
  'tiki_taka',
  'aerial_cross',
  'feed_carry',
  'flair_attack',
  'chaos_fun',
];
const VALID_BLUNDERS: BlunderStyle[] = [
  'random',
  'air_kick',
  'step_on_ball',
  'shin_bounce',
  'sky_clearance',
  'own_goal_panic',
  'header_whiff',
  'left_foot_curse',
  'trip_shoelace',
  'butter_fingers',
];
const VALID_FOULS: FoulStyle[] = [
  'jersey_pull',
  'ankle_trip',
  'shoulder_barge',
  'reckless_slide',
  'handball_panic',
  'clean_nudge',
];

function roleFromPosition(pos: string): RoleGroup {
  if (pos === 'GK') return 'GK';
  if (['LB', 'CB', 'RB'].includes(pos)) return 'DEF';
  if (['LW', 'RW', 'ST'].includes(pos)) return 'FWD';
  return 'MID';
}

function sanitizePlayerJSON(
  raw: Record<string, unknown>,
  fallbackId: string,
  fallbackNum: number
): {
  player: PlayerProfile;
  reasoning: string;
} {
  const posRaw = String(raw.position ?? 'CM').toUpperCase();
  const position = VALID_POSITIONS.includes(posRaw) ? posRaw : 'CM';
  const roleRaw = String(raw.role ?? '').toUpperCase() as RoleGroup;
  const role: RoleGroup = VALID_ROLES.includes(roleRaw) ? roleRaw : roleFromPosition(position);

  const sRaw = (raw.stats ?? {}) as Record<string, unknown>;
  const dRaw = (raw.detailed ?? {}) as Record<string, unknown>;

  const legacyStats: PlayerStats = {
    pac: clampStat(Number(sRaw.pac ?? dRaw.speed ?? 12)),
    dri: clampStat(Number(sRaw.dri ?? dRaw.dribbling ?? 12)),
    pas: clampStat(Number(sRaw.pas ?? dRaw.passAccuracy ?? 12)),
    sho: clampStat(Number(sRaw.sho ?? dRaw.shotAccuracy ?? 12)),
    def: clampStat(Number(sRaw.def ?? dRaw.defending ?? dRaw.gkReflexes ?? 12)),
    air: clampStat(Number(sRaw.air ?? dRaw.heading ?? dRaw.gkAerial ?? 12)),
  };

  const psRaw = String(raw.playStyle ?? 'balanced') as PlayerPlayStyle;
  const playStyle: PlayerPlayStyle = VALID_PLAY_STYLES.includes(psRaw) ? psRaw : 'balanced';

  const blRaw = String(raw.signatureBlunder ?? 'random') as BlunderStyle;
  const signatureBlunder: BlunderStyle = VALID_BLUNDERS.includes(blRaw) ? blRaw : 'random';

  const flRaw = String(raw.foulStyle ?? 'jersey_pull') as FoulStyle;
  const foulStyle: FoulStyle = VALID_FOULS.includes(flRaw) ? flRaw : 'jersey_pull';

  const heightCm = clampHeight(Number(raw.heightCm ?? 176) || 176);
  const rawPhys = Number(dRaw.physique ?? raw.physique);
  const foulTendency = clampTendency(Number(raw.foulTendency ?? 4) || 4);

  const rawTraits = Array.isArray(raw.traits) ? raw.traits : [];
  const filteredTraits = rawTraits
    .map((t) => String(t))
    .filter((t): t is PlayerTrait => VALID_TRAITS.includes(t as PlayerTrait));

  const partialDetailed: Partial<PlayerDetailedStats> = {};
  const detKeys: Array<keyof PlayerDetailedStats> = [
    'physique', 'strength', 'speed', 'agility', 'stamina',
    'dribbling', 'firstTouchGround', 'firstTouchAir', 'heading',
    'passAccuracy', 'passPower', 'curve', 'vision', 'weakFoot',
    'shotAccuracy', 'shotPower', 'composure',
    'defending', 'tackling', 'positioning', 'aggression',
    'gkReflexes', 'gkPositioning', 'gkHandling', 'gkAerial', 'gkRushing', 'gkKickPower', 'gkKickAccuracy',
  ];
  for (const k of detKeys) {
    const v = Number(dRaw[k]);
    if (Number.isFinite(v) && v > 0) partialDetailed[k] = clampStat(v);
  }
  if (Number.isFinite(rawPhys) && rawPhys > 0 && !partialDetailed.physique) {
    partialDetailed.physique = clampStat(rawPhys);
  }

  const detailed = expandDetailedStats(role, legacyStats, {
    seed: fallbackId,
    physique: partialDetailed.physique,
    heightCm,
    traits: filteredTraits,
    playStyle,
    position,
    partial: partialDetailed,
  });
  const stats = summarizeDetailedToSix(role, detailed);
  const ovr = computeOvrFromDetailed(role, detailed);
  const traits = deriveTraits(ovr, stats, filteredTraits, detailed);

  const pfRaw = String(raw.preferredFoot ?? '').toLowerCase();
  const preferredFoot: PreferredFoot =
    pfRaw === 'left' || pfRaw === 'right' || pfRaw === 'both'
      ? pfRaw
      : inferPreferredFoot(position, fallbackId);

  const number = Math.max(1, Math.min(99, Math.round(Number(raw.number ?? fallbackNum) || fallbackNum)));
  const name = String(raw.name ?? '校园新星').trim().slice(0, 12) || '校园新星';
  const bio = String(raw.bio ?? '').trim().slice(0, 80);
  const reasoning = String(raw.reasoning ?? bio ?? '已按描述完成全套细分属性、身高与踢法建模。').trim();

  return {
    player: {
      id: fallbackId,
      name,
      number,
      position,
      role,
      stats,
      detailed,
      preferredFoot,
      ovr,
      heightCm,
      physique: detailed.physique,
      traits,
      playStyle,
      signatureBlunder,
      foulStyle,
      foulTendency,
      inEightSide: true,
      bio,
    },
    reasoning,
  };
}

const RATING_RULES_PROMPT = `
你是一位精通草根与校园足球的球探与《野球FC》数值策划师。
游戏采用【1–30 能力值分层体系】，严格遵守以下档位与物理门槛：
- 1–4 分（纯菜鸟）：带球能力≤4带几步就趟大出界、停地面球≤4停球三米远、传球精度<8根本兜不起高空球。
- 5–15 分（半吊子）：偏科短板明显！比如传球力道低踢不远、停高空球≤7停飞、防守≤7被一步过、耐力≤7跑几秒就喘。
- 16–25 分（校队骨干）：各项扎实，能流畅踢比赛。
- 26–30 分（区/市队大腿）：降维打击核心（traits 加 CARRY_STAR）。

身高 heightCm 为真实厘米整数，范围 140–210（例如初中生145-168、常规175、高中高塔195、篮球队借来的205）。
惯用脚 preferredFoot: "right" | "left" | "both"

细分属性 detailed（每项严格为 1–30 整数）：
- 外场球员（role !== "GK"）填写全部 21 项：
  physique(身体体格), strength(力量), speed(速度), agility(爆发敏捷), stamina(耐力),
  dribbling(带球能力), firstTouchGround(停地面球), firstTouchAir(停高空球), heading(头球争顶),
  passAccuracy(传球精度,<8不能传高球), passPower(传球力道,决定最远距离), curve(弧线高球脚法), vision(传球视野), weakFoot(逆足能力),
  shotAccuracy(射门能力), shotPower(射门力道), composure(冷静心态),
  defending(防守能力), tackling(抢断能力), positioning(跑位意识), aggression(拼抢积极性)
- 门将（role === "GK"）填写 14 项：
  physique, strength, speed, agility, stamina, composure, weakFoot,
  gkReflexes(反应扑救), gkPositioning(门线站位), gkHandling(手型稳健防黄油手), gkAerial(高空摘球), gkRushing(出击果断), gkKickPower(开球力道), gkKickAccuracy(开球精度)

可选位置 position: "GK"|"LB"|"CB"|"RB"|"CDM"|"CM"|"CAM"|"LM"|"RM"|"LW"|"RW"|"ST"
可选角色 role: "GK"|"DEF"|"MID"|"FWD"
可选特质 traits（0-3个）: "NO_AERIAL"|"NO_DEFENSE"|"CLUMSY_FEET"|"BALL_HOG"|"LOW_STAMINA"|"CARRY_STAR"|"AERIAL_TOWER"|"PLAYMAKER"|"SPEEDSTER"
可选踢法 playStyle: "balanced"|"dribble_solo"|"pass_master"|"poacher"|"long_shooter"|"wing_crosser"|"target_man"|"destroyer"|"lazy_walker"
专属失误 signatureBlunder: "random"|"air_kick"|"step_on_ball"|"shin_bounce"|"sky_clearance"|"own_goal_panic"|"header_whiff"|"left_foot_curse"|"trip_shoelace"|"butter_fingers"
专属犯规 foulStyle: "jersey_pull"|"ankle_trip"|"shoulder_barge"|"reckless_slide"|"handball_panic"|"clean_nudge"
AI犯规倾向 foulTendency: 1–10整数
`;

export interface GeneratedPlayerResult {
  player: PlayerProfile;
  reasoning: string;
}

export async function generatePlayerWithLlm(
  description: string,
  config: LlmConfig,
  existingId: string,
  existingNumber: number
): Promise<GeneratedPlayerResult> {
  const prompt = `${RATING_RULES_PROMPT}

请根据用户描述生成严格合法的 JSON 对象：
用户描述：「${description}」

返回 JSON 示例结构：
{
  "name": "球员中文名或校园外号(2-6字)",
  "number": ${existingNumber},
  "position": "CM",
  "role": "MID",
  "heightCm": 176,
  "preferredFoot": "right",
  "detailed": {
    "physique": 14, "strength": 13, "speed": 16, "agility": 17, "stamina": 15,
    "dribbling": 16, "firstTouchGround": 16, "firstTouchAir": 12, "heading": 10,
    "passAccuracy": 17, "passPower": 14, "curve": 15, "vision": 18, "weakFoot": 11,
    "shotAccuracy": 13, "shotPower": 13, "composure": 15,
    "defending": 11, "tackling": 10, "positioning": 16, "aggression": 12
  },
  "traits": [],
  "playStyle": "balanced",
  "signatureBlunder": "random",
  "foulStyle": "jersey_pull",
  "foulTendency": 4,
  "bio": "一句接地气的校园球探评语(25字内)",
  "reasoning": "简短说明为什么给这些细分属性和踢法(45字内)"
}`;

  const parsed = (await callUniversalLlmJSON(prompt, config)) as Record<string, unknown>;
  return sanitizePlayerJSON(parsed, existingId, existingNumber);
}

export interface GeneratedSquadResult {
  name: string;
  shortName: string;
  badgeText: string;
  campusTag: string;
  styleTag: string;
  tactic: TeamTactic;
  description: string;
  primaryColor: string;
  secondaryColor: string;
  players: PlayerProfile[];
}

export async function generateFullSquadWithLlm(
  teamDescription: string,
  config: LlmConfig,
  teamId: string
): Promise<GeneratedSquadResult> {
  const prompt = `${RATING_RULES_PROMPT}

请根据球队描述一次性生成完整的 11 人首发阵容（第 1 名必须是 GK 门将 + 10 名外场球员，并选出 8 人作为八人制首发 inEightSide: true），输出严格合法 JSON：
球队描述：「${teamDescription}」

可选战术 tactic: "tiki_taka"|"aerial_cross"|"feed_carry"|"flair_attack"|"chaos_fun"
返回 JSON 格式：
{
  "name": "队名(4-10字)",
  "shortName": "简称(2-5字)",
  "badgeText": "队徽缩写(2-3字)",
  "campusTag": "校园定位标签",
  "styleTag": "风格简介(12字内)",
  "tactic": "tiki_taka",
  "description": "球队背景介绍(45字内)",
  "primaryColor": "#2563eb",
  "secondaryColor": "#fde047",
  "players": [
    {
      "name": "姓名", "number": 1, "position": "GK", "role": "GK",
      "heightCm": 184, "preferredFoot": "right",
      "detailed": { "physique": 16, "strength": 15, "speed": 13, "agility": 14, "stamina": 14, "composure": 15, "weakFoot": 9, "gkReflexes": 17, "gkPositioning": 16, "gkHandling": 14, "gkAerial": 15, "gkRushing": 14, "gkKickPower": 16, "gkKickAccuracy": 12 },
      "traits": [], "playStyle": "balanced", "signatureBlunder": "butter_fingers", "foulStyle": "jersey_pull", "foulTendency": 3, "inEightSide": true, "bio": "短评"
    }
  ]
}`;

  const parsed = (await callUniversalLlmJSON(prompt, config)) as Record<string, unknown>;
  const rawList = Array.isArray(parsed.players) ? parsed.players : [];
  if (rawList.length < 4) {
    throw new Error('模型返回的球员数量不足，请重试或补充描述。');
  }

  const players: PlayerProfile[] = rawList.slice(0, 11).map((item, idx) => {
    const rec = (item ?? {}) as Record<string, unknown>;
    const { player } = sanitizePlayerJSON(rec, `${teamId}_p${idx + 1}`, idx === 0 ? 1 : idx + 2);
    player.inEightSide = rec.inEightSide !== false && idx < 8;
    return player;
  });

  let eightCount = players.filter((p) => p.inEightSide).length;
  for (let i = 0; i < players.length && eightCount < 8; i++) {
    if (!players[i].inEightSide) {
      players[i].inEightSide = true;
      eightCount++;
    }
  }

  const tacticRaw = String(parsed.tactic ?? 'tiki_taka') as TeamTactic;
  const tactic: TeamTactic = VALID_TACTICS.includes(tacticRaw) ? tacticRaw : 'tiki_taka';
  const hexCheck = (v: unknown, fb: string) =>
    typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim() : fb;

  return {
    name: String(parsed.name ?? 'AI 自建校园队').trim().slice(0, 14),
    shortName: String(parsed.shortName ?? 'AI自建').trim().slice(0, 6),
    badgeText: String(parsed.badgeText ?? 'AI').trim().slice(0, 4),
    campusTag: String(parsed.campusTag ?? 'AI 球探定制战队').trim().slice(0, 16),
    styleTag: String(parsed.styleTag ?? '特色校园足球').trim().slice(0, 20),
    tactic,
    description: String(parsed.description ?? teamDescription).trim().slice(0, 100),
    primaryColor: hexCheck(parsed.primaryColor, '#2563eb'),
    secondaryColor: hexCheck(parsed.secondaryColor, '#fde047'),
    players,
  };
}

/**
 * Local offline heuristic parser fallback (works even without any API Key).
 */
export function generatePlayerOfflineFallback(
  description: string,
  existingId: string,
  existingNumber: number
): GeneratedPlayerResult {
  const d = description.toLowerCase();
  let base = 13;
  if (/市队|区队|大腿|青训|职业|降维|梅西|c罗|满级|无解/.test(d)) base = 27;
  else if (/校队|主力|挺会踢|比较会踢|高手|核心/.test(d)) base = 20;
  else if (/不会踢|菜鸟|萌新|凑数|第一次|躺平|摆烂|拖鞋/.test(d)) base = 3;

  let pos = 'CM';
  if (/门将|守门|扑球|gk/.test(d)) pos = 'GK';
  else if (/中卫|后卫|铁闸|cb/.test(d)) pos = 'CB';
  else if (/边后卫|左后|右后/.test(d)) pos = 'LB';
  else if (/后腰|扫荡|拦截/.test(d)) pos = 'CDM';
  else if (/前腰|组织|核心|10号/.test(d)) pos = 'CAM';
  else if (/边锋|边路|传中|下底/.test(d)) pos = 'LW';
  else if (/中锋|前锋|射手|高塔|抢点|9号/.test(d)) pos = 'ST';

  const role = roleFromPosition(pos);
  const s: PlayerStats = { pac: base, dri: base, pas: base, sho: base, def: base, air: base };
  const partial: Partial<PlayerDetailedStats> = {};
  const traits: PlayerTrait[] = [];
  let playStyle: PlayerPlayStyle = 'balanced';
  let preferredFoot: PreferredFoot = /左脚|黄金左脚/.test(d)
    ? 'left'
    : /双足|左右开弓/.test(d)
    ? 'both'
    : 'right';

  if (/快|百米|飞人|速度|冲刺|体育生/.test(d)) {
    s.pac = clampStat(s.pac + 7);
    partial.speed = clampStat(base + 9);
    partial.agility = clampStat(base + 7);
    traits.push('SPEEDSTER');
  }
  if (/爆发|灵活|敏捷|转身快|小快灵/.test(d)) {
    partial.agility = clampStat(base + 9);
  }
  if (/慢|胖|散步|养生|跑不动|体能差|体能脆|耐力差/.test(d)) {
    s.pac = clampStat(s.pac - 5);
    partial.stamina = clampStat(Math.min(6, base));
    partial.aggression = clampStat(Math.min(6, base));
    traits.push('LOW_STAMINA');
    playStyle = 'lazy_walker';
  }
  if (/不会带球|带不了球|带球差|踩球/.test(d)) {
    s.dri = clampStat(Math.min(4, base));
    partial.dribbling = clampStat(Math.min(4, base));
    traits.push('CLUMSY_FEET');
  } else if (/盘带|过人|花活|单干|独狼|闷头带/.test(d)) {
    s.dri = clampStat(s.dri + 6);
    partial.dribbling = clampStat(base + 8);
    playStyle = 'dribble_solo';
    if (/独|闷头/.test(d)) traits.push('BALL_HOG');
  }
  if (/不会传高球|传球差|踢不远|没劲/.test(d)) {
    partial.passAccuracy = clampStat(Math.min(6, base));
    partial.passPower = clampStat(Math.min(6, base));
    s.pas = clampStat(Math.min(6, base));
  } else if (/传球|组织|视野|直塞|节拍器|长传/.test(d)) {
    s.pas = clampStat(s.pas + 6);
    partial.passAccuracy = clampStat(base + 8);
    partial.vision = clampStat(base + 9);
    if (/长传|大脚/.test(d)) partial.passPower = clampStat(base + 9);
    traits.push('PLAYMAKER');
    playStyle = 'pass_master';
  }
  if (/弧线|香蕉|搓射|兜射/.test(d)) {
    partial.curve = clampStat(base + 9);
  }
  if (/远射|重炮|爆射|大力/.test(d)) {
    s.sho = clampStat(s.sho + 6);
    partial.shotPower = clampStat(base + 10);
    playStyle = 'long_shooter';
  } else if (/射门|抢点|吃饼|终结/.test(d)) {
    s.sho = clampStat(s.sho + 6);
    partial.shotAccuracy = clampStat(base + 8);
    partial.positioning = clampStat(base + 7);
    playStyle = 'poacher';
  }
  if (/冷静|大心脏|稳/.test(d)) partial.composure = clampStat(base + 8);
  if (/紧张|慌|心态差/.test(d)) partial.composure = clampStat(Math.min(6, base));
  if (/没逆足|纯右脚|纯左脚|逆足差/.test(d)) partial.weakFoot = clampStat(Math.min(5, base));

  if (/传中|下底|边路/.test(d)) {
    playStyle = 'wing_crosser';
    partial.curve = clampStat(base + 7);
  }
  if (/头球|高塔|空霸|争顶/.test(d)) {
    s.air = clampStat(s.air + 9);
    partial.heading = clampStat(base + 10);
    traits.push('AERIAL_TOWER');
    if (role === 'FWD') playStyle = 'target_man';
  }
  if (/不会高球|怕高球|冒顶|停不好高球/.test(d)) {
    s.air = clampStat(Math.min(6, base));
    partial.firstTouchAir = clampStat(Math.min(5, base));
    partial.heading = clampStat(Math.min(5, base));
    traits.push('NO_AERIAL');
  }
  if (/停球三米|不会停球|停地面球差/.test(d)) {
    partial.firstTouchGround = clampStat(Math.min(4, base));
  }
  if (/不会防守|不回防|漏人|防守差|一步过/.test(d)) {
    s.def = clampStat(Math.min(6, base));
    partial.defending = clampStat(Math.min(5, base));
    partial.tackling = clampStat(Math.min(6, base));
    traits.push('NO_DEFENSE');
  } else if (/铁闸|铲球|防守强|硬汉|抢断/.test(d)) {
    s.def = clampStat(s.def + 7);
    partial.defending = clampStat(base + 8);
    partial.tackling = clampStat(base + 8);
    partial.aggression = clampStat(base + 7);
    playStyle = 'destroyer';
  }

  let heightCm = role === 'GK' ? 182 : role === 'DEF' ? 179 : 176;
  let physique = clampStat(base + (role === 'DEF' ? 3 : 0));
  let signatureBlunder: BlunderStyle = role === 'GK' ? 'butter_fingers' : 'shin_bounce';
  let foulStyle: FoulStyle = 'jersey_pull';
  let foulTendency = 4;

  const hMatch = d.match(/2米(\d{1,2})|2\.(\d{2})|1米(\d{2})|1\.(\d{2})|(\d{3})\s*cm/);
  if (hMatch) {
    if (hMatch[5]) heightCm = clampHeight(Number(hMatch[5]));
    else if (hMatch[1] || hMatch[2]) heightCm = clampHeight(200 + Number((hMatch[1] || hMatch[2]).padEnd(2, '0')));
    else heightCm = clampHeight(100 + Number(hMatch[3] || hMatch[4]));
  } else if (/高塔|高大|大汉|壮汉|空霸|巨人/.test(d)) {
    heightCm = 194;
    physique = clampStat(physique + 9);
  } else if (/个子矮|矮小|初中|小学|瘦小|小快灵/.test(d)) {
    heightCm = 158;
    physique = clampStat(physique - 6);
  }

  if (/强壮|大汉|坦克|肌肉|身体好|撞人|铁山靠|力量/.test(d)) {
    physique = clampStat(physique + 8);
    partial.strength = clampStat(base + 9);
    foulStyle = 'shoulder_barge';
  } else if (/瘦弱|单薄|一撞就飞/.test(d)) {
    physique = clampStat(Math.min(8, physique));
    partial.strength = clampStat(Math.min(8, base));
  }

  if (/黄油手|脱手/.test(d)) {
    signatureBlunder = 'butter_fingers';
    partial.gkHandling = clampStat(Math.min(5, base));
  } else if (/门神|神扑/.test(d)) {
    partial.gkReflexes = clampStat(base + 9);
    partial.gkHandling = clampStat(base + 8);
  } else if (/踢空|抡空/.test(d)) signatureBlunder = 'air_kick';
  else if (/踩球|滑倒/.test(d)) signatureBlunder = 'step_on_ball';
  else if (/飞机|打飞/.test(d)) signatureBlunder = 'sky_clearance';
  else if (/绊倒|左脚绊右脚/.test(d)) signatureBlunder = 'trip_shoelace';
  else if (/逆足|踢呲/.test(d)) signatureBlunder = 'left_foot_curse';
  else if (/冒顶|怕高球|不会高球/.test(d)) signatureBlunder = 'header_whiff';

  if (/飞铲|剪刀脚|暴力|恶霸|红牌/.test(d)) {
    foulStyle = 'reckless_slide';
    foulTendency = 9;
  } else if (/手球/.test(d)) {
    foulStyle = 'handball_panic';
    foulTendency = 6;
  } else if (/拉球衣|战术犯规/.test(d)) {
    foulStyle = 'jersey_pull';
    foulTendency = 7;
  } else if (/绊腿|踢脚踝/.test(d)) {
    foulStyle = 'ankle_trip';
    foulTendency = 7;
  } else if (/小动作|老油条/.test(d)) {
    foulStyle = 'clean_nudge';
    foulTendency = 6;
  }

  partial.physique = physique;
  const detailed = expandDetailedStats(role, s, {
    seed: existingId,
    physique,
    heightCm,
    traits,
    playStyle,
    position: pos,
    partial,
  });
  const stats = summarizeDetailedToSix(role, detailed);
  const ovr = computeOvrFromDetailed(role, detailed);
  const finalTraits = deriveTraits(ovr, stats, traits, detailed);

  return {
    player: {
      id: existingId,
      name: '校园定制球员',
      number: existingNumber,
      position: pos,
      role,
      stats,
      detailed,
      preferredFoot,
      ovr,
      heightCm,
      physique: detailed.physique,
      traits: finalTraits,
      playStyle,
      signatureBlunder,
      foulStyle,
      foulTendency,
      inEightSide: true,
      bio: description.slice(0, 36),
    },
    reasoning: '已根据描述在本地生成球员属性与特征。',
  };
}

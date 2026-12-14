import {
  DEFAULT_LLM_MODEL,
  DEFAULT_LLM_URL,
  LLM_PRESETS,
  fetchAvailableModels,
  generateFullSquadWithLlm,
  generatePlayerOfflineFallback,
  generatePlayerWithLlm,
  loadLlmConfig,
  saveLlmConfig,
  testLlmConnection,
} from '../ai/llmPlayer';
import { exportJsonFile } from '../data/storage';
import { getFormationsByMode } from '../data/formations';
import {
  buildTeamPackBundle,
  clampHeight,
  clampStat,
  clampTendency,
  cloneTeamAsCustom,
  computeOvrFromDetailed,
  createBlankCustomTeam,
  deleteCustomTeam,
  deriveTraits,
  expandDetailedStats,
  importTeamPack,
  loadCustomTeams,
  recalculateTeam,
  saveCustomTeam,
  summarizeDetailedToSix,
  TEAMS,
} from '../data/teams';
import {
  BLUNDER_STYLE_META,
  BlunderStyle,
  DetailedStatKey,
  FOUL_STYLE_META,
  FoulStyle,
  GK_STAT_GROUPS,
  OUTFIELD_STAT_GROUPS,
  PLAY_STYLE_META,
  PREFERRED_FOOT_LABELS,
  PlayerPlayStyle,
  PlayerProfile,
  PlayerStats,
  PlayerTrait,
  PreferredFoot,
  RoleGroup,
  TIER_META,
  TRAIT_LABELS,
  TeamData,
  TeamTactic,
  getRatingTier,
} from '../game/types';
import { ICONS, renderJerseyCrestSVG } from './icons';

const POSITIONS = ['GK', 'LB', 'CB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'ST'];
const ALL_TRAITS: PlayerTrait[] = [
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
const ALL_PLAY_STYLES: PlayerPlayStyle[] = [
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
const ALL_BLUNDER_STYLES: BlunderStyle[] = [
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
const ALL_FOUL_STYLES: FoulStyle[] = [
  'jersey_pull',
  'ankle_trip',
  'shoulder_barge',
  'reckless_slide',
  'handball_panic',
  'clean_nudge',
];
const TACTIC_OPTIONS: Array<[TeamTactic, string]> = [
  ['tiki_taka', '地面短传渗透'],
  ['aerial_cross', '边路起球传中'],
  ['feed_carry', '找核心单点推进'],
  ['flair_attack', '直塞与个人突破'],
  ['chaos_fun', '自由前压'],
];

const EXAMPLE_PROMPTS = [
  {
    label: '边路快马',
    text: '174cm 高二体育生，速度和爆发很快，右脚传中不错，基本没有逆足且不太会防守',
  },
  {
    label: '寝室新手',
    text: '168cm 高一新手，传球精度只有 3 兜不起高球，传球踢不远，带球两步就容易趟出界',
  },
  {
    label: '区队前腰',
    text: '176cm 区梯队双足 10 号，停球带球稳，传球视野和冷静高，身高不高不太争顶',
  },
  {
    label: '高大中锋',
    text: '202cm 篮球队借来的中锋，力量和头球极强，转身偏慢，停地面球一般',
  },
  {
    label: '脱手门将',
    text: '186cm 门将，扑救反应尚可但手型较差容易脱手，大脚开球距离偏短',
  },
];

function roleFromPosition(pos: string): RoleGroup {
  if (pos === 'GK') return 'GK';
  if (['LB', 'CB', 'RB'].includes(pos)) return 'DEF';
  if (['LW', 'RW', 'ST'].includes(pos)) return 'FWD';
  return 'MID';
}

function statColor(val: number): string {
  if (val >= 26) return 'var(--tier-carry-fg)';
  if (val >= 16) return 'var(--tier-skilled-fg)';
  if (val >= 8) return 'var(--tier-amateur-fg)';
  return 'var(--md-error)';
}

export class TeamBuilderView {
  private root: HTMLElement;
  private onBack: (selectedTeamId?: string) => void;
  private activeTeam: TeamData;
  private selectedPlayerIndex = 0;
  private showApiPanel = false;
  private aiPrompt = '';
  private squadPrompt = '';
  private aiStatus = '';
  private aiStatusType: 'info' | 'ok' | 'err' = 'info';
  private aiLoading = false;
  private squadLoading = false;
  private apiTesting = false;
  private fetchedModels: string[] = [];

  constructor(root: HTMLElement, onBack: (selectedTeamId?: string) => void, initialTeamId?: string) {
    this.root = root;
    this.onBack = onBack;

    const customList = loadCustomTeams();
    const matched = initialTeamId ? customList.find((t) => t.id === initialTeamId) : undefined;
    if (matched) {
      this.activeTeam = structuredClone(matched);
    } else if (customList.length > 0) {
      this.activeTeam = structuredClone(customList[0]);
    } else {
      const fresh = saveCustomTeam(createBlankCustomTeam('我的校队'));
      this.activeTeam = structuredClone(fresh);
    }
  }

  private persistActive() {
    this.activeTeam = recalculateTeam(this.activeTeam);
    saveCustomTeam(this.activeTeam);
  }

  private getSelectedPlayer(): PlayerProfile {
    if (this.selectedPlayerIndex >= this.activeTeam.players.length) {
      this.selectedPlayerIndex = Math.max(0, this.activeTeam.players.length - 1);
    }
    return this.activeTeam.players[this.selectedPlayerIndex];
  }

  public render() {
    const customList = loadCustomTeams();
    const team = this.activeTeam;
    const player = this.getSelectedPlayer();
    const cfg = loadLlmConfig();
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.)/i.test(cfg.apiUrl);
    const apiReady = Boolean(cfg.apiUrl.trim() && cfg.model.trim() && (cfg.apiKey.trim() || isLocal));
    const forms11 = getFormationsByMode('11v11');
    const forms8 = getFormationsByMode('8v8');
    const eightCount = team.players.filter((p) => p.inEightSide).length;
    const pTier = getRatingTier(player.ovr);
    const pMeta = TIER_META[pTier];
    const isGk = player.role === 'GK';
    const statGroups = isGk ? GK_STAT_GROUPS : OUTFIELD_STAT_GROUPS;

    this.root.innerHTML = `
      <div class="builder-wrap">
        <header class="m3-topbar">
          <div class="brand-lockup">
            <button type="button" class="m3-icon-btn" id="btn-back-top" title="返回大厅">${ICONS.back}</button>
            <div class="brand-text">
              <h1>球队编辑器</h1>
              <span>自定义阵容、球衣与 1–30 细分能力</span>
            </div>
          </div>

          <div class="topbar-actions">
            <button type="button" class="m3-btn ${apiReady ? 'm3-btn-tonal' : 'm3-btn-outlined'}" id="btn-toggle-api">
              ${ICONS.sliders} ${apiReady ? `模型接口（${escapeHtml(cfg.model.slice(0, 14))}）` : '模型接口'}
            </button>
            <button type="button" class="m3-btn m3-btn-filled" id="btn-back-to-lobby">
              ${ICONS.check} 保存并返回
            </button>
          </div>
        </header>

        ${
          this.showApiPanel
            ? `
          <section class="api-config-bar">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
              <strong style="font-size:13px">文本模型接口配置（兼容 OpenAI / Claude / Ollama，密钥仅保存在本地）</strong>
              <div style="display:flex;flex-wrap:wrap;gap:5px">
                ${LLM_PRESETS.map(
                  (pr) => `<button type="button" class="m3-chip-btn" data-llm-preset="${pr.id}">${pr.label}</button>`
                ).join('')}
              </div>
            </div>
            <div class="api-row">
              <div class="api-field" style="flex:1.4">
                <label>接口地址</label>
                <input type="text" id="inp-api-url" class="m3-input" placeholder="${DEFAULT_LLM_URL}" value="${escapeHtml(cfg.apiUrl)}" />
              </div>
              <div class="api-field" style="flex:1.2">
                <label>API Key（本地服务可留空）</label>
                <input type="password" id="inp-api-key" class="m3-input" placeholder="sk-..." value="${escapeHtml(cfg.apiKey)}" />
              </div>
              <div class="api-field">
                <label>模型名称</label>
                <input type="text" id="inp-api-model" list="llm-models-datalist" class="m3-input" placeholder="${DEFAULT_LLM_MODEL}" value="${escapeHtml(cfg.model)}" />
                <datalist id="llm-models-datalist">
                  ${this.fetchedModels.map((m) => `<option value="${escapeHtml(m)}"></option>`).join('')}
                </datalist>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-fetch-models" ${this.apiTesting ? 'disabled' : ''}>${ICONS.refresh} 拉取模型</button>
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-test-api" ${this.apiTesting ? 'disabled' : ''}>测试连通</button>
                <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" id="btn-save-api">${ICONS.check} 保存</button>
              </div>
            </div>
            ${
              this.fetchedModels.length > 0
                ? `
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="muted-note">已获取 ${this.fetchedModels.length} 个模型：</span>
                <select id="sel-fetched-model" class="m3-select" style="max-width:340px">
                  ${this.fetchedModels
                    .map((m) => `<option value="${escapeHtml(m)}" ${m === cfg.model ? 'selected' : ''}>${escapeHtml(m)}</option>`)
                    .join('')}
                </select>
              </div>
            `
                : ''
            }
          </section>
        `
            : ''
        }

        <main class="builder-grid">
          <!-- LEFT: Custom Teams & Team Info -->
          <section class="m3-panel">
            <div class="panel-head">
              <h2>自建球队（${customList.length}）</h2>
              <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-new-team">${ICONS.plus} 新建</button>
            </div>

            <div class="builder-col-scroll">
              <div class="custom-team-pills">
                ${customList
                  .map(
                    (ct) => `
                  <div class="team-item ${ct.id === team.id ? 'selected-home' : ''}" data-select-team="${ct.id}">
                    ${renderJerseyCrestSVG(ct.kit, ct.badgeText, 30)}
                    <div class="team-info">
                      <div class="team-name-row">
                        <span class="team-name">${escapeHtml(ct.name)}</span>
                        <span class="team-ovr-pill">${ct.avgOvr}</span>
                      </div>
                      <div class="team-sub">${ct.players.length} 人 · 核心 ${ct.tierCounts.carry} / 新手 ${ct.tierCounts.rookie}</div>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>

              <div class="clone-row">
                <select class="m3-select" id="sel-clone-preset" style="flex:1">
                  <option value="">从预设球队复制...</option>
                  ${TEAMS.map((pt) => `<option value="${pt.id}">${pt.name}（均 ${pt.avgOvr}）</option>`).join('')}
                </select>
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-clone-go">复制</button>
              </div>

              <div class="divider-label">基本资料</div>
              <div class="form-grid-2">
                <label class="field-label">队名
                  <input class="m3-input" id="inp-team-name" value="${escapeHtml(team.name)}" maxlength="16" />
                </label>
                <label class="field-label">简称 / 胸章
                  <div style="display:flex;gap:6px">
                    <input class="m3-input" id="inp-team-short" value="${escapeHtml(team.shortName)}" maxlength="6" style="width:60%" />
                    <input class="m3-input" id="inp-team-badge" value="${escapeHtml(team.badgeText)}" maxlength="4" style="width:40%" />
                  </div>
                </label>
              </div>

              <label class="field-label">球队战术倾向
                <select class="m3-select" id="sel-team-tactic" style="width:100%">
                  ${TACTIC_OPTIONS.map(([val, lbl]) => `<option value="${val}" ${team.tactic === val ? 'selected' : ''}>${lbl}</option>`).join('')}
                </select>
              </label>

              <div class="form-grid-2">
                <label class="field-label">十一人默认阵型
                  <select class="m3-select" id="sel-form11" style="width:100%">
                    ${forms11.map((f) => `<option value="${f.id}" ${team.defaultFormation11 === f.id ? 'selected' : ''}>${f.name}</option>`).join('')}
                  </select>
                </label>
                <label class="field-label">八人默认阵型
                  <select class="m3-select" id="sel-form8" style="width:100%">
                    ${forms8.map((f) => `<option value="${f.id}" ${team.defaultFormation8 === f.id ? 'selected' : ''}>${f.name}</option>`).join('')}
                  </select>
                </label>
              </div>

              <div class="kit-picker-row">
                <label>主色 <input type="color" id="inp-kit-primary" value="${team.kit.primary}" /></label>
                <label>副色 <input type="color" id="inp-kit-secondary" value="${team.kit.secondary}" /></label>
                <label>门将 <input type="color" id="inp-kit-gk" value="${team.kit.gkColor}" /></label>
                ${renderJerseyCrestSVG(team.kit, team.badgeText, 30)}
              </div>

              <div class="ai-card">
                <div class="ai-card-title">${ICONS.spark} 按描述生成整队</div>
                <textarea id="txt-squad-prompt" class="m3-textarea" rows="2" placeholder="描述球队风格与水平构成，例如：两名区队核心带九名普通同学...">${escapeHtml(this.squadPrompt)}</textarea>
                <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-ai-squad" ${this.squadLoading ? 'disabled' : ''}>
                  ${this.squadLoading ? '正在生成...' : '生成 11 人阵容'}
                </button>
              </div>

              <div style="display:flex;gap:6px;padding-top:4px;flex-wrap:wrap">
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-export-team" style="flex:1">${ICONS.download} 导出单队</button>
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-import-team" style="flex:1" title="支持单队 JSON 或多队整合包 JSON">${ICONS.upload} 导入/整合包</button>
                <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-export-pack" title="将全部自建球队打包导出为整合包 JSON">${ICONS.save} 导出整合包</button>
                <button type="button" class="m3-icon-btn sm" id="btn-delete-team" title="删除当前球队">${ICONS.trash}</button>
              </div>
            </div>
          </section>

          <!-- MIDDLE: Roster -->
          <section class="m3-panel">
            <div class="panel-head">
              <h2>阵容名单（${team.players.length} 人 · 八人首发 ${eightCount}/8）</h2>
              <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-add-player">${ICONS.plus} 新增</button>
            </div>
            <div class="roster-scroll">
              ${team.players
                .map((p, idx) => {
                  const tier = getRatingTier(p.ovr);
                  const ps = PLAY_STYLE_META[p.playStyle ?? 'balanced'];
                  const foot = PREFERRED_FOOT_LABELS[p.preferredFoot ?? 'right'];
                  return `
                  <div class="roster-card ${idx === this.selectedPlayerIndex ? 'active' : ''}" data-pick-player="${idx}">
                    <div class="rc-left">
                      <span class="rc-num">#${p.number}</span>
                      <span class="rc-pos">${p.position}</span>
                      <div>
                        <div class="rc-name">
                          ${escapeHtml(p.name)}
                          <span class="style-chip">${ps.label}</span>
                          <span class="muted-note">${p.heightCm}cm · ${foot}</span>
                        </div>
                        <div>
                          ${p.traits
                            .map((tr) => {
                              const info = TRAIT_LABELS[tr];
                              return `<span class="trait-pill ${info.negative ? 'trait-neg' : 'trait-pos'}">${info.label}</span>`;
                            })
                            .join('')}
                        </div>
                      </div>
                    </div>
                    <div class="rc-right">
                      <label class="eight-check" title="八人制默认首发" data-stop-prop="1">
                        <input type="checkbox" data-eight-idx="${idx}" ${p.inEightSide ? 'checked' : ''} /> 8人
                      </label>
                      <span class="ovr-badge tier-${tier}">${p.ovr}</span>
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
          </section>

          <!-- RIGHT: Player Editor -->
          <section class="m3-panel">
            <div class="panel-head">
              <h2>球员属性（${isGk ? '门将 14 项' : '外场 21 项'}）</h2>
              <span class="ovr-badge tier-${pTier}" id="builder-ovr-badge">
                总评 ${player.ovr} / 30 · ${pMeta.shortLabel}
              </span>
            </div>

            <div class="ai-card">
              <div class="ai-card-title">${ICONS.spark} 文字建卡</div>
              <div class="prompt-chips">
                ${EXAMPLE_PROMPTS.map(
                  (ex, i) => `<button type="button" class="m3-chip-btn" data-example-idx="${i}">${ex.label}</button>`
                ).join('')}
              </div>
              <textarea id="txt-ai-player" class="m3-textarea" rows="2" placeholder="输入身高、位置、强项与短板，支持联网模型或本地规则生成">${escapeHtml(this.aiPrompt)}</textarea>
              <div style="display:flex;gap:8px">
                <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" id="btn-ai-gen-player" style="flex:1" ${this.aiLoading ? 'disabled' : ''}>
                  ${this.aiLoading ? '正在生成...' : '模型生成'}
                </button>
                <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-offline-gen" title="无需网络与接口，按描述关键词本地推导">
                  本地生成
                </button>
              </div>
              ${
                this.aiStatus
                  ? `<div class="status-banner ${this.aiStatusType}">${escapeHtml(this.aiStatus)}</div>`
                  : ''
              }
            </div>

            <div class="player-editor-scroll">
              <div class="form-grid-3">
                <label class="field-label">姓名
                  <input class="m3-input" id="inp-p-name" value="${escapeHtml(player.name)}" maxlength="12" />
                </label>
                <label class="field-label">号码
                  <input type="number" class="m3-input" id="inp-p-num" min="1" max="99" value="${player.number}" />
                </label>
                <label class="field-label">位置
                  <select class="m3-select" id="sel-p-pos" style="width:100%">
                    ${POSITIONS.map((pos) => `<option value="${pos}" ${player.position === pos ? 'selected' : ''}>${pos}</option>`).join('')}
                  </select>
                </label>
              </div>

              <div class="form-grid-3">
                <label class="field-label">身高（cm）
                  <div style="display:flex;gap:6px;align-items:center">
                    <input type="number" class="m3-input" id="inp-p-height-num" min="140" max="210" value="${player.heightCm}" style="width:70px;padding:6px 8px" />
                    <input type="range" min="140" max="210" value="${player.heightCm}" id="inp-p-height" style="flex:1;accent-color:var(--md-primary)" />
                  </div>
                </label>
                <label class="field-label">惯用脚
                  <select class="m3-select" id="sel-p-foot" style="width:100%">
                    <option value="right" ${player.preferredFoot === 'right' ? 'selected' : ''}>右脚</option>
                    <option value="left" ${player.preferredFoot === 'left' ? 'selected' : ''}>左脚</option>
                    <option value="both" ${player.preferredFoot === 'both' ? 'selected' : ''}>双足</option>
                  </select>
                </label>
                <label class="field-label">个人踢法
                  <select class="m3-select" id="sel-p-style" style="width:100%">
                    ${ALL_PLAY_STYLES.map(
                      (ps) =>
                        `<option value="${ps}" ${(player.playStyle ?? 'balanced') === ps ? 'selected' : ''}>${PLAY_STYLE_META[ps].label}</option>`
                    ).join('')}
                  </select>
                </label>
              </div>

              ${statGroups
                .map(
                  (grp) => `
                <div class="stat-group-card">
                  <div class="stat-group-title">${grp.title}</div>
                  <div class="sliders-grid">
                    ${grp.items
                      .map((item) => {
                        const val = player.detailed[item.key];
                        const c = statColor(val);
                        return `
                        <div class="slider-item" title="${item.tip}">
                          <div class="slider-top">
                            <span>${item.label}</span>
                            <strong data-val-label="${item.key}" style="color:${c}">${val} / 30</strong>
                          </div>
                          <input type="range" min="1" max="30" value="${val}" data-det-key="${item.key}" />
                        </div>
                      `;
                      })
                      .join('')}
                  </div>
                </div>
              `
                )
                .join('')}

              <div class="form-grid-3">
                <label class="field-label">失误特征
                  <select class="m3-select" id="sel-p-blunder" style="width:100%">
                    ${ALL_BLUNDER_STYLES.map(
                      (bl) =>
                        `<option value="${bl}" ${(player.signatureBlunder ?? 'random') === bl ? 'selected' : ''}>${BLUNDER_STYLE_META[bl].label}</option>`
                    ).join('')}
                  </select>
                </label>
                <label class="field-label">犯规动作
                  <select class="m3-select" id="sel-p-foul" style="width:100%">
                    ${ALL_FOUL_STYLES.map(
                      (fl) =>
                        `<option value="${fl}" ${(player.foulStyle ?? 'jersey_pull') === fl ? 'selected' : ''}>${FOUL_STYLE_META[fl].label}</option>`
                    ).join('')}
                  </select>
                </label>
                <label class="field-label">犯规倾向（<span id="lbl-foul-tend">${player.foulTendency ?? 4}</span>/10）
                  <input type="range" min="1" max="10" value="${player.foulTendency ?? 4}" id="inp-p-foul-tend" style="margin-top:8px;accent-color:var(--md-error)" />
                </label>
              </div>

              <div class="field-label">特质标签
                <div class="trait-toggle-wrap">
                  ${ALL_TRAITS.map((tr) => {
                    const active = player.traits.includes(tr);
                    const info = TRAIT_LABELS[tr];
                    return `
                      <button type="button" class="m3-chip-btn ${active ? (info.negative ? 'selected-neg' : 'selected') : ''}" data-toggle-trait="${tr}">
                        ${info.label}
                      </button>
                    `;
                  }).join('')}
                </div>
              </div>

              <label class="field-label">备注
                <input class="m3-input" id="inp-p-bio" value="${escapeHtml(player.bio ?? '')}" maxlength="80" placeholder="一句话记录球员特点" />
              </label>

              <div style="display:flex;justify-content:space-between;align-items:center;padding-top:4px">
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-auto-traits">${ICONS.refresh} 自动匹配标签</button>
                <button type="button" class="m3-btn m3-btn-danger m3-btn-sm" id="btn-del-player">${ICONS.trash} 删除球员</button>
              </div>
            </div>
          </section>
        </main>
      </div>
    `;

    this.bindEvents();
  }

  private readApiInputs() {
    const apiUrl = this.root.querySelector<HTMLInputElement>('#inp-api-url')?.value ?? loadLlmConfig().apiUrl;
    const apiKey = this.root.querySelector<HTMLInputElement>('#inp-api-key')?.value ?? loadLlmConfig().apiKey;
    const model = this.root.querySelector<HTMLInputElement>('#inp-api-model')?.value ?? loadLlmConfig().model;
    return { apiUrl, apiKey, model };
  }

  private bindEvents() {
    const team = this.activeTeam;
    const player = this.getSelectedPlayer();

    const goBack = () => {
      this.persistActive();
      this.onBack(this.activeTeam.id);
    };
    this.root.querySelector<HTMLButtonElement>('#btn-back-to-lobby')!.onclick = goBack;
    this.root.querySelector<HTMLButtonElement>('#btn-back-top')!.onclick = goBack;

    this.root.querySelector<HTMLButtonElement>('#btn-toggle-api')!.onclick = () => {
      this.showApiPanel = !this.showApiPanel;
      this.render();
    };

    this.root.querySelectorAll<HTMLButtonElement>('[data-llm-preset]').forEach((btn) => {
      btn.onclick = () => {
        const preset = LLM_PRESETS.find((p) => p.id === btn.dataset.llmPreset);
        if (!preset) return;
        const cur = this.readApiInputs();
        saveLlmConfig({
          apiUrl: preset.apiUrl,
          apiKey: cur.apiKey,
          model: preset.model,
        });
        this.fetchedModels = [];
        this.aiStatus = `已填入 ${preset.label} 默认地址与模型。`;
        this.aiStatusType = 'info';
        this.render();
      };
    });

    const saveApiBtn = this.root.querySelector<HTMLButtonElement>('#btn-save-api');
    if (saveApiBtn) {
      saveApiBtn.onclick = () => {
        const cfg = this.readApiInputs();
        saveLlmConfig(cfg);
        this.showApiPanel = false;
        this.aiStatus = `接口配置已保存（${cfg.model}）。`;
        this.aiStatusType = 'ok';
        this.render();
      };
    }

    const fetchBtn = this.root.querySelector<HTMLButtonElement>('#btn-fetch-models');
    if (fetchBtn) {
      fetchBtn.onclick = async () => {
        const cfg = this.readApiInputs();
        saveLlmConfig(cfg);
        this.apiTesting = true;
        this.aiStatus = '正在拉取模型列表...';
        this.aiStatusType = 'info';
        this.render();
        try {
          const models = await fetchAvailableModels(cfg);
          this.fetchedModels = models;
          if (!cfg.model.trim() || !models.includes(cfg.model.trim())) {
            saveLlmConfig({ ...cfg, model: models[0] });
          }
          this.aiStatus = `已获取 ${models.length} 个模型。`;
          this.aiStatusType = 'ok';
        } catch (err) {
          this.aiStatus = err instanceof Error ? err.message : String(err);
          this.aiStatusType = 'err';
        } finally {
          this.apiTesting = false;
          this.render();
        }
      };
    }

    const fetchedSel = this.root.querySelector<HTMLSelectElement>('#sel-fetched-model');
    if (fetchedSel) {
      fetchedSel.onchange = () => {
        const cfg = this.readApiInputs();
        saveLlmConfig({ ...cfg, model: fetchedSel.value });
        this.render();
      };
    }

    const testBtn = this.root.querySelector<HTMLButtonElement>('#btn-test-api');
    if (testBtn) {
      testBtn.onclick = async () => {
        const cfg = this.readApiInputs();
        saveLlmConfig(cfg);
        this.apiTesting = true;
        this.aiStatus = `正在测试连接 ${cfg.model}...`;
        this.aiStatusType = 'info';
        this.render();
        try {
          const msg = await testLlmConnection(cfg);
          this.aiStatus = msg;
          this.aiStatusType = 'ok';
        } catch (err) {
          this.aiStatus = err instanceof Error ? err.message : String(err);
          this.aiStatusType = 'err';
        } finally {
          this.apiTesting = false;
          this.render();
        }
      };
    }

    this.root.querySelectorAll<HTMLElement>('[data-select-team]').forEach((el) => {
      el.onclick = () => {
        const id = el.dataset.selectTeam!;
        const found = loadCustomTeams().find((t) => t.id === id);
        if (found) {
          this.activeTeam = structuredClone(found);
          this.selectedPlayerIndex = 0;
          this.aiStatus = '';
          this.render();
        }
      };
    });

    this.root.querySelector<HTMLButtonElement>('#btn-new-team')!.onclick = () => {
      const fresh = saveCustomTeam(createBlankCustomTeam(`自建球队 ${loadCustomTeams().length + 1}`));
      this.activeTeam = structuredClone(fresh);
      this.selectedPlayerIndex = 0;
      this.render();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-clone-go')!.onclick = () => {
      const sel = this.root.querySelector<HTMLSelectElement>('#sel-clone-preset');
      if (!sel || !sel.value) return;
      const src = TEAMS.find((t) => t.id === sel.value);
      if (!src) return;
      const cloned = saveCustomTeam(cloneTeamAsCustom(src));
      this.activeTeam = structuredClone(cloned);
      this.selectedPlayerIndex = 0;
      this.render();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-delete-team')!.onclick = () => {
      const list = loadCustomTeams();
      if (list.length <= 1) {
        this.aiStatus = '至少需保留 1 支自建球队。';
        this.aiStatusType = 'info';
        this.render();
        return;
      }
      deleteCustomTeam(team.id);
      const next = loadCustomTeams()[0];
      this.activeTeam = structuredClone(next);
      this.selectedPlayerIndex = 0;
      this.render();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-export-team')!.onclick = () => {
      const ok = exportJsonFile(
        `${this.activeTeam.shortName || 'yeqiu-team'}.json`,
        JSON.stringify(this.activeTeam, null, 2)
      );
      this.aiStatus = ok ? '球队数据已导出。' : '导出失败，请重试。';
      this.aiStatusType = ok ? 'ok' : 'err';
      this.render();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-export-pack')!.onclick = () => {
      const customs = loadCustomTeams();
      const target = customs.length > 0 ? customs : [this.activeTeam];
      const bundle = buildTeamPackBundle(target, '我的野球FC队伍整合包');
      const ok = exportJsonFile(
        `yeqiu-team-pack-${target.length}teams.json`,
        JSON.stringify(bundle, null, 2)
      );
      this.aiStatus = ok
        ? `已导出队伍整合包（共 ${target.length} 支球队）。`
        : '整合包导出失败，请重试。';
      this.aiStatusType = ok ? 'ok' : 'err';
      this.render();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-import-team')!.onclick = () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json,application/json';
      inp.onchange = async () => {
        const file = inp.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const res = importTeamPack(text, 'append');
          const first = res.importedTeams[0];
          if (first) {
            this.activeTeam = structuredClone(first);
            this.selectedPlayerIndex = 0;
          }
          this.aiStatus =
            res.importedTeams.length > 1
              ? `已导入整合包「${res.packName}」（共 ${res.importedTeams.length} 支球队）。`
              : `已导入「${first.name}」。`;
          this.aiStatusType = 'ok';
          this.render();
        } catch (err) {
          this.aiStatus = `导入失败：${err instanceof Error ? err.message : String(err)}`;
          this.aiStatusType = 'err';
          this.render();
        }
      };
      inp.click();
    };

    const teamNameInp = this.root.querySelector<HTMLInputElement>('#inp-team-name')!;
    teamNameInp.oninput = () => {
      team.name = teamNameInp.value.trim() || '自建球队';
      this.persistActive();
    };
    teamNameInp.onchange = () => this.render();
    const teamShortInp = this.root.querySelector<HTMLInputElement>('#inp-team-short')!;
    teamShortInp.oninput = () => {
      team.shortName = teamShortInp.value.trim() || team.name.slice(0, 5);
      this.persistActive();
    };
    teamShortInp.onchange = () => this.render();
    const teamBadgeInp = this.root.querySelector<HTMLInputElement>('#inp-team-badge')!;
    teamBadgeInp.oninput = () => {
      team.badgeText = teamBadgeInp.value.trim() || '自建';
      this.persistActive();
    };
    teamBadgeInp.onchange = () => this.render();
    this.root.querySelector<HTMLSelectElement>('#sel-team-tactic')!.onchange = (e) => {
      team.tactic = (e.currentTarget as HTMLSelectElement).value as TeamTactic;
      this.persistActive();
    };
    this.root.querySelector<HTMLSelectElement>('#sel-form11')!.onchange = (e) => {
      team.defaultFormation11 = (e.currentTarget as HTMLSelectElement).value;
      this.persistActive();
    };
    this.root.querySelector<HTMLSelectElement>('#sel-form8')!.onchange = (e) => {
      team.defaultFormation8 = (e.currentTarget as HTMLSelectElement).value;
      this.persistActive();
    };
    this.root.querySelector<HTMLInputElement>('#inp-kit-primary')!.onchange = (e) => {
      team.kit.primary = (e.currentTarget as HTMLInputElement).value;
      team.kit.accent = team.kit.primary;
      this.persistActive();
      this.render();
    };
    this.root.querySelector<HTMLInputElement>('#inp-kit-secondary')!.onchange = (e) => {
      team.kit.secondary = (e.currentTarget as HTMLInputElement).value;
      this.persistActive();
      this.render();
    };
    this.root.querySelector<HTMLInputElement>('#inp-kit-gk')!.onchange = (e) => {
      team.kit.gkColor = (e.currentTarget as HTMLInputElement).value;
      this.persistActive();
      this.render();
    };

    const squadTxt = this.root.querySelector<HTMLTextAreaElement>('#txt-squad-prompt')!;
    squadTxt.oninput = () => {
      this.squadPrompt = squadTxt.value;
    };
    this.root.querySelector<HTMLButtonElement>('#btn-ai-squad')!.onclick = async () => {
      const desc = squadTxt.value.trim();
      if (!desc) {
        this.aiStatus = '请先输入整队描述。';
        this.aiStatusType = 'err';
        this.render();
        return;
      }
      const cfg = this.showApiPanel ? this.readApiInputs() : loadLlmConfig();
      saveLlmConfig(cfg);
      this.squadLoading = true;
      this.aiStatus = `正在生成阵容（${cfg.model}）...`;
      this.aiStatusType = 'info';
      this.render();
      try {
        const res = await generateFullSquadWithLlm(desc, cfg, team.id);
        team.name = res.name;
        team.shortName = res.shortName;
        team.badgeText = res.badgeText;
        team.campusTag = res.campusTag;
        team.styleTag = res.styleTag;
        team.tactic = res.tactic;
        team.description = res.description;
        team.kit.primary = res.primaryColor;
        team.kit.secondary = res.secondaryColor;
        team.kit.accent = res.primaryColor;
        team.players = res.players;
        this.selectedPlayerIndex = 0;
        this.persistActive();
        this.aiStatus = `已生成「${team.name}」（${team.players.length} 人，均分 ${this.activeTeam.avgOvr}）。`;
        this.aiStatusType = 'ok';
      } catch (err) {
        this.showApiPanel = true;
        this.aiStatus = err instanceof Error ? err.message : String(err);
        this.aiStatusType = 'err';
      } finally {
        this.squadLoading = false;
        this.render();
      }
    };

    this.root.querySelectorAll<HTMLElement>('[data-pick-player]').forEach((el) => {
      el.onclick = () => {
        this.selectedPlayerIndex = Number(el.dataset.pickPlayer);
        this.render();
      };
    });
    this.root.querySelectorAll<HTMLElement>('[data-stop-prop]').forEach((el) => {
      el.onclick = (e) => e.stopPropagation();
    });
    this.root.querySelectorAll<HTMLInputElement>('[data-eight-idx]').forEach((cb) => {
      cb.onchange = () => {
        const idx = Number(cb.dataset.eightIdx);
        if (team.players[idx]) {
          team.players[idx].inEightSide = cb.checked;
          this.persistActive();
          this.render();
        }
      };
    });

    this.root.querySelector<HTMLButtonElement>('#btn-add-player')!.onclick = () => {
      const nextNum = team.players.length + 12;
      const pid = `${team.id}_p_${Date.now()}`;
      const base: PlayerStats = { pac: 14, dri: 14, pas: 14, sho: 14, def: 12, air: 12 };
      const detailed = expandDetailedStats('MID', base, { seed: pid, heightCm: 176, physique: 14 });
      const stats = summarizeDetailedToSix('MID', detailed);
      const ovr = computeOvrFromDetailed('MID', detailed);
      team.players.push({
        id: pid,
        name: `队员${team.players.length + 1}`,
        number: nextNum,
        position: 'CM',
        role: 'MID',
        stats,
        detailed,
        preferredFoot: 'right',
        ovr,
        heightCm: 176,
        physique: detailed.physique,
        traits: deriveTraits(ovr, stats, undefined, detailed),
        playStyle: 'balanced',
        signatureBlunder: 'random',
        foulStyle: 'jersey_pull',
        foulTendency: 4,
        inEightSide: team.players.filter((p) => p.inEightSide).length < 8,
        bio: '',
      });
      this.selectedPlayerIndex = team.players.length - 1;
      this.persistActive();
      this.render();
    };

    const aiTxt = this.root.querySelector<HTMLTextAreaElement>('#txt-ai-player')!;
    aiTxt.oninput = () => {
      this.aiPrompt = aiTxt.value;
    };
    this.root.querySelectorAll<HTMLButtonElement>('[data-example-idx]').forEach((btn) => {
      btn.onclick = () => {
        const ex = EXAMPLE_PROMPTS[Number(btn.dataset.exampleIdx)];
        if (ex) {
          this.aiPrompt = ex.text;
          aiTxt.value = ex.text;
        }
      };
    });

    this.root.querySelector<HTMLButtonElement>('#btn-ai-gen-player')!.onclick = async () => {
      const desc = aiTxt.value.trim();
      if (!desc) {
        this.aiStatus = '请先输入球员描述，或选择上方示例。';
        this.aiStatusType = 'err';
        this.render();
        return;
      }
      const cfg = this.showApiPanel ? this.readApiInputs() : loadLlmConfig();
      saveLlmConfig(cfg);
      this.aiLoading = true;
      this.aiStatus = `正在生成球员数据（${cfg.model}）...`;
      this.aiStatusType = 'info';
      this.render();
      try {
        const res = await generatePlayerWithLlm(desc, cfg, player.id, player.number);
        res.player.inEightSide = player.inEightSide;
        team.players[this.selectedPlayerIndex] = res.player;
        this.persistActive();
        this.aiStatus = res.reasoning;
        this.aiStatusType = 'ok';
      } catch (err) {
        this.showApiPanel = true;
        this.aiStatus = err instanceof Error ? err.message : String(err);
        this.aiStatusType = 'err';
      } finally {
        this.aiLoading = false;
        this.render();
      }
    };

    this.root.querySelector<HTMLButtonElement>('#btn-offline-gen')!.onclick = () => {
      const desc = aiTxt.value.trim();
      if (!desc) {
        this.aiStatus = '请先输入球员描述，或选择上方示例。';
        this.aiStatusType = 'err';
        this.render();
        return;
      }
      const res = generatePlayerOfflineFallback(desc, player.id, player.number);
      res.player.inEightSide = player.inEightSide;
      team.players[this.selectedPlayerIndex] = res.player;
      this.persistActive();
      this.aiStatus = res.reasoning;
      this.aiStatusType = 'ok';
      this.render();
    };

    const pNameInp = this.root.querySelector<HTMLInputElement>('#inp-p-name')!;
    pNameInp.oninput = () => {
      player.name = pNameInp.value.trim() || '未命名';
      this.persistActive();
    };
    pNameInp.onchange = () => this.render();
    const pNumInp = this.root.querySelector<HTMLInputElement>('#inp-p-num')!;
    pNumInp.oninput = () => {
      player.number = Math.max(1, Math.min(99, Number(pNumInp.value) || 1));
      this.persistActive();
    };
    pNumInp.onchange = () => this.render();
    this.root.querySelector<HTMLSelectElement>('#sel-p-pos')!.onchange = (e) => {
      player.position = (e.currentTarget as HTMLSelectElement).value;
      player.role = roleFromPosition(player.position);
      this.persistActive();
      this.render();
    };
    this.root.querySelector<HTMLSelectElement>('#sel-p-foot')!.onchange = (e) => {
      player.preferredFoot = (e.currentTarget as HTMLSelectElement).value as PreferredFoot;
      this.persistActive();
      this.render();
    };
    this.root.querySelector<HTMLSelectElement>('#sel-p-style')!.onchange = (e) => {
      player.playStyle = (e.currentTarget as HTMLSelectElement).value as PlayerPlayStyle;
      this.persistActive();
      this.render();
    };
    this.root.querySelector<HTMLInputElement>('#inp-p-bio')!.oninput = (e) => {
      player.bio = (e.currentTarget as HTMLInputElement).value.trim();
      this.persistActive();
    };

    const hSlider = this.root.querySelector<HTMLInputElement>('#inp-p-height')!;
    const hNum = this.root.querySelector<HTMLInputElement>('#inp-p-height-num')!;
    hSlider.oninput = () => {
      const v = clampHeight(Number(hSlider.value));
      player.heightCm = v;
      hNum.value = String(v);
    };
    hSlider.onchange = () => {
      this.persistActive();
      this.render();
    };
    hNum.onchange = () => {
      const v = clampHeight(Number(hNum.value) || 176);
      player.heightCm = v;
      hSlider.value = String(v);
      hNum.value = String(v);
      this.persistActive();
      this.render();
    };

    this.root.querySelector<HTMLSelectElement>('#sel-p-blunder')!.onchange = (e) => {
      player.signatureBlunder = (e.currentTarget as HTMLSelectElement).value as BlunderStyle;
      this.persistActive();
    };
    this.root.querySelector<HTMLSelectElement>('#sel-p-foul')!.onchange = (e) => {
      player.foulStyle = (e.currentTarget as HTMLSelectElement).value as FoulStyle;
      this.persistActive();
    };
    const foulSlider = this.root.querySelector<HTMLInputElement>('#inp-p-foul-tend')!;
    foulSlider.oninput = () => {
      player.foulTendency = clampTendency(Number(foulSlider.value));
      const lbl = this.root.querySelector('#lbl-foul-tend');
      if (lbl) lbl.textContent = String(player.foulTendency);
    };
    foulSlider.onchange = () => {
      this.persistActive();
    };

    this.root.querySelectorAll<HTMLInputElement>('[data-det-key]').forEach((slider) => {
      slider.oninput = () => {
        const key = slider.dataset.detKey as DetailedStatKey;
        const val = clampStat(Number(slider.value));
        player.detailed[key] = val;
        if (key === 'physique') player.physique = val;
        player.stats = summarizeDetailedToSix(player.role, player.detailed);
        player.ovr = computeOvrFromDetailed(player.role, player.detailed);

        const valLbl = this.root.querySelector<HTMLElement>(`[data-val-label="${key}"]`);
        if (valLbl) {
          valLbl.textContent = `${val} / 30`;
          valLbl.style.color = statColor(val);
        }
        const badge = this.root.querySelector<HTMLElement>('#builder-ovr-badge');
        if (badge) {
          const tier = getRatingTier(player.ovr);
          const meta = TIER_META[tier];
          badge.className = `ovr-badge tier-${tier}`;
          badge.textContent = `总评 ${player.ovr} / 30 · ${meta.shortLabel}`;
        }
      };
      slider.onchange = () => {
        this.persistActive();
        this.render();
      };
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-toggle-trait]').forEach((btn) => {
      btn.onclick = () => {
        const tr = btn.dataset.toggleTrait as PlayerTrait;
        if (player.traits.includes(tr)) {
          player.traits = player.traits.filter((t) => t !== tr);
        } else {
          player.traits = [...player.traits, tr];
        }
        this.persistActive();
        this.render();
      };
    });

    this.root.querySelector<HTMLButtonElement>('#btn-auto-traits')!.onclick = () => {
      player.stats = summarizeDetailedToSix(player.role, player.detailed);
      player.ovr = computeOvrFromDetailed(player.role, player.detailed);
      player.traits = deriveTraits(player.ovr, player.stats, undefined, player.detailed);
      this.persistActive();
      this.render();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-del-player')!.onclick = () => {
      if (team.players.length <= 1) return;
      team.players.splice(this.selectedPlayerIndex, 1);
      this.selectedPlayerIndex = Math.max(0, this.selectedPlayerIndex - 1);
      this.persistActive();
      this.render();
    };
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

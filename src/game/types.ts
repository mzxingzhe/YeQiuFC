export type PitchMode = '11v11' | '8v8';

export type RoleGroup = 'GK' | 'DEF' | 'MID' | 'FWD';

export type RatingTier = 'rookie' | 'amateur' | 'skilled' | 'carry';

export type PlayerTrait =
  | 'NO_AERIAL'     // 不会高球：高空球落点误判、冒顶、停高球弹飞
  | 'NO_DEFENSE'    // 不会防守：容易被一步过、上抢慢、爱漏人
  | 'CLUMSY_FEET'   // 脚法粗糙：停球三米远、带球易趟大
  | 'BALL_HOG'      // 爱闷头带：AI持球更倾向自己带
  | 'CARRY_STAR'    // 区/市队大腿：全面碾压，带球稳、传射准
  | 'AERIAL_TOWER'  // 高空霸主：争顶与头球极强
  | 'PLAYMAKER'     // 中场大脑：直塞与长传视野好
  | 'SPEEDSTER'     // 校园飞人：冲刺爆发快
  | 'LOW_STAMINA';  // 体能脆：跑一会儿就喘

export interface PlayerStats {
  pac: number; // 速度 (1-30) - 六维总览摘要
  dri: number; // 盘带与停球 (1-30)
  pas: number; // 传球与视野 (1-30)
  sho: number; // 射门与脚法 (1-30)
  def: number; // 防守与抢断 (1-30)
  air: number; // 高空球处理 (1-30)
}

export type PreferredFoot = 'right' | 'left' | 'both';

export const PREFERRED_FOOT_LABELS: Record<PreferredFoot, string> = {
  right: '右脚',
  left: '左脚',
  both: '双足',
};

/**
 * Full detailed attributes (all 1–30 integers):
 * - Outfield players use 21 stats + heightCm (140–210) + preferredFoot
 * - Goalkeepers use 14 stats (5 physical + 7 GK-specific + composure + weakFoot) + heightCm + preferredFoot
 */
export interface PlayerDetailedStats {
  // 身体与体能 (通用)
  physique: number;         // 身体(体格)
  strength: number;         // 力量
  speed: number;            // 速度
  agility: number;          // 爆发/敏捷
  stamina: number;          // 耐力
  // 盘带与停球 (外场)
  dribbling: number;        // 带球能力
  firstTouchGround: number; // 停地面球
  firstTouchAir: number;    // 停高空球
  heading: number;          // 头球/争顶
  // 传球与脚法 (外场)
  passAccuracy: number;     // 传球精度 (<8 无法传高空球)
  passPower: number;        // 传球力道 (决定传球最远距离)
  curve: number;            // 弧线/高球脚法
  vision: number;           // 传球视野
  weakFoot: number;         // 逆足能力
  // 射门与心态 (外场/通用)
  shotAccuracy: number;     // 射门能力(精度)
  shotPower: number;        // 射门力道
  composure: number;        // 冷静/心态
  // 防守与意识 (外场)
  defending: number;        // 防守能力
  tackling: number;         // 抢断能力
  positioning: number;      // 跑位意识
  aggression: number;       // 拼抢积极性
  // 门将专属 (GK)
  gkReflexes: number;       // 反应扑救
  gkPositioning: number;    // 门线站位
  gkHandling: number;       // 手型稳健(防黄油手)
  gkAerial: number;         // 高空摘球
  gkRushing: number;        // 出击果断
  gkKickPower: number;      // 开球力道
  gkKickAccuracy: number;   // 开球精度
}

export type DetailedStatKey = keyof PlayerDetailedStats;

export interface StatGroupDef {
  id: string;
  title: string;
  items: Array<{ key: DetailedStatKey; label: string; tip: string }>;
}

export const OUTFIELD_STAT_GROUPS: StatGroupDef[] = [
  {
    id: 'physical',
    title: '身体与体能',
    items: [
      { key: 'physique', label: '身体(体格)', tip: '决定场上模型宽度、护球占位与抗冲撞稳定性' },
      { key: 'strength', label: '力量', tip: '正面卡位推力、贴身扛人与高空对抗优势' },
      { key: 'speed', label: '速度', tip: '长距离无球与冲刺最高速度' },
      { key: 'agility', label: '爆发/敏捷', tip: '起步加速、急停转身、变向过人与防守横移' },
      { key: 'stamina', label: '耐力', tip: '冲刺体能消耗速率与慢跑恢复速度' },
    ],
  },
  {
    id: 'control',
    title: '盘带与停球',
    items: [
      { key: 'dribbling', label: '带球能力', tip: '7分以下连续带球极易趟大甚至自己带出边线' },
      { key: 'firstTouchGround', label: '停地面球', tip: '接中高速地面来球的第一脚卸球距离' },
      { key: 'firstTouchAir', label: '停高空球', tip: '接长传与高球的垫球控制，低分易弹飞' },
      { key: 'heading', label: '头球/争顶', tip: '落点判断、起跳争顶与头球攻门准度' },
    ],
  },
  {
    id: 'passing',
    title: '传球与脚法',
    items: [
      { key: 'passAccuracy', label: '传球精度', tip: '8分以下无法挑起高空球，4分以下易传偏出界' },
      { key: 'passPower', label: '传球力道', tip: '决定传球球速与长传转移的距离上限' },
      { key: 'curve', label: '弧线/高球', tip: '高球起球弧度与传中、远射的侧旋幅度' },
      { key: 'vision', label: '传球视野', tip: 'AI 持球时识别空当与直塞路线的能力' },
      { key: 'weakFoot', label: '逆足能力', tip: '被迫用非惯用脚出球或射门时的稳定度' },
    ],
  },
  {
    id: 'shooting',
    title: '射门与心态',
    items: [
      { key: 'shotAccuracy', label: '射门能力', tip: '推射角度控制与中远距离命中门框概率' },
      { key: 'shotPower', label: '射门力道', tip: '射门初速，高球速更易造成门将扑救脱手' },
      { key: 'composure', label: '冷静/心态', tip: '单刀、贴身逼抢与主罚点球时的抗干扰表现' },
    ],
  },
  {
    id: 'defense',
    title: '防守与意识',
    items: [
      { key: 'defending', label: '防守能力', tip: '防守站位、封堵传球路线与防变向重心' },
      { key: 'tackling', label: '抢断能力', tip: '伸脚断球准度与倒地滑铲不犯规的概率' },
      { key: 'positioning', label: '跑位意识', tip: '无球接应选位与前插反越位时机' },
      { key: 'aggression', label: '拼抢积极性', tip: '无球回追与贴身逼抢意愿，过高易吃牌' },
    ],
  },
];

export const GK_STAT_GROUPS: StatGroupDef[] = [
  {
    id: 'gk_physical',
    title: '门将身体',
    items: [
      { key: 'physique', label: '身体(体格)', tip: '门前封堵面积与小禁区冲撞稳定性' },
      { key: 'strength', label: '力量', tip: '角球人群混战中的抗干扰能力' },
      { key: 'speed', label: '速度', tip: '弃门出击与回位极速' },
      { key: 'agility', label: '爆发/敏捷', tip: '近距离下地侧扑启动速度' },
      { key: 'stamina', label: '耐力', tip: '频繁出击冲刺后的体能维持' },
    ],
  },
  {
    id: 'gk_core',
    title: '门线技术',
    items: [
      { key: 'gkReflexes', label: '反应扑救', tip: '近距离抽射、变线球与点球扑救反应' },
      { key: 'gkPositioning', label: '门线站位', tip: '封堵近角与提前移动预判远射路线' },
      { key: 'gkHandling', label: '手型稳健', tip: '接球抱稳率，低分容易扑救脱手给补射机会' },
      { key: 'gkAerial', label: '高空摘球', tip: '传中与角球出击摘高球成功率' },
      { key: 'gkRushing', label: '出击果断', tip: '应对单刀球出击封堵与脚下扑抢成功率' },
    ],
  },
  {
    id: 'gk_dist',
    title: '开球与心态',
    items: [
      { key: 'gkKickPower', label: '开球力道', tip: '球门球与大脚开球的最远距离' },
      { key: 'gkKickAccuracy', label: '开球精度', tip: '8分以下难以踢起高空大脚，易开球失误' },
      { key: 'composure', label: '门前冷静', tip: '受逼抢处理回传球与扑点时的稳定性' },
      { key: 'weakFoot', label: '逆足能力', tip: '非惯用脚仓促解围回传球时的准度' },
    ],
  },
];

export type PlayerPlayStyle =
  | 'balanced'     // 均衡团队型
  | 'dribble_solo' // 盘带单干型
  | 'pass_master'  // 组织传控型
  | 'poacher'      // 禁区抢点型
  | 'long_shooter' // 重炮远射型
  | 'wing_crosser' // 边路传中型
  | 'target_man'   // 支点空霸型
  | 'destroyer'    // 硬汉铁闸型
  | 'lazy_walker'; // 养生散步型

export const PLAY_STYLE_META: Record<PlayerPlayStyle, { label: string; desc: string }> = {
  balanced: { label: '均衡团队', desc: '按球队战术合理跑位、传球与射门' },
  dribble_solo: { label: '盘带单干', desc: '喜欢持球突破与一对一过人，减少过早传球' },
  pass_master: { label: '组织传控', desc: '高频寻找直塞与向前渗透传球，掌控节奏' },
  poacher: { label: '禁区抢点', desc: '积极前插禁区寻找射门机会，见机会就打门' },
  long_shooter: { label: '重炮远射', desc: '大禁区外空当果断起脚远射轰门' },
  wing_crosser: { label: '边路传中', desc: '沿边路高速推进，下底起高球传中找中锋' },
  target_man: { label: '支点空霸', desc: '坐镇中路争顶高球、强力头球攻门与做球' },
  destroyer: { label: '硬汉铁闸', desc: '防守上抢凶狠果断，积极拦截抢断' },
  lazy_walker: { label: '养生散步', desc: '省体力少盲跑，拿球靠脚法和视野传射' },
};

export type BlunderStyle =
  | 'random'          // 综合随机失误
  | 'air_kick'        // 抡空踢空气
  | 'step_on_ball'    // 踩球滑倒
  | 'shin_bounce'     // 小腿停球三米远
  | 'sky_clearance'   // 一脚踢飞机
  | 'own_goal_panic'  // 慌乱回传/解围踢疵
  | 'header_whiff'    // 高球闭眼冒顶
  | 'left_foot_curse' // 逆足外脚背踢呲
  | 'trip_shoelace'   // 左脚绊右脚
  | 'butter_fingers'; // 黄油手脱手

export const BLUNDER_STYLE_META: Record<BlunderStyle, { label: string; desc: string }> = {
  random: { label: '综合失误', desc: '按场上情况随机出现各种业余失误' },
  air_kick: { label: '抡空踢空气', desc: '发力出球时一脚踢空，人踉跄球没动' },
  step_on_ball: { label: '踩球滑倒', desc: '带球或停球直接踩球仰面摔倒，球往回弹' },
  shin_bounce: { label: '小腿停球三米', desc: '球砸在小腿迎面骨上弹飞三五米' },
  sky_clearance: { label: '一脚踢飞机', desc: '传射失误直接把球轰向十米高空' },
  own_goal_panic: { label: '慌乱解围踢疵', desc: '受压时惊慌把球往危险方向胡乱一捅' },
  header_whiff: { label: '高球闭眼冒顶', desc: '高空球起跳时机全错，闭眼完美漏过' },
  left_foot_curse: { label: '逆足踢呲', desc: '非惯用脚一脚踢出 45° 诡异侧旋偏球' },
  trip_shoelace: { label: '左脚绊右脚', desc: '加速带球时自己绊倒，球直接趟丢' },
  butter_fingers: { label: '黄油手脱手', desc: '扑球或停球滑手脱手，送出大礼' },
};

export type FoulStyle =
  | 'jersey_pull'    // 战术拉球衣
  | 'ankle_trip'     // 背后绊腿
  | 'shoulder_barge' // 野蛮铁山靠撞人
  | 'reckless_slide' // 危险飞铲剪刀脚
  | 'handball_panic' // 慌乱手球拉手
  | 'clean_nudge';   // 隐蔽小动作

export const FOUL_STYLE_META: Record<FoulStyle, { label: string; desc: string }> = {
  jersey_pull: { label: '战术拉球衣', desc: '强行拽住对手球衣截停反击，中等黄牌风险' },
  ankle_trip: { label: '背后绊腿', desc: '伸脚绊倒带球人，较高黄牌风险' },
  shoulder_barge: { label: '野蛮铁山靠', desc: '靠强壮身体直接撞飞对手，看身体对抗差距' },
  reckless_slide: { label: '飞铲剪刀脚', desc: '大范围凶狠放铲，极高黄牌与直红风险' },
  handball_panic: { label: '慌乱手球', desc: '禁区内外下意识伸手挡球/推人，易送点' },
  clean_nudge: { label: '隐蔽小动作', desc: '隐蔽卡位拉拽，裁判漏判率略高、吃牌轻' },
};

export interface PlayerProfile {
  id: string;
  name: string;
  number: number;
  position: string; // GK, CB, LB, RB, CM, CDM, CAM, LM, RM, LW, RW, ST
  role: RoleGroup;
  stats: PlayerStats;
  /** 完整精细属性（外场 21 项 / 门将 14 项，全部 1-30） */
  detailed: PlayerDetailedStats;
  /** 惯用脚 */
  preferredFoot: PreferredFoot;
  ovr: number; // 1-30
  /** 身高 (cm): 140–210，影响高空争顶高度、门将扑救臂展与小快灵转身 */
  heightCm: number;
  /** 身体(体格) (1–30): 与 detailed.physique 同步，影响体型胖瘦、护球与抗撞击 */
  physique: number;
  traits: PlayerTrait[];
  playStyle?: PlayerPlayStyle;
  /** 专属失误方式 */
  signatureBlunder?: BlunderStyle;
  /** 专属犯规方式 */
  foulStyle?: FoulStyle;
  /** AI 控制下的犯规倾向 (1-10: 1文明老实 ~ 10红牌恶霸) */
  foulTendency?: number;
  inEightSide: boolean; // 是否进入八人制默认首发
  bio?: string;
}

export interface TeamKit {
  primary: string;
  secondary: string;
  shorts: string;
  numberColor: string;
  gkColor: string;
  accent: string;
}

export type TeamTactic =
  | 'tiki_taka'    // 地面渗透传控
  | 'aerial_cross' // 边路起球/高空轰炸
  | 'feed_carry'   // 快速找大腿单核推进
  | 'flair_attack' // 高速直塞/个人突破强攻
  | 'chaos_fun';   // 快乐足球/直接往前冲

export const TEAM_TACTIC_META: Record<TeamTactic, { label: string; desc: string }> = {
  tiki_taka: { label: '地面传控', desc: '高频短传倒脚与三角渗透，少盲目起大脚' },
  aerial_cross: { label: '边路传中', desc: '主打两翼推进下底起高球，找禁区空霸争顶' },
  feed_carry: { label: '单核找大腿', desc: '全队优先把球交给队内核心大腿持球推进' },
  flair_attack: { label: '直塞强攻', desc: '快节奏直塞找前锋身后，鼓励一对一突破' },
  chaos_fun: { label: '快乐猛冲', desc: '大开大合直接向前冲，节奏飞快充满意外' },
};

export type TeamMentality =
  | 'park_bus'  // 摆大巴死守
  | 'defensive' // 稳守反击
  | 'balanced'  // 攻守均衡
  | 'attacking' // 积极压上
  | 'all_out';  // 全线狂攻

export const TEAM_MENTALITY_META: Record<TeamMentality, { label: string; shortLabel: string; desc: string }> = {
  park_bus: { label: '铁桶大巴', shortLabel: '大巴', desc: '全线回撤守护禁区前沿，极少压上' },
  defensive: { label: '稳守反击', shortLabel: '防守', desc: '防线偏低保持紧凑，断球后快速找前锋' },
  balanced: { label: '攻守均衡', shortLabel: '均衡', desc: '按阵型默认站位均衡攻防' },
  attacking: { label: '积极压上', shortLabel: '进攻', desc: '防线前推、边卫套边插上、中场积极前压' },
  all_out: { label: '全线狂攻', shortLabel: '狂攻', desc: '防线压过中线，中后卫也前压抢点搏命' },
};

export type OffBallRunPlan =
  | 'balanced'      // 均衡跑位
  | 'get_in_behind' // 前插反越位
  | 'come_short'    // 回撤接应
  | 'hug_touchline' // 拉边套边
  | 'crash_box'     // 冲入禁区
  | 'free_roam';    // 自由换位

export const OFF_BALL_RUN_META: Record<OffBallRunPlan, { label: string; shortLabel: string; desc: string }> = {
  balanced: { label: '均衡跑位', shortLabel: '均衡', desc: '标准三角接应与合理前插，攻守兼顾' },
  get_in_behind: { label: '前插反越位', shortLabel: '前插', desc: '锋线与中场紧贴越位线斜插身后，随时等直塞' },
  come_short: { label: '回撤接应', shortLabel: '接应', desc: '无球队友主动向持球人靠拢，提供密集短传点' },
  hug_touchline: { label: '拉边套边', shortLabel: '拉边', desc: '两翼与边后卫紧贴边线拉到最宽，撕扯防线' },
  crash_box: { label: '冲入禁区', shortLabel: '抢点', desc: '球入前场后中前场多点涌入禁区腹地抢点包抄' },
  free_roam: { label: '自由换位', shortLabel: '换位', desc: '中前场高频左右交叉穿插跑动，打乱盯人' },
};

export type PressMode =
  | 'low_block'  // 落位退守
  | 'balanced'   // 常规协防
  | 'high_press'; // 高位逼抢

export const PRESS_MODE_META: Record<PressMode, { label: string; shortLabel: string; desc: string }> = {
  low_block: { label: '落位退守', shortLabel: '退守', desc: '优先保持防线阵型不失位，不盲目上抢' },
  balanced: { label: '常规协防', shortLabel: '协防', desc: '一人上抢一人保护肋部，标准防守节奏' },
  high_press: { label: '高位逼抢', shortLabel: '逼抢', desc: '前场双人紧逼压迫+防线前压造越位，体能消耗大' },
};

export type QuickRunCommand = 'make_run' | 'come_short' | 'wing_overlap';

export const QUICK_RUN_COMMAND_META: Record<QuickRunCommand, { label: string; key: string; desc: string }> = {
  make_run: { label: '前插身后', key: '1', desc: '呼叫前方 2 名队友立即高速反越位前插' },
  come_short: { label: '靠拢接应', key: '2', desc: '呼叫附近 2 名队友立即回撤到脚下接球' },
  wing_overlap: { label: '两翼套边', key: '3', desc: '呼叫边路队友全速拉边下底套边插上' },
};

export interface TeamLiveTactics {
  formationId: string;
  style: TeamTactic;
  mentality: TeamMentality;
  offBallRun: OffBallRunPlan;
  pressMode: PressMode;
  activeCommand: QuickRunCommand | null;
  activeCommandTimer: number;
  activeCommandTargetIds: string[];
}

export interface TeamData {
  id: string;
  name: string;
  shortName: string;
  badgeText: string;
  campusTag: string;
  styleTag: string;
  tactic: TeamTactic;
  /** 球队隐藏默认战术参数（不直接显示在选队界面，开赛由引擎自动载入） */
  defaultMentality?: TeamMentality;
  defaultOffBallRun?: OffBallRunPlan;
  defaultPressMode?: PressMode;
  description: string;
  defaultFormation11: string;
  defaultFormation8: string;
  kit: TeamKit;
  players: PlayerProfile[];
  avgOvr: number;
  maxOvr: number;
  tierCounts: Record<RatingTier, number>;
  isCustom?: boolean;
}

export interface FormationSlot {
  label: string;
  role: RoleGroup;
  /** Normalized attacking-right pitch position: x in [0.04..0.85], y in [0.08..0.92] */
  x: number;
  y: number;
}

export interface FormationDef {
  id: string;
  name: string;
  mode: PitchMode;
  summary: string;
  slots: FormationSlot[];
}

export interface PitchSpec {
  mode: PitchMode;
  width: number;       // meters (105 for 11v11, 68 for 8v8)
  height: number;      // meters (68 for 11v11, 46 for 8v8)
  goalWidth: number;   // meters (7.32 vs 5.4)
  goalDepth: number;   // meters
  goalHeight: number;  // meters (2.44 vs 2.15)
  penaltyLength: number;
  penaltyWidth: number;
  sixYardLength: number;
  sixYardWidth: number;
  centerRadius: number;
  penaltySpot: number;
  playerCount: number;
  cameraZoom: number;
  venueName: string;
}

export type ControlSide = 'home' | 'away' | 'spectate';

/** A human player slot (local single-player, or one LAN participant). */
export interface HumanSlot {
  id: string;
  team: 'home' | 'away';
  name?: string;
  color?: string;
}

/** Runtime state for one human controller (supports 1v1 & co-op multi-human per team). */
export interface HumanController {
  id: string;
  team: 'home' | 'away';
  name: string;
  color: string;
  controlledPlayerId: string | null;
  chargeAction: null | 'pass' | 'through' | 'lob' | 'shoot';
  chargePower: number;
}

export type Difficulty = 'campus' | 'varsity' | 'district';

export type RefereeBias = 'neutral' | 'home' | 'away';

export interface RefereeConfig {
  id: string;
  name: string;
  title: string;
  /** 吹哨严格度 1-10 (1极其宽松 ~ 10碰一下就吹) */
  foulStrictness: number;
  /** 出牌严格度 1-10 (1极少出牌 ~ 10卡牌大师) */
  cardStrictness: number;
  /** 眼神准度 1-10 (1经常漏判越位/犯规 ~ 10火眼金睛) */
  accuracy: number;
  /** 主客场哨偏向 */
  bias: RefereeBias;
}

export const PRESET_REFEREES: RefereeConfig[] = [
  {
    id: 'balanced',
    name: '张老师',
    title: '体育组常规尺度',
    foulStrictness: 5,
    cardStrictness: 5,
    accuracy: 8,
    bias: 'neutral',
  },
  {
    id: 'strict',
    name: '教导主任',
    title: '严抓动作 · 频繁出牌',
    foulStrictness: 9,
    cardStrictness: 9,
    accuracy: 10,
    bias: 'neutral',
  },
  {
    id: 'lenient',
    name: '老学长',
    title: '鼓励对抗 · 少吹哨',
    foulStrictness: 3,
    cardStrictness: 3,
    accuracy: 7,
    bias: 'neutral',
  },
  {
    id: 'blind',
    name: '客串体委',
    title: '跑不到位 · 易漏判',
    foulStrictness: 4,
    cardStrictness: 6,
    accuracy: 3,
    bias: 'neutral',
  },
  {
    id: 'home_bias',
    name: '主队班主任',
    title: '判罚偏向主队',
    foulStrictness: 6,
    cardStrictness: 6,
    accuracy: 7,
    bias: 'home',
  },
];

export interface SetPieceLock {
  type: RestartType;
  takerId: string;
  spotX: number;
  spotY: number;
  aiTimer: number;
}

export interface PickupConfig {
  enabled: boolean;
  /** Locked player entity id controlled exclusively by the local user (cannot switch away). */
  lockedPlayerId: string;
  /** Hide teammates' and opponents' true identities, ratings, and star rings until fulltime. */
  blackBox: boolean;
}

export interface MatchConfig {
  mode: PitchMode;
  homeTeamId: string;
  awayTeamId: string;
  homeFormationId: string;
  awayFormationId: string;
  controlSide: ControlSide;
  /** Optional explicit human slots (LAN multiplayer / co-op). Falls back to controlSide single human. */
  humans?: HumanSlot[];
  /** Which human slot this device views/plays as (camera reticles, HUD). */
  localCtrlId?: string;
  halfDurationSec: number; // Real seconds per half (e.g. 90, 150, 240)
  difficulty: Difficulty;
  referee?: RefereeConfig;
  /** Optional single-player Pickup / Black-Box mode configuration. */
  pickup?: PickupConfig;
}

export type MatchPhase =
  | 'kickoff'
  | 'playing'
  | 'goal_celebration'
  | 'out_of_play'
  | 'penalty'
  | 'halftime'
  | 'fulltime';

export type RestartType =
  | 'kickoff'
  | 'throw_in'
  | 'corner'
  | 'goal_kick'
  | 'offside'
  | 'free_kick'
  | 'penalty';

export interface BallEntity {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spin: number;       // lateral curve
  radius: number;
  ownerId: string | null;
  lastTouchTeam: 'home' | 'away' | null;
  lastTouchPlayerId: string | null;
  prevPasserId: string | null;
  intendedReceiverId: string | null;
  isHighPass: boolean; // flagged when launched high (lob/cross/clearance)
  kickCooldown: number;
  shotByTeam: 'home' | 'away' | null;
  shotOriginDist: number;
  /** True when the shot was struck in a clear 1v1 / unobstructed close-range situation. */
  shotWasOneOnOne?: boolean;
  // Offside snapshot recorded at the moment of the kick
  offsideTeam: 'home' | 'away' | null;
  offsideLineX: number | null;
  offsidePlayerIds: string[];
}

export interface PlayerEntity {
  id: string;
  team: 'home' | 'away';
  profile: PlayerProfile;
  slotIndex: number;
  slotLabel: string;
  role: RoleGroup;
  homeX: number; // base formation anchor in pitch meters
  homeY: number;

  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number; // radians
  stamina: number; // 0..100
  stunTimer: number; // tackle recovery / stumble / trip
  tackleCooldown: number;
  dribbleMistakeTimer: number;
  aerialErrorX: number; // misjudgment offset for NO_AERIAL
  aerialErrorY: number;
  aiDecisionTimer: number;
  aiTargetX: number;
  aiTargetY: number;
  animPhase: number;
  isSprinting: boolean;
  isSliding: boolean;
  slideTimer: number;
  slideVx: number;
  slideVy: number;
  goals: number;
  assists: number;
  shots: number;
  saves: number;
  blunders: number; // 失误次数
  passesCompleted: number;
  tacklesWon: number;
  foulsCommitted: number;
  yellowCards: number;
  sentOff: boolean;
  hasBall: boolean;
}

export interface FloatingCallout {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface CommentaryItem {
  minute: number;
  text: string;
  type: 'info' | 'goal' | 'blunder' | 'highlight';
}

export interface MatchEvent {
  minute: number;
  team: 'home' | 'away';
  type: 'goal' | 'yellow' | 'red' | 'penalty' | 'woodwork' | 'save';
  playerName: string;
  playerNumber: number;
  detail?: string;
}

export interface TeamMatchStats {
  goals: number;
  shots: number;
  shotsOnTarget: number;
  passesAttempted: number;
  passesCompleted: number;
  highBallsAttempted: number;
  aerialWhiffs: number;
  tacklesWon: number;
  defensiveErrors: number;
  blunders: number;
  offsides: number;
  fouls: number;
  yellowCards: number;
  redCards: number;
  penaltiesAwarded: number;
  possessionTime: number;
}

export interface CardFlash {
  card: 'yellow' | 'second_yellow' | 'red' | 'foul_only';
  playerName: string;
  playerNumber: number;
  team: 'home' | 'away';
  foulLabel: string;
  isPenalty: boolean;
  timer: number;
}

export interface PenaltyState {
  attackingTeam: 'home' | 'away';
  takerId: string;
  gkId: string;
  spotX: number;
  spotY: number;
  goalX: number;
  phase: 'ready' | 'struck';
  timer: number;
  gkDiveDir: -1 | 0 | 1; // -1 top/left post, 0 stay center, 1 bottom/right post
  takenByHuman: boolean;
  defendedByHuman: boolean;
  takerCtrlId?: string | null;
  gkCtrlId?: string | null;
}

export interface OffsideFlash {
  lineX: number;
  playerX: number;
  playerY: number;
  playerName: string;
  team: 'home' | 'away';
  timer: number;
}

export interface MatchState {
  config: MatchConfig;
  pitch: PitchSpec;
  phase: MatchPhase;
  half: 1 | 2;
  elapsedHalfSec: number;
  phaseTimer: number;
  restartType: RestartType;
  restartTeam: 'home' | 'away';
  restartX: number;
  restartY: number;
  kickoffTeam: 'home' | 'away';
  homeScore: number;
  awayScore: number;
  ball: BallEntity;
  players: PlayerEntity[];
  /** Local-view mirror of the local human controller (renderer/HUD read these). */
  controlledPlayerId: string | null;
  chargeAction: null | 'pass' | 'through' | 'lob' | 'shoot';
  chargePower: number; // 0..1
  /** All human controllers (1 in single-player, N in LAN multiplayer). */
  controllers: HumanController[];
  localCtrlId: string | null;
  callouts: FloatingCallout[];
  commentary: CommentaryItem[];
  events: MatchEvent[];
  stats: {
    home: TeamMatchStats;
    away: TeamMatchStats;
  };
  lastGoalInfo: null | {
    scorerName: string;
    scorerNumber: number;
    scorerOvr: number;
    team: 'home' | 'away';
    minute: number;
    isHeader: boolean;
  };
  offsideFlash: OffsideFlash | null;
  cardFlash: CardFlash | null;
  penalty: PenaltyState | null;
  setPieceLock: SetPieceLock | null;
  referee: RefereeConfig;
  refX: number;
  refY: number;
  nextKickOffsideExempt: boolean;
  gkRushTeam: 'home' | 'away' | null;
  /** Pickup mode: player calling for a pass from an AI teammate */
  callPassTimer: number;
  callPassKind: 'pass' | 'lob';
  callPassPlayerId: string | null;
  tactics: {
    home: TeamLiveTactics;
    away: TeamLiveTactics;
  };
  paused: boolean;
  cameraX: number;
  cameraY: number;
  screenShake: number;
}

export function getRatingTier(ovr: number): RatingTier {
  if (ovr < 5) return 'rookie';
  if (ovr <= 15) return 'amateur';
  if (ovr <= 25) return 'skilled';
  return 'carry';
}

export const TIER_META: Record<
  RatingTier,
  { label: string; shortLabel: string; color: string; bg: string; desc: string }
> = {
  rookie: {
    label: '新手 (1-4)',
    shortLabel: '新手',
    color: '#94a3b8',
    bg: 'rgba(148,163,184,0.16)',
    desc: '平时很少碰球，传球易偏，停球距离大，连续带球容易出界',
  },
  amateur: {
    label: '业余 (5-15)',
    shortLabel: '业余',
    color: '#67b7f7',
    bg: 'rgba(103,183,247,0.16)',
    desc: '能参与常规配合，但普遍偏科，常见怕高球、防守失位或体能差',
  },
  skilled: {
    label: '校队 (16-25)',
    shortLabel: '校队',
    color: '#4ad682',
    bg: 'rgba(74,214,130,0.16)',
    desc: '基本功扎实，传接跑位合理，校内比赛主力水平',
  },
  carry: {
    label: '梯队核心 (26-30)',
    shortLabel: '核心',
    color: '#f2c14e',
    bg: 'rgba(242,193,78,0.2)',
    desc: '受过区市青训或系统训练，速率、控球与终结明显高出一档',
  },
};

export const TRAIT_LABELS: Record<PlayerTrait, { label: string; negative: boolean }> = {
  NO_AERIAL: { label: '不会高球', negative: true },
  NO_DEFENSE: { label: '不会防守', negative: true },
  CLUMSY_FEET: { label: '带不了球', negative: true },
  BALL_HOG: { label: '爱闷头带', negative: true },
  LOW_STAMINA: { label: '体能脆', negative: true },
  CARRY_STAR: { label: '区市大腿', negative: false },
  AERIAL_TOWER: { label: '空霸', negative: false },
  PLAYMAKER: { label: '节拍器', negative: false },
  SPEEDSTER: { label: '快马', negative: false },
};

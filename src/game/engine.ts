import { getFormationById, PITCH_SPECS } from '../data/formations';
import { getTeamById, selectLineupForMode } from '../data/teams';
import { sfx } from '../audio/sfx';
import { InputSnapshot } from './input';
import {
  BLUNDER_STYLE_META,
  BallEntity,
  BlunderStyle,
  CommentaryItem,
  FOUL_STYLE_META,
  FoulStyle,
  MatchConfig,
  MatchEvent,
  MatchState,
  OFF_BALL_RUN_META,
  PRESET_REFEREES,
  PRESS_MODE_META,
  PlayerEntity,
  QUICK_RUN_COMMAND_META,
  QuickRunCommand,
  RestartType,
  TEAM_MENTALITY_META,
  TEAM_TACTIC_META,
  TeamLiveTactics,
  TeamMatchStats,
  getRatingTier,
} from './types';

let calloutIdCounter = 1;

function createEmptyStats(): TeamMatchStats {
  return {
    goals: 0,
    shots: 0,
    shotsOnTarget: 0,
    passesAttempted: 0,
    passesCompleted: 0,
    highBallsAttempted: 0,
    aerialWhiffs: 0,
    tacklesWon: 0,
    defensiveErrors: 0,
    blunders: 0,
    offsides: 0,
    fouls: 0,
    yellowCards: 0,
    redCards: 0,
    penaltiesAwarded: 0,
    possessionTime: 0,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function normAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function getAttackDir(state: MatchState, team: 'home' | 'away'): 1 | -1 {
  const homeDir: 1 | -1 = state.half === 1 ? 1 : -1;
  return team === 'home' ? homeDir : (homeDir === 1 ? -1 : 1);
}

export function getMatchMinute(state: MatchState): number {
  const halfProgress = clamp(state.elapsedHalfSec / state.config.halfDurationSec, 0, 1);
  const base = state.half === 1 ? 0 : 45;
  return Math.min(90, Math.floor(base + halfProgress * 45));
}

export function addCallout(
  state: MatchState,
  x: number,
  y: number,
  text: string,
  color = '#fde047',
  life = 1.25
) {
  state.callouts.push({
    id: calloutIdCounter++,
    x,
    y,
    text,
    color,
    life,
    maxLife: life,
  });
  if (state.callouts.length > 24) {
    state.callouts.shift();
  }
}

function sanitizeBlackBoxText(state: MatchState, raw: string): string {
  const pk = state.config.pickup;
  if (!pk || !pk.enabled || !pk.blackBox || state.phase === 'fulltime') return raw;
  let out = raw;
  for (const p of state.players) {
    if (p.id === pk.lockedPlayerId) continue;
    const real = p.profile.name;
    if (real && out.includes(real)) {
      const alias = p.team === 'home' ? `队友#${p.profile.number}` : `对手#${p.profile.number}`;
      out = out.split(real).join(alias);
    }
  }
  // Strip leaked stat hints like (能力28), (手型6), (停高球5/头球4), (停地面球4)
  out = out.replace(/\(能力\d+\)|\(手型\d+\)|\(停高球\d+\/头球\d+\)|\(停地面球\d+\)/g, '');
  return out;
}

export function addCommentary(
  state: MatchState,
  text: string,
  type: CommentaryItem['type'] = 'info'
) {
  const minute = getMatchMinute(state);
  const safeText = sanitizeBlackBoxText(state, text);
  state.commentary.unshift({ minute, text: safeText, type });
  if (state.commentary.length > 40) {
    state.commentary.pop();
  }
}

export function addMatchEvent(
  state: MatchState,
  team: 'home' | 'away',
  type: MatchEvent['type'],
  playerName: string,
  playerNumber: number,
  detail?: string
) {
  const safeName = sanitizeBlackBoxText(state, playerName);
  const safeDetail = detail ? sanitizeBlackBoxText(state, detail) : undefined;
  state.events.push({
    minute: getMatchMinute(state),
    team,
    type,
    playerName: safeName,
    playerNumber,
    detail: safeDetail,
  });
  if (state.events.length > 80) {
    state.events.shift();
  }
}

/** True when goalkeeper is securely holding the ball with hands inside their own penalty box (untackleable by football rules). */
export function isGkHoldingBall(state: MatchState, player: PlayerEntity | null | undefined): boolean {
  if (!player || player.role !== 'GK' || !player.hasBall) return false;
  return isInsideDefendingPenaltyBox(state, player.team, player.x, player.y);
}

/** True when player's real identity & rating are hidden in Pickup Black-Box mode (revealed at fulltime). */
export function isPickupBlackBoxPlayer(state: MatchState, player: PlayerEntity | null | undefined): boolean {
  if (!player) return false;
  const pk = state.config.pickup;
  if (!pk || !pk.enabled || !pk.blackBox) return false;
  if (state.phase === 'fulltime') return false;
  return player.id !== pk.lockedPlayerId;
}

/** Returns masked alias for black-box teammates/opponents during a Pickup match, or real name otherwise. */
export function getPlayerDisplayName(state: MatchState, player: PlayerEntity | null | undefined): string {
  if (!player) return '未知球员';
  if (!isPickupBlackBoxPlayer(state, player)) return player.profile.name;
  return player.team === 'home' ? `队友#${player.profile.number}` : `对手#${player.profile.number}`;
}

function isPickupLockedCtrl(state: MatchState, ctrl: Ctrl | null | undefined): boolean {
  if (!ctrl) return false;
  const pk = state.config.pickup;
  return Boolean(pk && pk.enabled && ctrl.team === 'home');
}

function computeHomeAnchor(
  state: MatchState,
  team: 'home' | 'away',
  slotX: number,
  slotY: number
): { x: number; y: number } {
  const dir = getAttackDir(state, team);
  const { width, height } = state.pitch;
  if (dir === 1) {
    return { x: slotX * width, y: slotY * height };
  }
  return { x: (1 - slotX) * width, y: (1 - slotY) * height };
}

function buildPlayersForTeam(
  state: MatchState,
  teamSide: 'home' | 'away',
  teamId: string,
  formationId: string
): PlayerEntity[] {
  const team = getTeamById(teamId);
  const formation = getFormationById(formationId, state.config.mode);
  const lineup = selectLineupForMode(team, formation.slots.length);

  // Match GK to slot 0, and try to pair roles closely for outfielders
  const gk = lineup.find((p) => p.role === 'GK') ?? lineup[0];
  const remaining = lineup.filter((p) => p.id !== gk.id);

  const ordered = [gk];
  for (let i = 1; i < formation.slots.length; i++) {
    const slotRole = formation.slots[i].role;
    let pickIdx = remaining.findIndex((p) => p.role === slotRole);
    if (pickIdx === -1) {
      // fallback closest role
      pickIdx = 0;
    }
    ordered.push(remaining.splice(pickIdx, 1)[0]);
  }

  return formation.slots.map((slot, idx) => {
    const profile = ordered[idx];
    const anchor = computeHomeAnchor(state, teamSide, slot.x, slot.y);
    const dir = getAttackDir(state, teamSide);
    return {
      id: `${teamSide}_${profile.id}`,
      team: teamSide,
      profile,
      slotIndex: idx,
      slotLabel: slot.label,
      role: slot.role,
      homeX: anchor.x,
      homeY: anchor.y,
      x: anchor.x,
      y: anchor.y,
      vx: 0,
      vy: 0,
      facing: dir === 1 ? 0 : Math.PI,
      stamina: 100,
      stunTimer: 0,
      tackleCooldown: 0,
      dribbleMistakeTimer: randRange(0.45, 0.9),
      aerialErrorX: 0,
      aerialErrorY: 0,
      aiDecisionTimer: randRange(0.05, 0.25),
      aiTargetX: anchor.x,
      aiTargetY: anchor.y,
      animPhase: Math.random() * Math.PI * 2,
      isSprinting: false,
      isSliding: false,
      slideTimer: 0,
      slideVx: 0,
      slideVy: 0,
      goals: 0,
      assists: 0,
      shots: 0,
      saves: 0,
      blunders: 0,
      passesCompleted: 0,
      tacklesWon: 0,
      foulsCommitted: 0,
      yellowCards: 0,
      sentOff: false,
      hasBall: false,
    };
  });
}

export function createMatchState(config: MatchConfig): MatchState {
  const pitch = PITCH_SPECS[config.mode];
  const ball: BallEntity = {
    x: pitch.width / 2,
    y: pitch.height / 2,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    spin: 0,
    radius: 0.34,
    ownerId: null,
    lastTouchTeam: null,
    lastTouchPlayerId: null,
    prevPasserId: null,
    intendedReceiverId: null,
    isHighPass: false,
    kickCooldown: 0,
    shotByTeam: null,
    shotOriginDist: 0,
    shotWasOneOnOne: false,
    offsideTeam: null,
    offsideLineX: null,
    offsidePlayerIds: [],
  };

  const state: MatchState = {
    config,
    pitch,
    phase: 'kickoff',
    half: 1,
    elapsedHalfSec: 0,
    phaseTimer: 1.0,
    restartType: 'kickoff',
    restartTeam: 'home',
    restartX: pitch.width / 2,
    restartY: pitch.height / 2,
    kickoffTeam: 'home',
    homeScore: 0,
    awayScore: 0,
    ball,
    players: [],
    controlledPlayerId: null,
    chargeAction: null,
    chargePower: 0,
    callouts: [],
    commentary: [],
    events: [],
    stats: {
      home: createEmptyStats(),
      away: createEmptyStats(),
    },
    lastGoalInfo: null,
    offsideFlash: null,
    cardFlash: null,
    penalty: null,
    setPieceLock: null,
    referee: config.referee ? { ...config.referee } : { ...PRESET_REFEREES[0] },
    refX: pitch.width / 2,
    refY: pitch.height * 0.25,
    nextKickOffsideExempt: false,
    gkRushTeam: null,
    callPassTimer: 0,
    callPassKind: 'pass',
    callPassPlayerId: null,
    tactics: (() => {
      const homeT = getTeamById(config.homeTeamId);
      const awayT = getTeamById(config.awayTeamId);
      return {
        home: {
          formationId: config.homeFormationId,
          style: homeT.tactic,
          mentality: homeT.defaultMentality ?? 'balanced',
          offBallRun: homeT.defaultOffBallRun ?? 'balanced',
          pressMode: homeT.defaultPressMode ?? 'balanced',
          activeCommand: null,
          activeCommandTimer: 0,
          activeCommandTargetIds: [],
        },
        away: {
          formationId: config.awayFormationId,
          style: awayT.tactic,
          mentality: awayT.defaultMentality ?? 'balanced',
          offBallRun: awayT.defaultOffBallRun ?? 'balanced',
          pressMode: awayT.defaultPressMode ?? 'balanced',
          activeCommand: null,
          activeCommandTimer: 0,
          activeCommandTargetIds: [],
        },
      };
    })(),
    paused: false,
    cameraX: pitch.width / 2,
    cameraY: pitch.height / 2,
    screenShake: 0,
    controllers: buildControllers(config),
    localCtrlId: null,
  };
  state.localCtrlId = config.localCtrlId ?? state.controllers[0]?.id ?? null;

  const homePlayers = buildPlayersForTeam(state, 'home', config.homeTeamId, config.homeFormationId);
  const awayPlayers = buildPlayersForTeam(state, 'away', config.awayTeamId, config.awayFormationId);
  state.players = [...homePlayers, ...awayPlayers];

  setupKickoffPositions(state, 'home');
  const homeTeam = getTeamById(config.homeTeamId);
  const awayTeam = getTeamById(config.awayTeamId);
  addCommentary(
    state,
    `比赛开始！${pitch.venueName}：${homeTeam.name} vs ${awayTeam.name}`,
    'info'
  );
  return state;
}

export function setupKickoffPositions(state: MatchState, kickoffTeam: 'home' | 'away') {
  const { width, height } = state.pitch;
  const cx = width / 2;
  const cy = height / 2;

  // Recompute anchors for current half (respecting any in-match formation changes!)
  const homeForm = getFormationById(state.tactics.home.formationId || state.config.homeFormationId, state.config.mode);
  const awayForm = getFormationById(state.tactics.away.formationId || state.config.awayFormationId, state.config.mode);

  for (const p of state.players) {
    if (p.sentOff) {
      p.x = -50;
      p.y = -50;
      p.vx = 0;
      p.vy = 0;
      p.hasBall = false;
      continue;
    }
    const form = p.team === 'home' ? homeForm : awayForm;
    const slot = form.slots[p.slotIndex];
    const anchor = computeHomeAnchor(state, p.team, slot.x, slot.y);
    p.homeX = anchor.x;
    p.homeY = anchor.y;

    const dir = getAttackDir(state, p.team);
    // Keep players inside their own half for kickoff
    let kx = anchor.x;
    if (dir === 1 && kx > cx - 2.2) kx = cx - 2.2 - (anchor.x - cx) * 0.25;
    if (dir === -1 && kx < cx + 2.2) kx = cx + 2.2 - (anchor.x - cx) * 0.25;
    p.x = clamp(kx, 2, width - 2);
    p.y = anchor.y;
    p.vx = 0;
    p.vy = 0;
    p.facing = dir === 1 ? 0 : Math.PI;
    p.hasBall = false;
    p.stunTimer = 0;
    p.isSliding = false;
    p.slideTimer = 0;
  }

  // Place kickoff taker at center spot
  const takers = state.players
    .filter((p) => p.team === kickoffTeam && p.role !== 'GK')
    .sort((a, b) => b.profile.ovr - a.profile.ovr);
  const taker = takers[0];
  if (taker) {
    const dir = getAttackDir(state, kickoffTeam);
    taker.x = cx - dir * 1.1;
    taker.y = cy;
    taker.facing = dir === 1 ? 0 : Math.PI;
  }

  state.ball.x = cx;
  state.ball.y = cy;
  state.ball.z = 0;
  state.ball.vx = 0;
  state.ball.vy = 0;
  state.ball.vz = 0;
  state.ball.spin = 0;
  state.ball.ownerId = null;
  state.ball.prevPasserId = null;
  state.ball.intendedReceiverId = null;
  state.ball.isHighPass = false;
  state.ball.kickCooldown = 0;
  state.ball.shotByTeam = null;
  state.ball.shotOriginDist = 0;
  state.ball.shotWasOneOnOne = false;
  state.ball.offsideTeam = null;
  state.ball.offsideLineX = null;
  state.ball.offsidePlayerIds = [];
  state.nextKickOffsideExempt = false;

  state.phase = 'kickoff';
  state.phaseTimer = 0.85;
  state.restartType = 'kickoff';
  state.restartTeam = kickoffTeam;
  state.gkRushTeam = null;
  state.setPieceLock = null;

  assignControllersNear(state, 'home', cx, cy);
  assignControllersNear(state, 'away', cx, cy);
  syncLocalView(state);
}

export function startSecondHalf(state: MatchState) {
  state.half = 2;
  state.elapsedHalfSec = 0;
  // Recover some stamina at halftime
  for (const p of state.players) {
    p.stamina = Math.min(100, p.stamina + 38);
  }
  const secondKickoff = state.kickoffTeam === 'home' ? 'away' : 'home';
  setupKickoffPositions(state, secondKickoff);
  addCommentary(state, '下半场易边再战！双方体能有所恢复。', 'info');
  sfx.playWhistle(false);
}

/**
 * Live in-match formation switch: remaps current team players to the new formation slots
 * cleanly while preserving stamina, cards, stats, and sent-off states.
 */
export function setTeamFormationInMatch(
  state: MatchState,
  team: 'home' | 'away',
  formationId: string
): boolean {
  const formation = getFormationById(formationId, state.config.mode);
  if (state.tactics[team].formationId === formation.id) return false;

  state.tactics[team].formationId = formation.id;
  if (team === 'home') state.config.homeFormationId = formation.id;
  else state.config.awayFormationId = formation.id;

  const teamPlayers = state.players.filter((p) => p.team === team);
  const gk = teamPlayers.find((p) => p.role === 'GK' || p.profile.role === 'GK') ?? teamPlayers[0];
  const remaining = teamPlayers.filter((p) => p.id !== gk?.id);

  if (gk && formation.slots[0]) {
    const s0 = formation.slots[0];
    const anc = computeHomeAnchor(state, team, s0.x, s0.y);
    gk.slotIndex = 0;
    gk.slotLabel = s0.label;
    gk.role = s0.role;
    gk.homeX = anc.x;
    gk.homeY = anc.y;
  }

  for (let i = 1; i < formation.slots.length && remaining.length > 0; i++) {
    const slot = formation.slots[i];
    let pickIdx = remaining.findIndex((p) => !p.sentOff && p.profile.role === slot.role);
    if (pickIdx === -1) pickIdx = remaining.findIndex((p) => p.profile.role === slot.role);
    if (pickIdx === -1) pickIdx = remaining.findIndex((p) => !p.sentOff);
    if (pickIdx === -1) pickIdx = 0;

    const chosen = remaining.splice(pickIdx, 1)[0];
    const anc = computeHomeAnchor(state, team, slot.x, slot.y);
    chosen.slotIndex = i;
    chosen.slotLabel = slot.label;
    chosen.role = slot.role;
    chosen.homeX = anc.x;
    chosen.homeY = anc.y;
  }

  const teamName = getTeamById(team === 'home' ? state.config.homeTeamId : state.config.awayTeamId).shortName;
  addCommentary(state, `战术调整：${teamName} 场中变阵为 ${formation.name}！`, 'info');
  return true;
}

/**
 * Live in-match team tactics / mentality / off-ball run / pressing adjustment.
 */
export function setTeamTacticsInMatch(
  state: MatchState,
  team: 'home' | 'away',
  patch: Partial<Pick<TeamLiveTactics, 'style' | 'mentality' | 'offBallRun' | 'pressMode'>>
) {
  const cur = state.tactics[team];
  const changes: string[] = [];
  if (patch.style && patch.style !== cur.style) {
    cur.style = patch.style;
    changes.push(`打法·${TEAM_TACTIC_META[patch.style].label}`);
  }
  if (patch.mentality && patch.mentality !== cur.mentality) {
    cur.mentality = patch.mentality;
    changes.push(`心态·${TEAM_MENTALITY_META[patch.mentality].label}`);
  }
  if (patch.offBallRun && patch.offBallRun !== cur.offBallRun) {
    cur.offBallRun = patch.offBallRun;
    changes.push(`跑位·${OFF_BALL_RUN_META[patch.offBallRun].label}`);
  }
  if (patch.pressMode && patch.pressMode !== cur.pressMode) {
    cur.pressMode = patch.pressMode;
    changes.push(`逼抢·${PRESS_MODE_META[patch.pressMode].label}`);
  }
  if (changes.length > 0) {
    const teamName = getTeamById(team === 'home' ? state.config.homeTeamId : state.config.awayTeamId).shortName;
    addCommentary(state, `${teamName} 调整战术：${changes.join(' / ')}。`, 'info');
  }
}

/**
 * Fires an instant 4.5s off-ball teammate run command (前插身后 / 靠拢接应 / 两翼套边).
 */
export function triggerQuickRunCommand(
  state: MatchState,
  team: 'home' | 'away',
  cmd: QuickRunCommand
): boolean {
  const dir = getAttackDir(state, team);
  const humanIds = humanIdsOf(state, team);
  const owner = getPlayerById(state, state.ball.ownerId);
  const refX = owner && owner.team === team ? owner.x : state.ball.x;
  const refY = owner && owner.team === team ? owner.y : state.ball.y;

  const candidates = state.players.filter(
    (p) => p.team === team && !p.sentOff && p.role !== 'GK' && !humanIds.has(p.id) && p.id !== owner?.id
  );
  if (candidates.length === 0) return false;

  let ranked: PlayerEntity[];
  if (cmd === 'make_run') {
    ranked = [...candidates].sort((a, b) => {
      const score = (p: PlayerEntity) =>
        (p.role === 'FWD' ? 14 : p.role === 'MID' ? 6 : -6) +
        (p.x - refX) * dir * 0.45 -
        Math.hypot(p.x - refX, p.y - refY) * 0.12;
      return score(b) - score(a);
    });
  } else if (cmd === 'come_short') {
    ranked = [...candidates].sort(
      (a, b) => Math.hypot(a.x - refX, a.y - refY) - Math.hypot(b.x - refX, b.y - refY)
    );
  } else {
    ranked = [...candidates].sort((a, b) => {
      const score = (p: PlayerEntity) => {
        const wide = ['LW', 'RW', 'LM', 'RM', 'LB', 'RB'].includes(p.slotLabel) ? 14 : 0;
        const edgeDist = Math.abs(p.y - state.pitch.height / 2);
        return wide + edgeDist * 0.35;
      };
      return score(b) - score(a);
    });
  }

  const picked = ranked.slice(0, 2);
  const tac = state.tactics[team];
  tac.activeCommand = cmd;
  tac.activeCommandTimer = 4.5;
  tac.activeCommandTargetIds = picked.map((p) => p.id);

  const label =
    cmd === 'make_run' ? '收到·前插!' : cmd === 'come_short' ? '来接应!' : '套边拉宽!';
  const color = cmd === 'make_run' ? '#4ade80' : cmd === 'come_short' ? '#38bdf8' : '#facc15';
  for (const p of picked) {
    addCallout(state, p.x, p.y - 1.25, label, color, 1.15);
  }
  const meta = QUICK_RUN_COMMAND_META[cmd];
  if (owner && owner.team === team) {
    addCallout(state, owner.x, owner.y - 1.5, `指令：${meta.label}`, '#e2e8f0', 0.95);
  }
  return true;
}

function findClosestPlayer(
  state: MatchState,
  team: 'home' | 'away',
  x: number,
  y: number,
  excludeGk = false,
  exclude?: string | Set<string> | null
): PlayerEntity | null {
  let best: PlayerEntity | null = null;
  let bestDist = Infinity;
  for (const p of state.players) {
    if (p.team !== team || p.sentOff) continue;
    if (excludeGk && p.role === 'GK') continue;
    if (exclude && (typeof exclude === 'string' ? p.id === exclude : exclude.has(p.id))) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/**
 * Touch-pad directional cone assist: picks the best teammate inside a ±42° cone
 * along (dirX, dirY); returns null if no teammate is in range (kick into open space).
 */
export function findAssistedPassTarget(
  state: MatchState,
  passer: PlayerEntity,
  dirX: number,
  dirY: number,
  isHigh: boolean
): PlayerEntity | null {
  const dirLen = Math.hypot(dirX, dirY);
  const aimAng = dirLen > 0.08 ? Math.atan2(dirY, dirX) : passer.facing;
  const maxDist = isHigh ? 54 : 42;
  const maxConeRad = (42 * Math.PI) / 180;

  let best: PlayerEntity | null = null;
  let bestScore = Infinity;

  for (const m of state.players) {
    if (m.team !== passer.team || m.id === passer.id || m.sentOff) continue;
    const dx = m.x - passer.x;
    const dy = m.y - passer.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 3.6 || dist > maxDist) continue;
    const angDiff = Math.abs(normAngle(Math.atan2(dy, dx) - aimAng));
    if (angDiff > maxConeRad) continue;

    // Prefer tight angular alignment and reasonable passing distance (slightly deprioritize GK)
    const gkPenalty = m.role === 'GK' ? 9 : 0;
    const idealDist = isHigh ? 24 : 15;
    const score = angDiff * 26 + Math.abs(dist - idealDist) * 0.28 + dist * 0.14 + gkPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

function getPlayerById(state: MatchState, id: string | null): PlayerEntity | null {
  if (!id) return null;
  return state.players.find((p) => p.id === id) ?? null;
}

// ================= MULTI-HUMAN CONTROLLERS (single-player / LAN 1v1 / co-op) =================
type Ctrl = MatchState['controllers'][number];

const CTRL_COLORS = ['#facc15', '#22d3ee', '#f472b6', '#a3e635', '#fb923c', '#c084fc', '#f87171', '#60a5fa'];

export const NEUTRAL_INPUT: InputSnapshot = {
  moveX: 0,
  moveY: 0,
  sprint: false,
  mouseScreenX: 0,
  mouseScreenY: 0,
  mouseWorldX: 0,
  mouseWorldY: 0,
  mouseActive: false,
  highBallMod: false,
  gkRush: false,
  passHeld: false,
  passJustPressed: false,
  passReleased: false,
  shootHeld: false,
  shootJustPressed: false,
  shootReleased: false,
  skillPressed: false,
  foulPressed: false,
  pausePressed: false,
};

function buildControllers(config: MatchConfig): Ctrl[] {
  const slots =
    config.humans && config.humans.length > 0
      ? config.humans
      : config.controlSide === 'spectate'
      ? []
      : [{ id: 'local', team: config.controlSide, name: 'P1' }];
  return slots.map((s, i) => ({
    id: s.id,
    team: s.team,
    name: s.name || `P${i + 1}`,
    color: s.color || CTRL_COLORS[i % CTRL_COLORS.length],
    controlledPlayerId: null,
    chargeAction: null,
    chargePower: 0,
  }));
}

function teamHasHuman(state: MatchState, team: 'home' | 'away'): boolean {
  return state.controllers.some((c) => c.team === team);
}

function getCtrlByPlayer(state: MatchState, playerId: string): Ctrl | null {
  return state.controllers.find((c) => c.controlledPlayerId === playerId) ?? null;
}

/** Ids of players currently driven by humans on `team` (optionally excluding one controller). */
function humanIdsOf(state: MatchState, team: 'home' | 'away', except?: Ctrl): Set<string> {
  const s = new Set<string>();
  for (const c of state.controllers) {
    if (c.team === team && c !== except && c.controlledPlayerId) s.add(c.controlledPlayerId);
  }
  return s;
}

function giveControl(state: MatchState, ctrl: Ctrl, player: PlayerEntity) {
  if (isPickupLockedCtrl(state, ctrl)) {
    ctrl.controlledPlayerId = state.config.pickup!.lockedPlayerId;
    return;
  }
  const other = state.controllers.find((c) => c !== ctrl && c.controlledPlayerId === player.id);
  if (other) other.controlledPlayerId = ctrl.controlledPlayerId;
  ctrl.controlledPlayerId = player.id;
}

function assignControllersNear(state: MatchState, team: 'home' | 'away', x: number, y: number) {
  const taken = new Set<string>();
  for (const c of state.controllers) {
    if (c.team !== team) continue;
    if (isPickupLockedCtrl(state, c)) {
      c.controlledPlayerId = state.config.pickup!.lockedPlayerId;
      c.chargeAction = null;
      c.chargePower = 0;
      taken.add(state.config.pickup!.lockedPlayerId);
      continue;
    }
    const p = findClosestPlayer(state, team, x, y, true, taken);
    c.controlledPlayerId = p ? p.id : null;
    c.chargeAction = null;
    c.chargePower = 0;
    if (p) taken.add(p.id);
  }
}

/** Mirror the local controller into the legacy single-view fields used by renderer & HUD. */
export function syncLocalView(state: MatchState) {
  const c = state.controllers.find((k) => k.id === state.localCtrlId) ?? null;
  state.controlledPlayerId = c ? c.controlledPlayerId : null;
  state.chargeAction = c ? c.chargeAction : null;
  state.chargePower = c ? c.chargePower : 0;
}

/** Remove a human (e.g. LAN guest disconnected) — their player falls back to AI. */
export function removeController(state: MatchState, ctrlId: string) {
  state.controllers = state.controllers.filter((c) => c.id !== ctrlId);
  syncLocalView(state);
}

function isHumanControlled(state: MatchState, p: PlayerEntity): boolean {
  return state.controllers.some((c) => c.controlledPlayerId === p.id);
}

function hasTrait(p: PlayerEntity, trait: PlayerEntity['profile']['traits'][number]): boolean {
  return p.profile.traits.includes(trait);
}

function getDifficultyScale(state: MatchState, team: 'home' | 'away'): number {
  // Applies only to AI opponents when human is playing
  if (state.controllers.length === 0 || teamHasHuman(state, team)) {
    return 1.0;
  }
  if (state.config.difficulty === 'campus') return 0.88;
  if (state.config.difficulty === 'district') return 1.08;
  return 1.0;
}

function getMaxSpeed(
  p: PlayerEntity,
  sprinting: boolean,
  hasBall: boolean,
  forceSprint = false
): number {
  const d = p.profile.detailed;
  const spdStat = d.speed;
  const dri = d.dribbling;
  const heightCm = p.profile.heightCm ?? 176;
  // Realistic off-ball speed band: rookies & varsity players don't differ 2.4x without the ball
  // (~4.9 m/s jog for 1-speed vs ~7.0 m/s for 30-speed); real separation shows on the ball & in bursts
  let speed = 4.85 + (spdStat / 30) * 2.15;
  if (hasTrait(p, 'SPEEDSTER')) speed += 0.32;
  if (heightCm >= 195 && spdStat < 22) speed -= 0.18;
  else if (heightCm <= 160 && d.agility >= 14) speed += 0.1;
  if (sprinting && p.stamina > 8) {
    const sprintMult = 1.22 + (spdStat / 30) * 0.13;
    speed *= sprintMult;
  } else if (forceSprint && sprinting) {
    const forceMult = 1.14 + (spdStat / 30) * 0.1;
    speed *= forceMult;
  }
  if (p.stamina < 25) {
    const fatigueFloor = (0.76 + (d.stamina / 30) * 0.12) + (forceSprint ? 0.08 : 0);
    speed *= Math.min(1, fatigueFloor + (p.stamina / 25) * (1 - fatigueFloor));
  }
  if (hasBall) {
    // Dribbling skill still clearly separates on-ball pace
    const driFactor = 0.68 + (dri / 30) * 0.28;
    speed *= driFactor;
  }
  return speed;
}

/** Checks if a kick angle forces the player to use their weak foot. */
function isUsingWeakFoot(p: PlayerEntity, kickAngle: number): boolean {
  const pref = p.profile.preferredFoot ?? 'right';
  if (pref === 'both') return false;
  const rel = normAngle(kickAngle - p.facing);
  // Right-footed player cutting sharply to their left (negative Y in screen coords) uses left foot, and vice versa
  if (pref === 'right') return rel < -0.58;
  return rel > 0.58;
}

/** Counts nearby opposing defenders within radius (for composure pressure checks). */
function isUnderHeavyPressure(state: MatchState, p: PlayerEntity, radius = 2.7): boolean {
  for (const o of state.players) {
    if (o.team === p.team || o.sentOff) continue;
    if (Math.hypot(o.x - p.x, o.y - p.y) < radius) return true;
  }
  return false;
}

/**
 * Executes a player's signature (or contextual) blunder with distinct ball & stun physics!
 */
function triggerSignatureBlunder(
  state: MatchState,
  p: PlayerEntity,
  context: 'kick' | 'dribble' | 'trap' | 'aerial' | 'gk'
) {
  const ball = state.ball;
  let style: BlunderStyle = p.profile.signatureBlunder ?? 'random';
  if (style === 'random') {
    if (context === 'gk') style = 'butter_fingers';
    else if (context === 'aerial') style = 'header_whiff';
    else if (context === 'dribble') {
      const opts: BlunderStyle[] = ['step_on_ball', 'trip_shoelace', 'shin_bounce'];
      style = opts[Math.floor(Math.random() * opts.length)];
    } else if (context === 'trap') {
      const opts: BlunderStyle[] = ['shin_bounce', 'step_on_ball', 'own_goal_panic', 'butter_fingers'];
      style = opts[Math.floor(Math.random() * opts.length)];
    } else {
      const opts: BlunderStyle[] = ['air_kick', 'sky_clearance', 'left_foot_curse', 'own_goal_panic'];
      style = opts[Math.floor(Math.random() * opts.length)];
    }
  }

  const label = BLUNDER_STYLE_META[style].label;
  setBallOwner(state, null);
  ball.lastTouchTeam = p.team;
  ball.lastTouchPlayerId = p.id;
  ball.kickCooldown = 0.34;
  p.blunders++;
  state.stats[p.team].blunders++;

  const dir = getAttackDir(state, p.team);
  const f = p.facing;

  switch (style) {
    case 'air_kick': {
      // Swings & misses! Player stumbles forward, ball barely nudges
      ball.vx = Math.cos(f) * randRange(1.2, 2.8);
      ball.vy = Math.sin(f) * randRange(1.2, 2.8);
      ball.vz = 0.3;
      p.stunTimer = 0.56;
      addCallout(state, p.x, p.y - 1.25, '抡空踢空气!', '#f87171', 1.3);
      break;
    }
    case 'step_on_ball': {
      // Steps on ball and slips flat; ball pops backward!
      const back = f + Math.PI + randRange(-0.5, 0.5);
      ball.vx = Math.cos(back) * randRange(3.2, 5.5);
      ball.vy = Math.sin(back) * randRange(3.2, 5.5);
      ball.vz = randRange(0.8, 1.8);
      p.stunTimer = 0.72;
      addCallout(state, p.x, p.y - 1.25, '踩球滑倒!', '#f87171', 1.35);
      break;
    }
    case 'shin_bounce': {
      // Ricochets wildly off the shin 3–5 meters away!
      const ang = f + randRange(-1.05, 1.05);
      ball.vx = Math.cos(ang) * randRange(7.5, 11.5);
      ball.vy = Math.sin(ang) * randRange(7.5, 11.5);
      ball.vz = randRange(1.6, 3.2);
      p.stunTimer = 0.32;
      addCallout(state, p.x, p.y - 1.25, '小腿停球三米!', '#f87171', 1.3);
      break;
    }
    case 'sky_clearance': {
      // Accidentally blasts ball into outer space!
      const ang = f + randRange(-0.7, 0.7);
      ball.vx = Math.cos(ang) * randRange(4.0, 8.5);
      ball.vy = Math.sin(ang) * randRange(4.0, 8.5);
      ball.vz = randRange(10.5, 13.5);
      ball.isHighPass = true;
      p.stunTimer = 0.3;
      addCallout(state, p.x, p.y - 1.25, '一脚踢飞机!', '#fb923c', 1.3);
      break;
    }
    case 'own_goal_panic': {
      // Panics and pokes ball dangerously back toward own half!
      const backAng = (dir === 1 ? Math.PI : 0) + randRange(-0.75, 0.75);
      ball.vx = Math.cos(backAng) * randRange(6.5, 10.5);
      ball.vy = Math.sin(backAng) * randRange(6.5, 10.5);
      ball.vz = randRange(0.8, 2.2);
      p.stunTimer = 0.36;
      addCallout(state, p.x, p.y - 1.25, '解围踢疵惊魂!', '#fb7185', 1.35);
      break;
    }
    case 'header_whiff': {
      const wildAng = Math.random() * Math.PI * 2;
      ball.vx = Math.cos(wildAng) * randRange(4.2, 8.5);
      ball.vy = Math.sin(wildAng) * randRange(4.2, 8.5);
      ball.vz = randRange(3.0, 5.5);
      ball.isHighPass = false;
      p.stunTimer = 0.42;
      state.stats[p.team].aerialWhiffs++;
      addCallout(state, p.x, p.y - 1.25, '闭眼冒顶!', '#fb923c', 1.3);
      break;
    }
    case 'left_foot_curse': {
      // Horrific outside-of-boot slice sideways!
      const sliceAng = f + (Math.random() < 0.5 ? 1 : -1) * randRange(0.68, 1.08);
      ball.vx = Math.cos(sliceAng) * randRange(9.0, 14.0);
      ball.vy = Math.sin(sliceAng) * randRange(9.0, 14.0);
      ball.vz = randRange(1.5, 3.5);
      ball.spin = (Math.random() < 0.5 ? 1 : -1) * 2.4;
      p.stunTimer = 0.28;
      addCallout(state, p.x, p.y - 1.25, '逆足踢呲!', '#f87171', 1.3);
      break;
    }
    case 'trip_shoelace': {
      // Trips over own feet while sprinting; ball rolls away ahead
      ball.vx = Math.cos(f) * randRange(6.5, 9.5);
      ball.vy = Math.sin(f) * randRange(6.5, 9.5);
      ball.vz = 0.4;
      p.stunTimer = 0.65;
      addCallout(state, p.x, p.y - 1.25, '左脚绊右脚!', '#f87171', 1.35);
      break;
    }
    case 'butter_fingers':
    default: {
      const ang = f + randRange(-0.9, 0.9);
      ball.vx = Math.cos(ang) * randRange(3.5, 6.5);
      ball.vy = Math.sin(ang) * randRange(3.5, 6.5);
      ball.vz = randRange(0.8, 2.0);
      p.stunTimer = 0.48;
      addCallout(state, p.x, p.y - 1.25, '黄油手脱手!', '#fb7185', 1.3);
      break;
    }
  }

  sfx.playBlunder();
  if (Math.random() < 0.36) {
    addCommentary(
      state,
      `名场面！${p.profile.name}触发专属失误【${label}】，现场一片欢呼笑声！`,
      'blunder'
    );
  }
}

function isInsideDefendingPenaltyBox(
  state: MatchState,
  defendingTeam: 'home' | 'away',
  x: number,
  y: number
): boolean {
  const { width, height, penaltyLength, penaltyWidth } = state.pitch;
  const defDir = getAttackDir(state, defendingTeam); // defends x=0 if defDir===1, else x=width
  const inY = Math.abs(y - height / 2) <= penaltyWidth / 2;
  if (!inY) return false;
  if (defDir === 1) {
    return x <= penaltyLength;
  }
  return x >= width - penaltyLength;
}

/**
 * Sets up a live interactive Penalty Kick at the penalty spot!
 */
export function setupPenaltyKick(state: MatchState, attackingTeam: 'home' | 'away') {
  const { width, height, penaltySpot, penaltyLength } = state.pitch;
  const dir = getAttackDir(state, attackingTeam);
  const defTeam: 'home' | 'away' = attackingTeam === 'home' ? 'away' : 'home';
  const goalX = dir === 1 ? width : 0;
  const spotX = dir === 1 ? width - penaltySpot : penaltySpot;
  const spotY = height / 2;

  // Pick best non-sent-off penalty taker (highest SHO)
  const candidates = state.players
    .filter((p) => p.team === attackingTeam && !p.sentOff && p.role !== 'GK')
    .sort((a, b) => b.profile.stats.sho - a.profile.stats.sho);
  const taker = candidates[0] ?? state.players.find((p) => p.team === attackingTeam && !p.sentOff)!;
  const gk =
    state.players.find((p) => p.team === defTeam && p.role === 'GK' && !p.sentOff) ??
    state.players.find((p) => p.team === defTeam && !p.sentOff)!;

  // Place taker behind spot, GK on goal line, everyone else cleanly outside penalty box!
  const lineOutsideX = dir === 1 ? width - penaltyLength - 3.2 : penaltyLength + 3.2;
  let othersIdx = 0;
  for (const p of state.players) {
    if (p.sentOff) continue;
    p.vx = 0;
    p.vy = 0;
    p.hasBall = false;
    p.stunTimer = 0;
    p.isSliding = false;

    if (p.id === taker.id) {
      p.x = spotX - dir * 1.4;
      p.y = spotY;
      p.facing = dir === 1 ? 0 : Math.PI;
    } else if (p.id === gk.id) {
      p.x = goalX - dir * 1.1;
      p.y = spotY;
      p.facing = dir === 1 ? Math.PI : 0;
    } else {
      const spreadY = ((othersIdx % 9) - 4) * 5.2;
      p.x = clamp(lineOutsideX - dir * Math.floor(othersIdx / 9) * 3.5, 4, width - 4);
      p.y = clamp(spotY + spreadY, 4, height - 4);
      p.facing = Math.atan2(spotY - p.y, spotX - p.x);
      othersIdx++;
    }
  }

  setBallOwner(state, null);
  state.ball.x = spotX;
  state.ball.y = spotY;
  state.ball.z = 0;
  state.ball.vx = 0;
  state.ball.vy = 0;
  state.ball.vz = 0;
  state.ball.isHighPass = false;
  state.ball.shotByTeam = null;
  state.gkRushTeam = null;

  const takerCtrl = state.controllers.find((c) => c.team === attackingTeam) ?? null;
  const gkCtrl = state.controllers.find((c) => c.team === defTeam) ?? null;
  const pickupLockedTaker = isPickupLockedCtrl(state, takerCtrl);
  const pickupLockedGk = isPickupLockedCtrl(state, gkCtrl);
  const takenByHuman = takerCtrl !== null && (!pickupLockedTaker || taker.id === state.config.pickup!.lockedPlayerId);
  const defendedByHuman = gkCtrl !== null && (!pickupLockedGk || gk.id === state.config.pickup!.lockedPlayerId);
  if (takerCtrl && takenByHuman) giveControl(state, takerCtrl, taker);
  if (gkCtrl && defendedByHuman) giveControl(state, gkCtrl, gk);

  state.stats[attackingTeam].penaltiesAwarded++;
  state.phase = 'penalty';
  state.restartType = 'penalty';
  state.restartTeam = attackingTeam;
  state.penalty = {
    attackingTeam,
    takerId: taker.id,
    gkId: gk.id,
    spotX,
    spotY,
    goalX,
    phase: 'ready',
    timer: takenByHuman ? 8.0 : 1.55,
    gkDiveDir: 0,
    takenByHuman,
    defendedByHuman,
    takerCtrlId: takerCtrl ? takerCtrl.id : null,
    gkCtrlId: gkCtrl ? gkCtrl.id : null,
  };
  addCommentary(
    state,
    `点球判罚：${taker.profile.name} 站上十二码点，面对门将 ${gk.profile.name}。`,
    'highlight'
  );
}

/**
 * Executes a deliberate tactical foul (C key or AI foulTendency / reckless slide)
 * with realistic referee card judgment (Yellow / 2nd Yellow Red / Straight Red) & Penalty/Free Kick!
 */
export function attemptTacticalFoul(
  state: MatchState,
  fouler: PlayerEntity,
  fromRecklessSlide = false
): boolean {
  if (fouler.sentOff || fouler.stunTimer > 0 || fouler.tackleCooldown > 0) return false;
  fouler.tackleCooldown = 0.9;

  const style: FoulStyle = fromRecklessSlide
    ? 'reckless_slide'
    : fouler.profile.foulStyle ?? 'jersey_pull';

  // Find opponent target (prefer ball carrier, else nearest opponent within foul reach)
  const reach = style === 'reckless_slide' ? 3.5 : style === 'shoulder_barge' ? 2.6 : 2.85;
  const owner = getPlayerById(state, state.ball.ownerId);
  let victim: PlayerEntity | null = null;
  if (owner && owner.team !== fouler.team && !owner.sentOff && Math.hypot(owner.x - fouler.x, owner.y - fouler.y) <= reach) {
    if (isGkHoldingBall(state, owner)) {
      addCallout(state, fouler.x, fouler.y - 1.1, '门将抱球不可抢断', '#7dd3fc', 1.0);
      return false;
    }
    victim = owner;
  } else {
    let bestD = reach;
    for (const o of state.players) {
      if (o.team === fouler.team || o.sentOff || o.role === 'GK') continue;
      const d = Math.hypot(o.x - fouler.x, o.y - fouler.y);
      if (d < bestD) {
        bestD = d;
        victim = o;
      }
    }
  }

  if (!victim) {
    // Whiffed foul lunge
    fouler.stunTimer = 0.35;
    addCallout(state, fouler.x, fouler.y - 1.1, '没拉到人!', '#94a3b8', 0.85);
    return false;
  }

  // Physical impact on victim based on foulStyle & physique!
  const ang = Math.atan2(victim.y - fouler.y, victim.x - fouler.x);
  const physForce = ((fouler.profile.physique ?? 14) - (victim.profile.physique ?? 14)) * 0.12;
  if (style === 'shoulder_barge') {
    const push = clamp(1.6 + physForce, 0.8, 3.2);
    victim.x = clamp(victim.x + Math.cos(ang) * push, 1.2, state.pitch.width - 1.2);
    victim.y = clamp(victim.y + Math.sin(ang) * push, 1.2, state.pitch.height - 1.2);
    victim.stunTimer = 0.72;
  } else if (style === 'reckless_slide') {
    victim.stunTimer = 0.95;
  } else {
    victim.stunTimer = 0.65;
  }
  victim.vx *= 0.1;
  victim.vy *= 0.1;

  // Referee detection check governed by custom RefereeConfig (foulStrictness, accuracy, bias)!
  const ref = state.referee;
  const strictFactor = (ref.foulStrictness - 5) * 0.045; // -0.18 .. +0.225
  const accFactor = (ref.accuracy - 5) * 0.035;          // -0.14 .. +0.175
  const biasDetectShift =
    ref.bias === fouler.team ? -0.22 : ref.bias === victim.team ? 0.16 : 0;

  let baseDetect = style === 'clean_nudge' ? 0.52 : 0.9;
  const detectProb = clamp(baseDetect + strictFactor + accFactor + biasDetectShift, 0.18, 0.99);

  if (Math.random() > detectProb) {
    // Referee missed / let play continue!
    sfx.playTackle();
    if (victim.hasBall) {
      setBallOwner(state, fouler);
    }
    const reason =
      ref.bias === fouler.team
        ? `裁判【${ref.name}】偏哨放过!`
        : ref.accuracy <= 4
        ? `裁判【${ref.name}】没看见!`
        : style === 'clean_nudge'
        ? '隐蔽小动作逃过哨子!'
        : '裁判示意继续比赛!';
    addCallout(state, fouler.x, fouler.y - 1.25, reason, '#a78bfa', 1.25);
    return true;
  }

  // ========= REFEREE WHISTLE: FOUL CONFIRMED! =========
  fouler.foulsCommitted++;
  state.stats[fouler.team].fouls++;
  const foulLabel = FOUL_STYLE_META[style].label;
  const isPenalty = isInsideDefendingPenaltyBox(state, fouler.team, victim.x, victim.y);

  // Check if DOGSO (last-man foul denying clear goalscoring run in attacking half!)
  const atkDir = getAttackDir(state, victim.team);
  const inAttackHalf = atkDir === 1 ? victim.x > state.pitch.width * 0.52 : victim.x < state.pitch.width * 0.48;
  let defendersAhead = 0;
  for (const d of state.players) {
    if (d.team !== fouler.team || d.sentOff || d.role === 'GK' || d.id === fouler.id) continue;
    const ahead = atkDir === 1 ? d.x > victim.x - 1.0 : d.x < victim.x + 1.0;
    if (ahead) defendersAhead++;
  }
  const isLastMan = inAttackHalf && defendersAhead === 0;

  // Determine card severity scaled by custom Referee cardStrictness & bias!
  let redChance = 0.02;
  let yellowChance = 0.42;
  switch (style) {
    case 'reckless_slide':
      redChance = isLastMan ? 0.55 : 0.28;
      yellowChance = 0.65;
      break;
    case 'ankle_trip':
      redChance = isLastMan ? 0.36 : 0.1;
      yellowChance = 0.68;
      break;
    case 'shoulder_barge':
      redChance = isLastMan ? 0.24 : 0.08;
      yellowChance = 0.52;
      break;
    case 'jersey_pull':
      redChance = isLastMan ? 0.22 : 0.02;
      yellowChance = isLastMan ? 0.72 : 0.56;
      break;
    case 'handball_panic':
      redChance = isPenalty ? 0.2 : 0.05;
      yellowChance = 0.55;
      break;
    case 'clean_nudge':
      redChance = 0.01;
      yellowChance = 0.26;
      break;
  }

  const cardMult =
    (0.35 + (ref.cardStrictness / 10) * 1.45) *
    (ref.bias === fouler.team ? 0.58 : ref.bias === victim.team ? 1.42 : 1.0);
  redChance = clamp(redChance * cardMult, 0, 0.92);
  yellowChance = clamp(yellowChance * cardMult, 0, 0.96);

  let cardOutcome: 'foul_only' | 'yellow' | 'second_yellow' | 'red' = 'foul_only';
  const roll = Math.random();
  if (roll < redChance) {
    cardOutcome = 'red';
    fouler.sentOff = true;
    state.stats[fouler.team].redCards++;
  } else if (roll < redChance + yellowChance) {
    fouler.yellowCards++;
    state.stats[fouler.team].yellowCards++;
    if (fouler.yellowCards >= 2) {
      cardOutcome = 'second_yellow';
      fouler.sentOff = true;
      state.stats[fouler.team].redCards++;
    } else {
      cardOutcome = 'yellow';
    }
  }

  // If sent off, move player off pitch & reassign human control if needed
  if (fouler.sentOff) {
    fouler.hasBall = false;
    fouler.x = -50;
    fouler.y = -50;
    for (const c of state.controllers) {
      if (c.controlledPlayerId !== fouler.id) continue;
      const replacement = findClosestPlayer(
        state,
        fouler.team,
        state.ball.x,
        state.ball.y,
        true,
        humanIdsOf(state, fouler.team)
      );
      c.controlledPlayerId = replacement ? replacement.id : null;
    }
  }

  state.cardFlash = {
    card: cardOutcome,
    playerName: fouler.profile.name,
    playerNumber: fouler.profile.number,
    team: fouler.team,
    foulLabel,
    isPenalty,
    timer: 2.3,
  };

  if (cardOutcome === 'red' || cardOutcome === 'second_yellow') {
    addMatchEvent(
      state,
      fouler.team,
      'red',
      fouler.profile.name,
      fouler.profile.number,
      cardOutcome === 'second_yellow' ? `两黄变一红 · ${foulLabel}` : `直红 · ${foulLabel}`
    );
  } else if (cardOutcome === 'yellow') {
    addMatchEvent(state, fouler.team, 'yellow', fouler.profile.name, fouler.profile.number, foulLabel);
  }
  if (isPenalty) {
    addMatchEvent(
      state,
      victim.team,
      'penalty',
      victim.profile.name,
      victim.profile.number,
      `造点（${fouler.profile.name} 禁区犯规）`
    );
  }

  const cardTag =
    cardOutcome === 'red'
      ? `主裁${ref.name}直接出示红牌将其罚下。`
      : cardOutcome === 'second_yellow'
      ? `主裁${ref.name}出示第二张黄牌，两黄变一红罚下。`
      : cardOutcome === 'yellow'
      ? `主裁${ref.name}出示黄牌警告。`
      : `主裁${ref.name}鸣哨判罚犯规。`;
  const penTag = isPenalty ? ' 犯规地点在禁区内，判罚点球！' : '';
  addCallout(
    state,
    victim.x,
    victim.y - 1.35,
    `${foulLabel}${cardOutcome === 'red' || cardOutcome === 'second_yellow' ? ' · 红牌' : cardOutcome === 'yellow' ? ' · 黄牌' : ''}`,
    cardOutcome === 'red' || cardOutcome === 'second_yellow' ? '#ef4444' : '#facc15',
    1.6
  );
  addCommentary(
    state,
    `${fouler.profile.name}（${foulLabel}）放倒${victim.profile.name}，${cardTag}${penTag}`,
    cardOutcome === 'red' || cardOutcome === 'second_yellow' || isPenalty ? 'goal' : 'highlight'
  );

  sfx.playWhistle(true);
  setBallOwner(state, null);
  state.ball.vx = 0;
  state.ball.vy = 0;
  state.ball.vz = 0;
  state.gkRushTeam = null;

  if (isPenalty) {
    setupPenaltyKick(state, victim.team);
  } else {
    state.phase = 'out_of_play';
    state.phaseTimer = 1.35;
    state.restartType = 'free_kick';
    state.restartTeam = victim.team;
    state.restartX = clamp(victim.x, 4, state.pitch.width - 4);
    state.restartY = clamp(victim.y, 4, state.pitch.height - 4);
  }
  return true;
}

function setBallOwner(state: MatchState, player: PlayerEntity | null) {
  const prevTouchId = state.ball.lastTouchPlayerId;
  for (const p of state.players) {
    p.hasBall = false;
  }
  state.ball.ownerId = player ? player.id : null;
  if (player) {
    player.hasBall = true;
    state.ball.lastTouchTeam = player.team;
    state.ball.lastTouchPlayerId = player.id;
    state.ball.intendedReceiverId = null;
    state.ball.isHighPass = false;
    state.ball.shotByTeam = null;
    state.ball.shotOriginDist = 0;
    state.ball.offsideTeam = null;
    state.ball.offsideLineX = null;
    state.ball.offsidePlayerIds = [];
    // Human team gains the ball: the passer's controller follows the ball (co-op), else nearest human
    // In Pickup single-player lock mode, NEVER switch control away from the user's locked player!
    if (!getCtrlByPlayer(state, player.id)) {
      const teamCtrls = state.controllers.filter(
        (c) => c.team === player.team && !isPickupLockedCtrl(state, c)
      );
      if (teamCtrls.length > 0) {
        let chosen = teamCtrls.find((c) => c.controlledPlayerId !== null && c.controlledPlayerId === prevTouchId);
        if (!chosen) {
          let bestD = Infinity;
          for (const c of teamCtrls) {
            const cp = getPlayerById(state, c.controlledPlayerId);
            const d = cp ? Math.hypot(cp.x - player.x, cp.y - player.y) : 999;
            if (d < bestD) {
              bestD = d;
              chosen = c;
            }
          }
        }
        if (chosen) chosen.controlledPlayerId = player.id;
      }
    }
  }
}

/**
 * Laws of the Game: X coordinate of the second-to-last defending player
 * (usually the last outfield defender, since GK is typically last).
 */
function getSecondLastDefenderX(state: MatchState, defendingTeam: 'home' | 'away'): number {
  const attackingTeam: 'home' | 'away' = defendingTeam === 'home' ? 'away' : 'home';
  const atkDir = getAttackDir(state, attackingTeam);
  const xs = state.players
    .filter((p) => p.team === defendingTeam)
    .map((p) => p.x);

  if (atkDir === 1) {
    // Attacking right (+X): defending goal is at x = width, sort descending
    xs.sort((a, b) => b - a);
    return xs[1] ?? state.pitch.width * 0.85;
  } else {
    // Attacking left (-X): defending goal is at x = 0, sort ascending
    xs.sort((a, b) => a - b);
    return xs[1] ?? state.pitch.width * 0.15;
  }
}

/**
 * Effective offside line for `attackingTeam` given current `ballX`.
 * A player cannot be offside in their own half or behind the ball.
 */
function getEffectiveOffsideLineX(
  state: MatchState,
  attackingTeam: 'home' | 'away',
  ballX: number
): number {
  const dir = getAttackDir(state, attackingTeam);
  const defTeam: 'home' | 'away' = attackingTeam === 'home' ? 'away' : 'home';
  const secondLastDef = getSecondLastDefenderX(state, defTeam);
  const halfX = state.pitch.width / 2;
  if (dir === 1) {
    return Math.max(halfX, ballX, secondLastDef);
  }
  return Math.min(halfX, ballX, secondLastDef);
}

function isPlayerInOffsidePosition(
  state: MatchState,
  player: PlayerEntity,
  ballX: number
): boolean {
  const dir = getAttackDir(state, player.team);
  const lineX = getEffectiveOffsideLineX(state, player.team, ballX);
  const margin = 0.35; // slight FIFA tolerance
  return dir === 1 ? player.x > lineX + margin : player.x < lineX - margin;
}

/**
 * Returns minimum perpendicular distance from any opponent to segment (ax,ay)->(bx,by).
 * Used by AI so it doesn't pass directly into an opponent's legs!
 */
function getPassLaneClearance(
  state: MatchState,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  team: 'home' | 'away'
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq < 0.01) return 10;
  let minDist = Infinity;
  for (const o of state.players) {
    if (o.team === team) continue;
    const t = clamp(((o.x - ax) * abx + (o.y - ay) * aby) / abLenSq, 0.08, 0.96);
    const px = ax + abx * t;
    const py = ay + aby * t;
    const d = Math.hypot(o.x - px, o.y - py);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

/**
 * Executes a legal two-handed overhead Throw-in (手抛界外球) instead of kicking with feet!
 * Low-skill / rookie players may commit a Foul Throw (双脚离地 / 踩线 / 未过头顶 / 单手甩球),
 * triggering a referee whistle and turning the throw-in over to the opposing team!
 */
function performThrowIn(
  state: MatchState,
  thrower: PlayerEntity,
  kind: 'pass' | 'through' | 'lob' | 'shoot',
  power: number,
  aimX: number,
  aimY: number,
  explicitTarget?: PlayerEntity | null,
  manualDist?: number
) {
  const sp = state.setPieceLock;
  const ball = state.ball;
  const d = thrower.profile.detailed;
  const ovr = thrower.profile.ovr;
  const teamStats = state.stats[thrower.team];
  const isManualFreeAim = manualDist !== undefined;
  const { height } = state.pitch;
  const isTopEdge = (sp ? sp.spotY : thrower.y) < height / 2;

  // Determine throw aim vector (clamped strictly inward onto the pitch)
  let dx = aimX;
  let dy = aimY;
  if (!isManualFreeAim && explicitTarget) {
    dx = explicitTarget.x - thrower.x;
    dy = explicitTarget.y - thrower.y;
  }
  if (Math.hypot(dx, dy) < 0.05) {
    dx = Math.cos(thrower.facing);
    dy = Math.sin(thrower.facing);
  }
  if (isTopEdge && dy < 0.14) dy = 0.22;
  if (!isTopEdge && dy > -0.14) dy = -0.22;
  const targetAngle = Math.atan2(dy, dx);

  // ========= FOUL THROW CHECK (低水平球员界外球违例 -> 裁判吹哨换发!) =========
  const throwSkill = d.passAccuracy * 0.45 + d.composure * 0.3 + d.strength * 0.25;
  let foulThrowProb = 0;
  if (ovr < 5 || throwSkill < 6) {
    foulThrowProb = 0.34 + power * 0.14;
  } else if (throwSkill < 12) {
    foulThrowProb = ((12 - throwSkill) / 6) * 0.2 + power * 0.05;
  } else if (thrower.stamina < 15 && throwSkill < 15) {
    foulThrowProb = 0.05;
  }

  if (foulThrowProb > 0 && Math.random() < foulThrowProb) {
    const ref = state.referee;
    const spotProb = clamp(
      0.52 + (ref.accuracy / 10) * 0.48 + (ref.bias === thrower.team ? -0.16 : ref.bias !== 'neutral' ? 0.1 : 0),
      0.35,
      1.0
    );
    const reasons =
      d.strength < 8
        ? ['球未过头顶', '单手甩球违例', '双脚离地跳抛']
        : ['双脚离地跳抛', '踩线越界违例', '球未过头顶', '单手甩球违例'];
    const reason = reasons[Math.floor(Math.random() * reasons.length)];

    if (Math.random() < spotProb) {
      const oppTeam: 'home' | 'away' = thrower.team === 'home' ? 'away' : 'home';
      const oppName = getTeamById(
        oppTeam === 'home' ? state.config.homeTeamId : state.config.awayTeamId
      ).shortName;
      thrower.blunders++;
      teamStats.blunders++;
      thrower.stunTimer = 0.65;
      addCallout(state, thrower.x, isTopEdge ? 2.2 : height - 2.2, `界外球违例·${reason}!`, '#f87171', 1.65);
      addCommentary(
        state,
        `【界外球违例】主裁${ref.name}鸣哨！${thrower.profile.name}(能力${ovr})掷界外球${reason}，球权交换由${oppName}原地换发！`,
        'blunder'
      );
      sfx.playBlunder();
      sfx.playWhistle(true);

      const spotX = sp ? sp.spotX : clamp(thrower.x, 2, state.pitch.width - 2);
      const spotY = sp ? sp.spotY : isTopEdge ? 0.35 : height - 0.35;
      state.setPieceLock = null;
      setBallOwner(state, null);
      ball.x = spotX;
      ball.y = spotY;
      ball.z = 0.35;
      ball.vx = 0;
      ball.vy = 0;
      ball.vz = 0;
      ball.isHighPass = false;
      ball.shotByTeam = null;
      ball.shotWasOneOnOne = false;
      state.phase = 'out_of_play';
      state.phaseTimer = 1.25;
      state.restartType = 'throw_in';
      state.restartTeam = oppTeam;
      state.restartX = spotX;
      state.restartY = spotY;
      return;
    } else {
      addCallout(state, thrower.x, isTopEdge ? 2.2 : height - 2.2, `裁判漏判界外球违例?!`, '#a78bfa', 1.35);
      addCommentary(
        state,
        `争议一幕！${thrower.profile.name}掷界外球疑似${reason}，但主裁【${ref.name}】没有吹哨！`,
        'highlight'
      );
    }
  }

  // ========= LEGAL TWO-HANDED OVERHEAD THROW PHYSICS =========
  teamStats.passesAttempted++;
  const isLongThrow = kind === 'lob' || kind === 'shoot' || power > 0.65;
  const throwStr = d.strength * 0.65 + d.passPower * 0.35;
  // Realistic hand-throw speed cap: weak ~8.5 m/s (~8m), strong Rory Delap-style ~19.5 m/s (~23m)
  const maxThrowSpeed = 8.2 + (throwStr / 30) * 11.3;

  let spread = 0;
  if (throwSkill < 6) {
    spread = randRange(-0.28, 0.28);
  } else if (throwSkill <= 15) {
    spread = randRange(-0.08, 0.08) * ((16 - throwSkill) / 10);
  } else {
    spread = randRange(-0.025, 0.025);
  }
  const finalAngle = targetAngle + spread;

  let desiredSpeed: number;
  if (isManualFreeAim) {
    desiredSpeed = clamp(manualDist! * 0.88 + 4.4, 7.2, 18.5) * (0.85 + power * 0.3);
  } else if (explicitTarget) {
    const dist = Math.hypot(explicitTarget.x - thrower.x, explicitTarget.y - thrower.y);
    desiredSpeed = clamp(dist * 0.9 + 4.6, 7.6, 18.5);
  } else {
    desiredSpeed = 8.2 + power * 9.8;
  }
  const speed = Math.min(desiredSpeed, maxThrowSpeed);
  const vz = isLongThrow
    ? 4.2 + power * 2.8 + (throwStr / 30) * 1.1
    : 2.0 + power * 1.8;

  // Release from overhead hands (z ~ 1.72m) just inside touchline
  state.nextKickOffsideExempt = false;
  state.setPieceLock = null;
  setBallOwner(state, null);

  thrower.facing = finalAngle;
  thrower.y = isTopEdge ? 0.85 : height - 0.85;
  ball.x = thrower.x + Math.cos(finalAngle) * 0.65;
  ball.y = clamp(thrower.y + Math.sin(finalAngle) * 0.65, 0.4, height - 0.4);
  ball.z = 1.72;
  ball.vx = Math.cos(finalAngle) * speed;
  ball.vy = Math.sin(finalAngle) * speed;
  ball.vz = vz;
  ball.spin = 0;
  ball.isHighPass = isLongThrow && vz > 4.6;
  ball.lastTouchTeam = thrower.team;
  ball.lastTouchPlayerId = thrower.id;
  ball.prevPasserId = thrower.id;
  ball.intendedReceiverId = !isManualFreeAim && explicitTarget ? explicitTarget.id : null;
  ball.kickCooldown = 0.34;
  ball.shotByTeam = null;
  ball.shotOriginDist = 0;
  ball.shotWasOneOnOne = false;
  ball.offsideTeam = null;
  ball.offsideLineX = null;
  ball.offsidePlayerIds = [];

  if (d.strength >= 22 && isLongThrow && power > 0.68) {
    addCallout(state, thrower.x, isTopEdge ? 2.0 : height - 2.0, '大力手榴弹!', '#38bdf8', 1.15);
  }
  sfx.playThrow(clamp(power + 0.2, 0.25, 1));
}

/**
 * Executes a pass, through ball, high lob/cross, or shot — deeply governed by 1-30 stats!
 * When `manualDist` is provided (human Left-Click or Space+Left-Click), ZERO auto-lock pass assist is used:
 * the ball strictly flies where the mouse points (and poor passers shank it off-target or out of bounds!).
 */
function performKick(
  state: MatchState,
  kicker: PlayerEntity,
  kind: 'pass' | 'through' | 'lob' | 'shoot',
  power: number,
  aimX: number,
  aimY: number,
  explicitTarget?: PlayerEntity | null,
  manualDist?: number
) {
  // Throw-in MUST be taken by hands (overhead throw), never kicked!
  if (
    state.setPieceLock &&
    state.setPieceLock.type === 'throw_in' &&
    state.setPieceLock.takerId === kicker.id
  ) {
    performThrowIn(state, kicker, kind, power, aimX, aimY, explicitTarget, manualDist);
    return;
  }

  const d = kicker.profile.detailed;
  const isGk = kicker.role === 'GK';
  const passAcc = isGk ? d.gkKickAccuracy : d.passAccuracy;
  const passPow = isGk ? d.gkKickPower : d.passPower;
  const shoAcc = d.shotAccuracy;
  const shoPow = d.shotPower;
  const ovr = kicker.profile.ovr;
  const ball = state.ball;
  const teamStats = state.stats[kicker.team];
  const isManualFreeAim = manualDist !== undefined;

  let targetAngle = Math.atan2(aimY, aimX);
  if (Math.hypot(aimX, aimY) < 0.05) {
    targetAngle = kicker.facing;
  }

  // Assisted targeting ONLY for AI (explicitTarget) or touch-pad cone;
  // Human Left-Click / Space+Left-Click / Pitch Tap is pure manual "指哪打哪"!
  let passTarget: PlayerEntity | null = isManualFreeAim ? null : (explicitTarget ?? null);
  let shotDistToGoal = 15;
  let shotWasOneOnOne = false;
  let failedHighBall = false;

  // HARD CAMPUS RULE: passAccuracy < 8 (or GK kickAccuracy < 8) CANNOT lift a proper High Ball!
  if (kind === 'lob' && passAcc < 8) {
    failedHighBall = true;
  }

  if (kind === 'pass' || kind === 'through' || kind === 'lob') {
    teamStats.passesAttempted++;
    if (kind === 'lob') teamStats.highBallsAttempted++;

    if (!isManualFreeAim && passTarget) {
      const dist = Math.hypot(passTarget.x - kicker.x, passTarget.y - kicker.y);
      const estSpd = kind === 'lob' ? 18 : kind === 'through' ? 23 : 20;
      const travelT = clamp(dist / estSpd, 0.1, 1.0);
      const lead =
        kind === 'through'
          ? travelT * 0.85
          : kind === 'lob'
          ? travelT * 0.55
          : Math.min(0.24, travelT * 0.35);
      const tx =
        passTarget.x +
        passTarget.vx * lead +
        (kind === 'through' ? getAttackDir(state, kicker.team) * 3.8 : 0);
      const ty = passTarget.y + passTarget.vy * lead;
      const desired = Math.atan2(ty - kicker.y, tx - kicker.x);
      targetAngle = desired;
    }
  } else if (kind === 'shoot') {
    teamStats.shots++;
    kicker.shots++;
    const dir = getAttackDir(state, kicker.team);
    const goalX = dir === 1 ? state.pitch.width : 0;
    const goalY = state.pitch.height / 2;
    shotDistToGoal = Math.hypot(goalX - kicker.x, goalY - kicker.y);
    const longExcess = Math.max(0, shotDistToGoal - 17);
    const halfGoal = state.pitch.goalWidth * 0.5;

    // Detect clean 1v1 / unobstructed close-range breakaway shot (no outfield defender goal-side blocking!)
    const oneOnOneRange = state.config.mode === '11v11' ? 16.5 : 12.8;
    if (shotDistToGoal <= oneOnOneRange && Math.abs(kicker.y - goalY) < state.pitch.penaltyWidth * 0.52) {
      let goalSideBlockers = 0;
      for (const opp of state.players) {
        if (opp.team === kicker.team || opp.sentOff || opp.role === 'GK') continue;
        const oppDistGoal = Math.abs(opp.x - goalX);
        const kickerDistGoal = Math.abs(kicker.x - goalX);
        const dOpp = Math.hypot(opp.x - kicker.x, opp.y - kicker.y);
        if (dOpp < 2.2 || (oppDistGoal < kickerDistGoal - 0.3 && Math.abs(opp.y - kicker.y) < 3.6)) {
          goalSideBlockers++;
        }
      }
      shotWasOneOnOne = goalSideBlockers === 0;
    }

    // Respect precise corner aiming! Only gently guide shots that would narrowly miss the posts,
    // NEVER pull an already-on-target corner aim back toward the center into the GK's gloves!
    const cosToGoal = Math.cos(targetAngle) * dir;
    if (cosToGoal > 0.15) {
      const rayGoalY = kicker.y + Math.tan(targetAngle) * (goalX - kicker.x);
      const offCenter = rayGoalY - goalY;
      const absOff = Math.abs(offCenter);
      if (absOff <= halfGoal * 0.92) {
        // Player/AI already aimed cleanly inside the goalposts (including tight corners) — keep exact angle!
      } else if (absOff <= halfGoal * 2.2) {
        const clampedCornerY = goalY + Math.sign(offCenter) * (halfGoal * 0.84);
        const cornerAng = Math.atan2(clampedCornerY - kicker.y, goalX - kicker.x);
        const baseAssist = 0.34 + (shoAcc / 30) * 0.34;
        const distFade = clamp(1 - longExcess / 18, 0.05, 1.0);
        targetAngle = normAngle(targetAngle + normAngle(cornerAng - targetAngle) * baseAssist * distFade);
      }
    } else {
      const fallbackCornerY = goalY + clamp(aimY, -1, 1) * (halfGoal * 0.78);
      const goalAng = Math.atan2(fallbackCornerY - kicker.y, goalX - kicker.x);
      const diff = Math.abs(normAngle(goalAng - targetAngle));
      if (diff < 0.85) {
        const baseAssist = 0.3 + (shoAcc / 30) * 0.3;
        const distFade = clamp(1 - longExcess / 18, 0.05, 1.0);
        targetAngle = normAngle(targetAngle + normAngle(goalAng - targetAngle) * baseAssist * distFade);
      }
    }
  }

  // ========= CORE 1-30 ACCURACY, WEAK FOOT, COMPOSURE & SHANK SYSTEM =========
  const relevantStat = kind === 'shoot' ? shoAcc : passAcc;
  const pressedNow = isUnderHeavyPressure(state, kicker, 2.8);
  const weakFootUsed = isUsingWeakFoot(kicker, targetAngle);
  let spreadRad: number;
  let speedVariance = 1.0;
  let shanked = false;

  if (relevantStat < 5 || ovr < 5) {
    const sig = kicker.profile.signatureBlunder ?? 'random';
    if (
      Math.random() < 0.42 &&
      ['air_kick', 'sky_clearance', 'left_foot_curse', 'own_goal_panic', 'step_on_ball', 'random'].includes(sig)
    ) {
      triggerSignatureBlunder(state, kicker, 'kick');
      return;
    }
    spreadRad = randRange(0.36, 0.82) * (Math.random() < 0.5 ? 1 : -1); // 21° ~ 47° off!
    speedVariance = randRange(0.62, 1.48);
    shanked = true;
    kicker.blunders++;
    teamStats.blunders++;
    const msg = kind === 'shoot' ? '一脚踢呲!' : '传偏了!';
    addCallout(state, kicker.x, kicker.y - 1.2, msg, '#f87171', 1.25);
    sfx.playBlunder();
    if (Math.random() < 0.38) {
      addCommentary(
        state,
        `${kicker.profile.name}(能力${ovr})一脚${kind === 'shoot' ? '射门直接踢呲' : '出球严重打偏，差点直接出界'}！`,
        'blunder'
      );
    }
  } else if (relevantStat <= 15) {
    const t = (15 - relevantStat) / 10; // 0..1
    const baseMax =
      kind === 'pass'
        ? 0.024 + t * 0.058
        : kind === 'through'
        ? 0.038 + t * 0.065
        : 0.065 + t * 0.095;
    const maxSpread = baseMax + (kind === 'lob' && (hasTrait(kicker, 'NO_AERIAL') || d.curve <= 8) ? 0.12 : 0);
    spreadRad = randRange(-maxSpread, maxSpread);
    speedVariance = randRange(0.93, 1.07);
  } else if (relevantStat <= 25) {
    const t = (25 - relevantStat) / 10;
    const maxSpread = kind === 'pass' ? 0.01 + t * 0.02 : 0.022 + t * 0.038;
    spreadRad = randRange(-maxSpread, maxSpread);
    speedVariance = randRange(0.97, 1.03);
  } else {
    spreadRad = randRange(-0.012, 0.012);
    speedVariance = randRange(0.99, 1.01);
  }

  // Weak-foot penalty when angle forces non-preferred foot!
  if (weakFootUsed && d.weakFoot < 20) {
    const wfPenalty = ((20 - d.weakFoot) / 20) * (kind === 'shoot' ? 0.24 : 0.18);
    spreadRad += randRange(-wfPenalty, wfPenalty);
    speedVariance *= 1 - ((20 - d.weakFoot) / 20) * 0.16;
    if (d.weakFoot <= 7 && !shanked && Math.random() < 0.45) {
      shanked = true;
      spreadRad += (Math.random() < 0.5 ? 1 : -1) * randRange(0.18, 0.36);
      addCallout(state, kicker.x, kicker.y - 1.25, '逆足踢呲!', '#fb923c', 1.15);
      sfx.playBlunder();
    }
  }

  // Composure penalty under close defensive pressure or 1v1 box panic!
  if (pressedNow && d.composure < 16) {
    const panic = ((16 - d.composure) / 16) * (kind === 'shoot' ? 0.2 : 0.12);
    spreadRad += randRange(-panic, panic);
    if (kind === 'shoot' && d.composure <= 8 && !shanked && Math.random() < 0.35) {
      addCallout(state, kicker.x, kicker.y - 1.25, '太紧张打偏了!', '#fb923c', 1.15);
    }
  }

  // Low stamina penalty (<20 stamina degrades kick precision slightly)
  if (kicker.stamina < 20) {
    const fatigueSpread = ((20 - kicker.stamina) / 20) * 0.08 * (1.2 - d.stamina / 35);
    spreadRad += randRange(-fatigueSpread, fatigueSpread);
  }

  // Extra long-range shot dispersion (>17m from goal)
  let longShotLift = 0;
  if (kind === 'shoot') {
    const longExcess = Math.max(0, shotDistToGoal - 16.5);
    if (longExcess > 0) {
      const skillMitigation = clamp(shoAcc / 30, 0.15, 1.0);
      const extraSpread = longExcess * (0.0085 + (1 - skillMitigation) * 0.0125);
      spreadRad += randRange(-extraSpread, extraSpread);
      longShotLift =
        longExcess * (0.065 + Math.max(0, power - 0.5) * 0.19) * (1.25 - skillMitigation * 0.4);
    }
  }

  const finalAngle = targetAngle + spreadRad;
  // HARD RANGE CAP governed by passPower / gkKickPower! (1 -> ~10.4m/s, 15 -> ~19.9m/s, 30 -> 30.0m/s)
  const maxPassSpeed = 9.8 + (passPow / 30) * 20.2;
  let speed: number;
  let vz = 0;
  let spin = 0;

  if (kind === 'pass') {
    let base: number;
    if (isManualFreeAim) {
      const cursorBased = clamp(manualDist! * 1.12 + 5.8, 12.0, 26.5);
      base = cursorBased * (0.86 + power * 0.34);
    } else if (passTarget) {
      const dist = Math.hypot(passTarget.x - kicker.x, passTarget.y - kicker.y);
      base = clamp(dist * 1.15 + 7.5, 14.5, 27.0);
    } else {
      base = 14.5 + power * 12.5;
    }
    const desired = base * (0.85 + (passPow / 30) * 0.25) * speedVariance;
    if (desired > maxPassSpeed * 1.22 && passPow <= 9) {
      addCallout(state, kicker.x, kicker.y - 1.25, '传球没劲·踢不远!', '#fbbf24', 1.05);
    }
    speed = Math.min(desired, maxPassSpeed);
    vz = shanked ? randRange(1.4, 3.6) : 0.06;
  } else if (kind === 'through') {
    let base = 17.5 + power * 11.5;
    if (passTarget) {
      const dist = Math.hypot(passTarget.x - kicker.x, passTarget.y - kicker.y);
      base = clamp(dist * 1.18 + 9.2, 16.5, 28.5);
    }
    const desired = base * (0.85 + (passPow / 30) * 0.26) * speedVariance;
    speed = Math.min(desired, maxPassSpeed * 1.05);
    vz = shanked ? randRange(1.4, 3.2) : 0.2;
  } else if (kind === 'lob') {
    if (failedHighBall) {
      // passAccuracy < 8: CANNOT kick a proper High Ball!
      const isSkyBall = Math.random() < 0.22;
      if (isSkyBall) {
        // Straight up sky-ball that barely goes forward!
        speed = Math.min(randRange(4.5, 7.8), maxPassSpeed * 0.7);
        vz = randRange(9.8, 13.5);
        ball.isHighPass = true;
        addCallout(state, kicker.x, kicker.y - 1.25, '兜偏·一脚踢飞机!', '#fb923c', 1.25);
      } else {
        // Fails to get under the ball -> weak low daisy-cutter ground roller!
        const raw = (10.5 + power * 7.5) * speedVariance;
        speed = Math.min(raw, maxPassSpeed * 0.9);
        vz = randRange(0.2, 1.05);
        ball.isHighPass = false;
        addCallout(state, kicker.x, kicker.y - 1.25, '传球<8·兜不起高球!', '#fb923c', 1.25);
      }
      sfx.playBlunder();
    } else {
      let base: number;
      if (isManualFreeAim) {
        const desiredHoriz = clamp(manualDist! * 0.72 + 5.5, 11.5, 26.5);
        base = desiredHoriz * (0.86 + power * 0.32);
      } else if (passTarget) {
        const dist = Math.hypot(passTarget.x - kicker.x, passTarget.y - kicker.y);
        base = clamp(dist * 0.74 + 6.8, 13.0, 26.5);
      } else {
        base = 13.5 + power * 12.0;
      }
      const desired = base * (0.82 + (passPow / 30) * 0.28) * speedVariance;
      if (desired > maxPassSpeed * 1.18 && passPow <= 10) {
        addCallout(state, kicker.x, kicker.y - 1.25, '力道不够·踢不远!', '#fbbf24', 1.05);
      }
      speed = Math.min(desired, maxPassSpeed);
      const curveLift = 0.8 + (d.curve / 30) * 0.35;
      const manualArc = isManualFreeAim
        ? clamp(6.2 + (manualDist! / 38) * 3.0 + power * 2.8, 6.4, 12.4)
        : 6.8 + power * 4.4;
      vz = manualArc * curveLift * clamp(passPow / 16, 0.58, 1.12) * speedVariance;
      if (d.curve >= 14) {
        const curveSign = kicker.y < state.pitch.height / 2 ? 1 : -1;
        spin = curveSign * (0.35 + ((d.curve - 12) / 18) * 1.15);
      }
      ball.isHighPass = true;
      for (const p of state.players) {
        const pd = p.profile.detailed;
        const poorAir = p.role === 'GK' ? pd.gkAerial <= 7 : pd.firstTouchAir <= 7 || pd.heading <= 7;
        if (hasTrait(p, 'NO_AERIAL') || poorAir) {
          const errMag = randRange(1.4, 2.8);
          const errAng = Math.random() * Math.PI * 2;
          p.aerialErrorX = Math.cos(errAng) * errMag;
          p.aerialErrorY = Math.sin(errAng) * errMag;
        } else {
          p.aerialErrorX = 0;
          p.aerialErrorY = 0;
        }
      }
    }
  } else {
    // Shoot: shotPower governs ball velocity (low shotPower = pillow-soft shot!)
    const shoSpeed = 13.6 + power * 9.6 + (shoPow / 30) * 11.4;
    speed = shoSpeed * speedVariance;
    vz =
      1.1 +
      power * 4.1 +
      longShotLift +
      (shanked ? randRange(2.4, 5.5) : 0) +
      (pressedNow && d.composure <= 7 ? randRange(1.0, 2.8) : 0);
    if (d.curve >= 14) {
      spin = (aimY >= 0 ? -1 : 1) * (0.42 + ((d.curve - 12) / 18) * 1.35);
    }
    ball.shotByTeam = kicker.team;
    ball.shotOriginDist = shotDistToGoal;
    ball.shotWasOneOnOne = shotWasOneOnOne;
  }

  // ========= RECORD OFFSIDE SNAPSHOT AT MOMENT OF KICK =========
  let offsideIds: string[] = [];
  let offsideLineX: number | null = null;
  const offsideExempt = state.nextKickOffsideExempt;
  state.nextKickOffsideExempt = false;

  if (!offsideExempt) {
    offsideLineX = getEffectiveOffsideLineX(state, kicker.team, ball.x);
    const dir = getAttackDir(state, kicker.team);
    for (const mate of state.players) {
      if (mate.team !== kicker.team || mate.id === kicker.id || mate.role === 'GK') continue;
      const pastLine = dir === 1 ? mate.x > offsideLineX + 0.35 : mate.x < offsideLineX - 0.35;
      if (pastLine) {
        offsideIds.push(mate.id);
      }
    }
  }

  // Release set-piece lock once kicked (Law 13: no double-touch until another player touches ball!)
  const wasSetPiece = state.setPieceLock !== null && state.setPieceLock.takerId === kicker.id;
  if (wasSetPiece) {
    state.setPieceLock = null;
  }

  setBallOwner(state, null);
  ball.x = kicker.x + Math.cos(finalAngle) * 0.65;
  ball.y = kicker.y + Math.sin(finalAngle) * 0.65;
  ball.vx = Math.cos(finalAngle) * speed;
  ball.vy = Math.sin(finalAngle) * speed;
  ball.vz = vz;
  ball.spin = spin;
  ball.lastTouchTeam = kicker.team;
  ball.lastTouchPlayerId = kicker.id;
  ball.prevPasserId = kicker.id;
  ball.intendedReceiverId = passTarget ? passTarget.id : null;
  ball.kickCooldown = wasSetPiece ? 0.34 : 0.16;
  ball.offsideTeam = offsideIds.length > 0 ? kicker.team : null;
  ball.offsideLineX = offsideIds.length > 0 ? offsideLineX : null;
  ball.offsidePlayerIds = offsideIds;
  kicker.facing = finalAngle;

  sfx.playKick(clamp(power + 0.25, 0.2, 1), kind === 'lob' || kind === 'shoot');
}

/**
 * Finds the best teammate to lock onto when the human aims with the mouse!
 * Prioritizes teammates right near the cursor, then along the cursor aim ray.
 */
export function findMousePassTarget(
  state: MatchState,
  kicker: PlayerEntity,
  mouseWorldX: number,
  mouseWorldY: number,
  kind: 'pass' | 'through' | 'lob' = 'pass'
): PlayerEntity | null {
  const aimDx = mouseWorldX - kicker.x;
  const aimDy = mouseWorldY - kicker.y;
  const aimDist = Math.hypot(aimDx, aimDy);
  if (aimDist < 0.8) return null;
  const aimAng = Math.atan2(aimDy, aimDx);
  const maxRange = kind === 'lob' ? 60 : kind === 'through' ? 48 : 44;

  // 1. Direct cursor pick: if mouse hovers right over/near a teammate (within 7.5m), lock directly!
  let directPick: PlayerEntity | null = null;
  let directDist = 7.5;
  for (const mate of state.players) {
    if (mate.team !== kicker.team || mate.id === kicker.id) continue;
    const dKicker = Math.hypot(mate.x - kicker.x, mate.y - kicker.y);
    if (dKicker < 2.2 || dKicker > maxRange) continue;
    const dCursor = Math.hypot(mate.x - mouseWorldX, mate.y - mouseWorldY);
    if (dCursor < directDist) {
      directDist = dCursor;
      directPick = mate;
    }
  }
  if (directPick) return directPick;

  // 2. Otherwise pick the closest-aligned teammate along the mouse aim ray (within ±36°)
  let best: PlayerEntity | null = null;
  let bestScore = -Infinity;
  for (const mate of state.players) {
    if (mate.team !== kicker.team || mate.id === kicker.id) continue;
    const dx = mate.x - kicker.x;
    const dy = mate.y - kicker.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 2.5 || dist > maxRange) continue;
    const ang = Math.atan2(dy, dx);
    const diff = Math.abs(normAngle(ang - aimAng));
    if (diff > 0.65) continue;
    const distMatch = Math.abs(dist - Math.min(aimDist, maxRange)) * 0.04;
    const offsidePenalty =
      !state.nextKickOffsideExempt && isPlayerInOffsidePosition(state, mate, state.ball.x)
        ? 0.9
        : 0;
    const score = 1.6 - diff * 2.1 - distMatch - offsidePenalty;
    if (score > bestScore) {
      bestScore = score;
      best = mate;
    }
  }
  return best;
}

function attemptStandingTackle(state: MatchState, defender: PlayerEntity) {
  if (defender.tackleCooldown > 0 || defender.stunTimer > 0) return;
  defender.tackleCooldown = 0.65;

  const owner = getPlayerById(state, state.ball.ownerId);
  if (!owner || owner.team === defender.team) {
    // Tackle loose ball if close
    const dBall = Math.hypot(state.ball.x - defender.x, state.ball.y - defender.y);
    if (dBall < 2.2 && state.ball.z < 1.1) {
      setBallOwner(state, defender);
      sfx.playTackle();
    }
    return;
  }

  // Football law: Goalkeeper holding the ball with hands inside their penalty area cannot be tackled!
  if (isGkHoldingBall(state, owner)) {
    addCallout(state, owner.x, owner.y - 1.25, '门将抱球保护', '#7dd3fc', 0.95);
    return;
  }

  const dist = Math.hypot(owner.x - defender.x, owner.y - defender.y);
  const tack = defender.profile.detailed.tackling;
  const def = defender.profile.detailed.defending;
  const ownerDri = owner.profile.detailed.dribbling;
  const reach = 1.62 + (tack / 30) * 0.78;

  if (dist > reach) {
    // Lunged too early
    defender.stunTimer = hasTrait(defender, 'NO_DEFENSE') || def <= 7 ? 0.62 : 0.3;
    if (hasTrait(defender, 'NO_DEFENSE') || def <= 7) {
      addCallout(state, defender.x, defender.y - 1.1, '抢空了!', '#fb923c', 1.0);
    }
    return;
  }

  let winProb = 0.5 + (tack * 0.65 + def * 0.35 - ownerDri) * 0.025;
  if (hasTrait(defender, 'NO_DEFENSE') || tack <= 7) {
    winProb -= 0.28;
  }
  if (hasTrait(owner, 'CARRY_STAR')) {
    winProb -= 0.14;
  }
  if (owner.profile.ovr < 5 || ownerDri < 5) {
    winProb += 0.35;
  }
  winProb = clamp(winProb, 0.12, 0.92);

  if (Math.random() < winProb) {
    sfx.playTackle();
    setBallOwner(state, defender);
    owner.stunTimer = 0.42;
    defender.tacklesWon++;
    state.stats[defender.team].tacklesWon++;
    addCallout(state, defender.x, defender.y - 1.1, '漂亮断球!', '#4ade80', 0.95);
  } else {
    // Whiffed tackle!
    defender.stunTimer = hasTrait(defender, 'NO_DEFENSE') ? 0.78 : 0.44;
    state.stats[defender.team].defensiveErrors++;
    const label = hasTrait(defender, 'NO_DEFENSE') ? '不会防守·一步过!' : '被过掉了!';
    addCallout(state, defender.x, defender.y - 1.1, label, '#f87171', 1.1);
    if (hasTrait(defender, 'NO_DEFENSE') && Math.random() < 0.35) {
      addCommentary(
        state,
        `${defender.profile.name}(防守${def})上抢扑空，被${owner.profile.name}轻松一步过掉！`,
        'blunder'
      );
    }
  }
}

function attemptSlideOrSkill(state: MatchState, p: PlayerEntity, input: InputSnapshot) {
  if (p.stunTimer > 0) return;

  if (p.hasBall) {
    // Skill burst / body feint
    if (p.tackleCooldown > 0 || p.stamina < 12) return;
    p.tackleCooldown = 1.1;
    p.stamina = Math.max(0, p.stamina - 10);
    const dri = p.profile.detailed.dribbling;
    const agi = p.profile.detailed.agility;
    if (dri < 5) {
      // Rookies trip trying to do a skill move!
      setBallOwner(state, null);
      state.ball.vx = Math.cos(p.facing) * 8;
      state.ball.vy = Math.sin(p.facing) * 8;
      p.stunTimer = 0.65;
      p.blunders++;
      state.stats[p.team].blunders++;
      addCallout(state, p.x, p.y - 1.2, '花活踩球摔倒!', '#f87171', 1.3);
      sfx.playBlunder();
      return;
    }
    const dirAng =
      Math.hypot(input.moveX, input.moveY) > 0.1
        ? Math.atan2(input.moveY, input.moveX)
        : input.mouseActive
        ? Math.atan2(input.mouseWorldY - p.y, input.mouseWorldX - p.x)
        : p.facing;
    const boost = 4.9 + ((agi * 0.58 + dri * 0.42) / 30) * 5.6;
    p.vx = Math.cos(dirAng) * boost;
    p.vy = Math.sin(dirAng) * boost;
    p.facing = dirAng;
    addCallout(
      state,
      p.x,
      p.y - 1.1,
      dri >= 25 || agi >= 25 ? '大腿变向过人!' : '变向加速!',
      dri >= 25 || agi >= 25 ? '#fbbf24' : '#38bdf8',
      0.9
    );
    // Ankle-break nearby low-defending / low-agility opponents!
    const skillScore = dri * 0.55 + agi * 0.45;
    for (const opp of state.players) {
      if (opp.team === p.team || opp.role === 'GK') continue;
      const d = Math.hypot(opp.x - p.x, opp.y - p.y);
      const oppRes = opp.profile.detailed.defending * 0.6 + opp.profile.detailed.agility * 0.4;
      if (d < 3.2 && (hasTrait(opp, 'NO_DEFENSE') || oppRes < skillScore - 6.5)) {
        opp.stunTimer = Math.max(opp.stunTimer, 0.65);
        state.stats[opp.team].defensiveErrors++;
        addCallout(state, opp.x, opp.y - 1.1, '被晃倒!', '#fb7185', 1.1);
      }
    }
  } else {
    // Slide tackle
    if (p.tackleCooldown > 0 || p.isSliding) return;
    p.tackleCooldown = 1.25;
    p.isSliding = true;
    p.slideTimer = 0.34;
    const ang =
      input.mouseActive
        ? Math.atan2(input.mouseWorldY - p.y, input.mouseWorldX - p.x)
        : Math.hypot(input.moveX, input.moveY) > 0.1
        ? Math.atan2(input.moveY, input.moveX)
        : Math.atan2(state.ball.y - p.y, state.ball.x - p.x);
    p.facing = ang;
    const spd = 9.2 + (p.profile.stats.pac / 30) * 3.0;
    p.slideVx = Math.cos(ang) * spd;
    p.slideVy = Math.sin(ang) * spd;
    sfx.playTackle();
  }
}

function handleHumanInput(
  state: MatchState,
  ctrl: Ctrl,
  input: InputSnapshot,
  teamRush: boolean,
  dt: number
) {
  const userSide = ctrl.team;
  // Co-op: never steal a player already driven by a teammate human
  const otherHumans = humanIdsOf(state, userSide, ctrl);

  const isLockedPickup = isPickupLockedCtrl(state, ctrl);
  let controlled = isLockedPickup
    ? getPlayerById(state, state.config.pickup!.lockedPlayerId)
    : getPlayerById(state, ctrl.controlledPlayerId);
  if (isLockedPickup) {
    ctrl.controlledPlayerId = state.config.pickup!.lockedPlayerId;
    if (!controlled || controlled.sentOff) return;
  } else if (!controlled || controlled.team !== userSide || controlled.sentOff || otherHumans.has(controlled.id)) {
    controlled = findClosestPlayer(state, userSide, state.ball.x, state.ball.y, true, otherHumans);
    ctrl.controlledPlayerId = controlled ? controlled.id : null;
  }
  if (!controlled) return;

  const teamHasBall =
    state.ball.ownerId !== null &&
    getPlayerById(state, state.ball.ownerId)?.team === userSide;

  // Hold F: Call Goalkeeper Rush (门将出击) when not owning the ball!
  const prevRush = state.gkRushTeam === userSide;
  if (teamRush && !teamHasBall) {
    state.gkRushTeam = userSide;
    if (!prevRush) {
      const myGk = state.players.find((p) => p.team === userSide && p.role === 'GK');
      if (myGk) {
        addCallout(state, myGk.x, myGk.y - 1.3, '门将出击', '#38bdf8', 1.0);
      }
    }
  } else if (state.gkRushTeam === userSide) {
    state.gkRushTeam = null;
  }

  // Defending / Off-ball Left Click:
  // - Pickup locked single-player mode: CANNOT switch player! Calls for pass ("要球!") when a teammate has the ball!
  // - Standard mode: switches player cleanly near cursor or closest to ball.
  if (!controlled.hasBall && input.passJustPressed) {
    if (isLockedPickup) {
      if (teamHasBall) {
        state.callPassTimer = 2.2;
        state.callPassKind = input.highBallMod ? 'lob' : 'pass';
        state.callPassPlayerId = controlled.id;
        addCallout(
          state,
          controlled.x,
          controlled.y - 1.35,
          input.highBallMod ? '要高球!' : '要球!',
          '#4ade80',
          1.05
        );
      }
    } else {
      let next: PlayerEntity | null = null;
      if (input.mouseActive) {
        const nearCursor = findClosestPlayer(
          state,
          userSide,
          input.mouseWorldX,
          input.mouseWorldY,
          true,
          new Set([...otherHumans, controlled.id])
        );
        if (
          nearCursor &&
          Math.hypot(nearCursor.x - input.mouseWorldX, nearCursor.y - input.mouseWorldY) < 16
        ) {
          next = nearCursor;
        }
      }
      if (!next) {
        next = findClosestPlayer(
          state,
          userSide,
          state.ball.x,
          state.ball.y,
          true,
          new Set([...otherHumans, controlled.id])
        );
      }
      if (next) {
        ctrl.controlledPlayerId = next.id;
        controlled = next;
      }
    }
  }

  // Defending: Right Click (or Touch Press) standing tackle
  if (!controlled.hasBall && input.shootJustPressed) {
    if (input.mouseActive) {
      controlled.facing = Math.atan2(
        input.mouseWorldY - controlled.y,
        input.mouseWorldX - controlled.x
      );
    } else if (input.touchAssist) {
      controlled.facing = Math.atan2(state.ball.y - controlled.y, state.ball.x - controlled.x);
    }
    attemptStandingTackle(state, controlled);
  }

  // Defending: C key deliberate tactical foul!
  if (!controlled.hasBall && input.foulPressed) {
    attemptTacticalFoul(state, controlled, false);
  }

  // Skill burst or slide tackle on Q / Middle Click
  if (input.skillPressed) {
    attemptSlideOrSkill(state, controlled, input);
  }

  // Compute 360° aim vector from Mouse (primary) or WASD (fallback)
  const getAimVector = (): { ax: number; ay: number; mouseDist: number } => {
    if (input.mouseActive) {
      const dx = input.mouseWorldX - controlled!.x;
      const dy = input.mouseWorldY - controlled!.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.3) {
        return { ax: dx / d, ay: dy / d, mouseDist: d };
      }
    }
    return { ax: input.moveX, ay: input.moveY, mouseDist: 16 };
  };

  // Charging Left-Click (Manual Ground Pass OR Space+Left-Click High Ball) / Right-Click Shoot when owning ball
  if (controlled.hasBall) {
    if (input.shootHeld) {
      ctrl.chargeAction = 'shoot';
      ctrl.chargePower = clamp(ctrl.chargePower + dt * 1.45, 0.14, 1);
    } else if (input.passHeld) {
      ctrl.chargeAction = input.highBallMod ? 'lob' : 'pass';
      ctrl.chargePower = clamp(ctrl.chargePower + dt * 1.45, 0.16, 1);
    }

    const releasedAction =
      input.shootReleased && ctrl.chargeAction === 'shoot'
        ? 'shoot'
        : input.passReleased && (ctrl.chargeAction === 'pass' || ctrl.chargeAction === 'lob')
        ? input.highBallMod
          ? 'lob'
          : 'pass'
        : ctrl.chargeAction && !input.shootHeld && !input.passHeld
        ? ctrl.chargeAction
        : null;

    if (releasedAction) {
      if (input.touchAssist) {
        // Touch virtual pad mode:
        // - Pass / Lob: directional cone assists to teammate in stick cone; open space if none
        // - Shoot: aims with stick (or toward opponent goal when stick neutral)
        let ax = input.moveX;
        let ay = input.moveY;
        const stickActive = Math.hypot(ax, ay) > 0.12;
        if (releasedAction === 'shoot') {
          if (!stickActive) {
            const dir = getAttackDir(state, controlled.team);
            const goalX = dir === 1 ? state.pitch.width : 0;
            const goalY = state.pitch.height / 2;
            const gdx = goalX - controlled.x;
            const gdy = goalY - controlled.y;
            const gd = Math.hypot(gdx, gdy) || 1;
            ax = gdx / gd;
            ay = gdy / gd;
          }
          performKick(state, controlled, 'shoot', ctrl.chargePower, ax, ay, null, undefined);
        } else {
          if (!stickActive) {
            ax = Math.cos(controlled.facing);
            ay = Math.sin(controlled.facing);
          }
          const mate = findAssistedPassTarget(
            state,
            controlled,
            ax,
            ay,
            releasedAction === 'lob'
          );
          if (mate) {
            performKick(
              state,
              controlled,
              releasedAction,
              ctrl.chargePower,
              mate.x - controlled.x,
              mate.y - controlled.y,
              mate,
              undefined
            );
          } else {
            performKick(state, controlled, releasedAction, ctrl.chargePower, ax, ay, null, undefined);
          }
        }
      } else {
        // PC mouse OR touch direct pitch-tap: pure manual "指哪打哪"
        const { ax, ay, mouseDist } = getAimVector();
        performKick(
          state,
          controlled,
          releasedAction,
          ctrl.chargePower,
          ax,
          ay,
          null,
          releasedAction === 'shoot' ? undefined : mouseDist
        );
      }
      ctrl.chargeAction = null;
      ctrl.chargePower = 0;
    }
  } else {
    ctrl.chargeAction = null;
    ctrl.chargePower = 0;
    // Smoothly auto-switch to intended pass receiver or closest outfielder chasing loose ball
    // (Disabled in Pickup locked single-player mode!)
    if (!isLockedPickup && !teamHasBall && state.ball.ownerId === null) {
      const intended =
        state.ball.lastTouchTeam === userSide
          ? getPlayerById(state, state.ball.intendedReceiverId)
          : null;
      if (
        intended &&
        intended.team === userSide &&
        intended.role !== 'GK' &&
        intended.id !== controlled.id &&
        !otherHumans.has(intended.id)
      ) {
        const dInt = Math.hypot(intended.x - state.ball.x, intended.y - state.ball.y);
        if (dInt < 9.5) {
          ctrl.controlledPlayerId = intended.id;
          controlled = intended;
        }
      } else {
        const nearest = findClosestPlayer(state, userSide, state.ball.x, state.ball.y, true, otherHumans);
        if (nearest && nearest.id !== controlled.id) {
          const dCurr = Math.hypot(controlled.x - state.ball.x, controlled.y - state.ball.y);
          const dNear = Math.hypot(nearest.x - state.ball.x, nearest.y - state.ball.y);
          if (dNear + 2.8 < dCurr) {
            ctrl.controlledPlayerId = nearest.id;
            controlled = nearest;
          }
        }
      }
    }
  }

  // Movement for controlled player (LOCKED in place during Free Kick / Set Piece — cannot dribble directly!)
  const lockedOnSetPiece =
    state.setPieceLock !== null && state.setPieceLock.takerId === controlled.id;

  if (lockedOnSetPiece && state.setPieceLock) {
    controlled.vx = 0;
    controlled.vy = 0;
    controlled.isSprinting = false;
    const sp = state.setPieceLock;
    const { ax, ay } = getAimVector();
    if (sp.type === 'throw_in') {
      const isTopEdge = sp.spotY < state.pitch.height / 2;
      if (Math.hypot(ax, ay) > 0.05) {
        const clampedAy = isTopEdge ? Math.max(0.14, ay) : Math.min(-0.14, ay);
        controlled.facing = Math.atan2(clampedAy, ax);
      } else {
        controlled.facing = isTopEdge ? Math.PI / 2 : -Math.PI / 2;
      }
      controlled.x = sp.spotX;
      controlled.y = isTopEdge ? -0.35 : state.pitch.height + 0.35;
    } else {
      if (Math.hypot(ax, ay) > 0.05) {
        controlled.facing = Math.atan2(ay, ax);
      }
      controlled.x = sp.spotX - Math.cos(controlled.facing) * 0.85;
      controlled.y = sp.spotY - Math.sin(controlled.facing) * 0.85;
    }
  } else if (controlled.stunTimer <= 0 && !controlled.isSliding) {
    const moving = Math.hypot(input.moveX, input.moveY) > 0.05;
    const forced = Boolean(input.forceSprint);
    controlled.isSprinting = moving && ((input.sprint && controlled.stamina > 8) || forced);
    const maxSpd = getMaxSpeed(controlled, controlled.isSprinting, controlled.hasBall, forced);
    const accel = 8.5 + (controlled.profile.detailed.agility / 30) * 13.5;
    const targetVx = input.moveX * maxSpd;
    const targetVy = input.moveY * maxSpd;
    controlled.vx += (targetVx - controlled.vx) * clamp(accel * dt, 0, 1);
    controlled.vy += (targetVy - controlled.vy) * clamp(accel * dt, 0, 1);
    if (moving) {
      controlled.facing = Math.atan2(input.moveY, input.moveX);
    }
  }
}

function updateGoalkeeperAI(state: MatchState, gk: PlayerEntity, dt: number) {
  const { width, height, goalWidth } = state.pitch;
  const dir = getAttackDir(state, gk.team);
  const goalLineX = dir === 1 ? 1.8 : width - 1.8;
  const cy = height / 2;
  const ball = state.ball;

  // If GK owns the ball, hold briefly then distribute
  if (gk.hasBall) {
    gk.vx *= 0.8;
    gk.vy *= 0.8;
    gk.aiDecisionTimer -= dt;
    if (gk.aiDecisionTimer <= 0) {
      // Pickup mode: if human player called for a pass, GK prioritizes passing to them!
      let bestMate: PlayerEntity | null = null;
      if (state.callPassTimer > 0 && state.callPassPlayerId) {
        const caller = getPlayerById(state, state.callPassPlayerId);
        if (
          caller &&
          caller.team === gk.team &&
          caller.id !== gk.id &&
          !caller.sentOff &&
          Math.hypot(caller.x - gk.x, caller.y - gk.y) <= 44
        ) {
          bestMate = caller;
          state.callPassTimer = 0;
        }
      }
      // Find best open teammate (prefer outfielder ahead)
      let bestScore = -Infinity;
      if (!bestMate) for (const m of state.players) {
        if (m.team !== gk.team || m.id === gk.id) continue;
        const dist = Math.hypot(m.x - gk.x, m.y - gk.y);
        if (dist < 7 || dist > 48) continue;
        // Check openness
        let nearestOpp = Infinity;
        for (const o of state.players) {
          if (o.team === gk.team) continue;
          const d = Math.hypot(o.x - m.x, o.y - m.y);
          if (d < nearestOpp) nearestOpp = d;
        }
        const score = nearestOpp * 1.4 + (m.profile.ovr / 30) * 6 - Math.abs(dist - 22) * 0.15;
        if (score > bestScore) {
          bestScore = score;
          bestMate = m;
        }
      }
      if (bestMate) {
        const dist = Math.hypot(bestMate.x - gk.x, bestMate.y - gk.y);
        const laneClear = getPassLaneClearance(state, gk.x, gk.y, bestMate.x, bestMate.y, gk.team);
        const canLob = gk.profile.detailed.gkKickAccuracy >= 8;
        const useLob = canLob && (dist > 26 || laneClear < 2.0);
        performKick(
          state,
          gk,
          useLob ? 'lob' : 'pass',
          useLob ? 0.65 : 0.48,
          bestMate.x - gk.x,
          bestMate.y - gk.y,
          bestMate
        );
      } else {
        const canLob = gk.profile.detailed.gkKickAccuracy >= 8;
        performKick(state, gk, canLob ? 'lob' : 'pass', 0.8, dir, randRange(-0.25, 0.25));
      }
      gk.aiDecisionTimer = 0.7;
    }
    return;
  }

  // Position dynamically between ball and goal center
  const ownGoalX = dir === 1 ? 0 : width;
  const dx = ball.x - ownGoalX;
  const dy = ball.y - cy;
  const distToGoal = Math.hypot(dx, dy);

  const advance = clamp(1.8 + (1 - clamp(distToGoal / 35, 0, 1)) * 3.4, 1.8, 5.2);
  let targetX = dir === 1 ? advance : width - advance;
  let targetY = cy + clamp(dy * 0.42, -goalWidth * 0.46, goalWidth * 0.46);

  // ========= GOALKEEPER RUSH (手动按住 F 出击 + 智能 AI 门将自主出击) =========
  const manualRush = state.gkRushTeam === gk.team;
  const gkdMeta = gk.profile.detailed;
  const rushSkill = gkdMeta.gkRushing;
  let autoRush = false;

  const ballHeadingFastToGoal =
    ball.ownerId === null &&
    ((dir === 1 && ball.vx < -9.5 && ball.x < width * 0.45) ||
      (dir === -1 && ball.vx > 9.5 && ball.x > width * 0.55));

  if (!manualRush && gk.stunTimer <= 0) {
    const owner = getPlayerById(state, ball.ownerId);
    const maxAutoRange = 13.5 + (rushSkill / 30) * 11.5; // 13.9m..25m depending on gkRushing

    if (ball.ownerId === null && !ballHeadingFastToGoal && distToGoal < maxAutoRange && ball.z < 3.6) {
      // Case 1: Sweeper keeper rushes out to collect/clear a loose ball in/near the box
      const gkDistToBall = Math.hypot(ball.x - gk.x, ball.y - gk.y);
      let nearestOppDist = Infinity;
      let nearestMateDist = Infinity;
      for (const pl of state.players) {
        if (pl.sentOff || pl.id === gk.id) continue;
        const dPl = Math.hypot(ball.x - pl.x, ball.y - pl.y);
        if (pl.team === gk.team) {
          if (dPl < nearestMateDist) nearestMateDist = dPl;
        } else if (dPl < nearestOppDist) {
          nearestOppDist = dPl;
        }
      }
      const inOwnBox = isInsideDefendingPenaltyBox(state, gk.team, ball.x, ball.y);
      const gkCanBeat = gkDistToBall <= nearestOppDist + (inOwnBox ? 2.4 : 0.8);
      const mateAlreadyCloser = nearestMateDist + 2.5 < gkDistToBall && nearestOppDist > nearestMateDist + 3.0;
      if ((inOwnBox || rushSkill >= 9) && gkCanBeat && !mateAlreadyCloser) {
        autoRush = true;
      }
    } else if (owner && owner.team !== gk.team && !owner.sentOff) {
      // Case 2: Autonomous 1v1 breakaway rush to narrow angle & smother the striker
      const oppDistToGoal = Math.hypot(owner.x - ownGoalX, owner.y - cy);
      const breakawayRange = 13.0 + (rushSkill / 30) * 6.5;
      const inCentralCorridor = Math.abs(owner.y - cy) < state.pitch.penaltyWidth * 0.62;
      if (oppDistToGoal < breakawayRange && inCentralCorridor && (rushSkill >= 6 || oppDistToGoal < 10.5)) {
        // Count outfield defenders actually goal-side between attacker and our goal
        let defendersGoalSide = 0;
        for (const m of state.players) {
          if (m.team !== gk.team || m.sentOff || m.role === 'GK') continue;
          const mGoalDist = Math.abs(m.x - ownGoalX);
          const oppGoalDist = Math.abs(owner.x - ownGoalX);
          const closeBlock = Math.hypot(m.x - owner.x, m.y - owner.y) < 3.4;
          if ((mGoalDist < oppGoalDist - 0.6 && Math.abs(m.y - owner.y) < 6.5) || closeBlock) {
            defendersGoalSide++;
          }
        }
        const closeThreat = isInsideDefendingPenaltyBox(state, gk.team, owner.x, owner.y) && oppDistToGoal < 11.5;
        if (defendersGoalSide === 0 || closeThreat) {
          autoRush = true;
        }
      }
    }
  }

  const isRushing = manualRush || autoRush;
  let isTrackingLongShot = false;

  if (isRushing) {
    // Sprint straight out toward ball/ball-carrier (capped so GK stays in own defensive half/zone)
    const maxRushX = manualRush
      ? state.config.mode === '11v11'
        ? 40
        : 28
      : state.config.mode === '11v11'
      ? 23
      : 17;
    const desiredX = ball.x + ball.vx * 0.14;
    const clampedDistFromGoal = clamp(Math.abs(desiredX - ownGoalX), 1.5, maxRushX);
    targetX = dir === 1 ? clampedDistFromGoal : width - clampedDistFromGoal;
    targetY = clamp(ball.y + ball.vy * 0.14, 3, height - 3);
    gk.isSprinting = true;

    // Sweeper smother tackle when rushing GK closes in on opponent carrier!
    const owner = getPlayerById(state, ball.ownerId);
    if (owner && owner.team !== gk.team && gk.tackleCooldown <= 0 && gk.stunTimer <= 0) {
      const dCarrier = Math.hypot(owner.x - gk.x, owner.y - gk.y);
      if (dCarrier < 1.55) {
        gk.tackleCooldown = 0.85;
        const gkd = gk.profile.detailed;
        let winProb =
          0.32 +
          (gkd.gkRushing * 0.65 + gkd.gkReflexes * 0.35 - owner.profile.detailed.dribbling) * 0.024;
        if (gk.profile.ovr < 5 || gkd.gkRushing < 5) winProb -= 0.24;
        winProb = clamp(winProb, 0.12, 0.74);
        if (Math.random() < winProb) {
          sfx.playTackle();
          setBallOwner(state, gk);
          gk.saves++;
          gk.aiDecisionTimer = 0.85;
          owner.stunTimer = 0.5;
          gk.tacklesWon++;
          state.stats[gk.team].tacklesWon++;
          if (state.gkRushTeam === gk.team) state.gkRushTeam = null;
          addCallout(state, gk.x, gk.y - 1.3, '出击断球', '#4ade80', 1.25);
          addCommentary(state, `门将${gk.profile.name}果断出击，在脚下将球扑抢下来！`, 'highlight');
          addMatchEvent(state, gk.team, 'save', gk.profile.name, gk.profile.number, '出击封堵');
          return;
        } else {
          gk.stunTimer = 0.56;
          addCallout(state, gk.x, gk.y - 1.3, '出击扑空!', '#f87171', 1.2);
          sfx.playBlunder();
        }
      }
    }
  } else {
    gk.isSprinting = false;
    // If shot is incoming toward this goal, dive/intercept! (GKs read long shots much earlier!)
    const ballHeadingToGoal =
      (dir === 1 && ball.vx < -4 && ball.x < width * 0.56) ||
      (dir === -1 && ball.vx > 4 && ball.x > width * 0.44);

    if (ballHeadingToGoal && ball.ownerId === null) {
      const timeToLine = Math.abs((goalLineX - ball.x) / (ball.vx || 0.01));
      if (timeToLine > 0 && timeToLine < 2.35) {
        isTrackingLongShot = ball.shotOriginDist > 17;
        let predY = ball.y + ball.vy * timeToLine;
        const gkd = gk.profile.detailed;
        if (gk.profile.ovr < 5 || gkd.gkPositioning < 5) {
          predY += Math.sin(gk.animPhase * 3) * 2.4;
        } else if (ball.z > 1.0 && (hasTrait(gk, 'NO_AERIAL') || gkd.gkAerial <= 7)) {
          predY += (gk.aerialErrorY || 1.6);
        } else if (gkd.gkPositioning < 16) {
          predY += (16 - gkd.gkPositioning) * 0.065 * Math.sign(ball.vy || 1);
        }
        const desiredY = clamp(predY, cy - goalWidth * 0.55, cy + goalWidth * 0.55);
        // Realistic reaction lag on point-blank / 1v1 shots (flight < 0.45s): GK cannot teleport across goal!
        const reactBlend = isTrackingLongShot
          ? 1.0
          : clamp((timeToLine - 0.11) / 0.36 + (gkd.gkReflexes / 30) * 0.18, 0.16, 1.0);
        targetY = gk.y + (desiredY - gk.y) * reactBlend;
        targetX = goalLineX + dir * 0.45;
      }
    } else if (ball.ownerId === null && distToGoal < 10.5 && ball.z < 2.0) {
      // Sweep loose ball in box
      targetX = ball.x;
      targetY = ball.y;
    }
  }

  const moveDx = targetX - gk.x;
  const moveDy = targetY - gk.y;
  const moveDist = Math.hypot(moveDx, moveDy);
  const diffScale = getDifficultyScale(state, gk.team);
  const gkdSpd = gk.profile.detailed;
  const rushScale = manualRush
    ? 1.2 + (gkdSpd.gkRushing / 30) * 0.22
    : 1.08 + (gkdSpd.gkRushing / 30) * 0.18;
  const speedBoost = isRushing ? rushScale : isTrackingLongShot ? 1.32 : 1.0;
  const gkSpeed =
    (3.4 + (gkdSpd.speed / 30) * 2.2 + (gkdSpd.agility / 30) * 1.4 + (gkdSpd.gkPositioning / 30) * 1.1) *
    diffScale *
    speedBoost;

  if (moveDist > 0.2) {
    const spd = Math.min(gkSpeed, moveDist * 6.5);
    gk.vx = (moveDx / moveDist) * spd;
    gk.vy = (moveDy / moveDist) * spd;
  } else {
    gk.vx *= 0.7;
    gk.vy *= 0.7;
  }
  gk.facing = Math.atan2(ball.y - gk.y, ball.x - gk.x);
}

interface TeamTacticalContext {
  presserId: string | null;
  coverId: string | null;
  receiverId: string | null;
  supportIds: Set<string>;
  defLineX: number;
  oppOffsideLineX: number;
}

function buildTacticalContext(state: MatchState, team: 'home' | 'away'): TeamTacticalContext {
  const { width } = state.pitch;
  const dir = getAttackDir(state, team);
  const ball = state.ball;
  const owner = getPlayerById(state, ball.ownerId);
  const humanIds = humanIdsOf(state, team);

  // 1. Incoming pass receiver (when team just kicked a loose ball)
  let receiverId: string | null = null;
  if (ball.ownerId === null && ball.lastTouchTeam === team) {
    const intended = getPlayerById(state, ball.intendedReceiverId);
    if (intended && intended.team === team && intended.role !== 'GK') {
      receiverId = intended.id;
    } else {
      const projX = clamp(ball.x + ball.vx * 0.45, 2, width - 2);
      const projY = clamp(ball.y + ball.vy * 0.45, 2, state.pitch.height - 2);
      const near = findClosestPlayer(state, team, projX, projY, true, ball.lastTouchPlayerId ?? undefined);
      if (near && Math.hypot(near.x - projX, near.y - projY) < 18) {
        receiverId = near.id;
      }
    }
  }

  // 2. Presser & 2nd Cover Defender
  const presser = findClosestPlayer(
    state,
    team,
    ball.x,
    ball.y,
    true,
    humanIds
  );
  const cover = findClosestPlayer(
    state,
    team,
    ball.x - dir * 5.5,
    ball.y,
    true,
    presser ? new Set([...humanIds, presser.id]) : humanIds
  );

  // 3. Coordinated defensive backline X (governed by live Mentality & PressMode!)
  const tac = state.tactics[team];
  const mentalityShift =
    tac.mentality === 'park_bus'
      ? -10.5
      : tac.mentality === 'defensive'
      ? -5.0
      : tac.mentality === 'attacking'
      ? 6.2
      : tac.mentality === 'all_out'
      ? 12.5
      : 0;
  const pressShift =
    tac.pressMode === 'high_press' ? 4.5 : tac.pressMode === 'low_block' ? -4.0 : 0;
  const modeScale = state.config.mode === '11v11' ? 1.0 : 0.68;

  const ownGoalX = dir === 1 ? 0 : width;
  const ballDistFromOwn = Math.abs(ball.x - ownGoalX);
  let lineDistFromOwn = clamp(
    ballDistFromOwn * 0.46 + (state.config.mode === '11v11' ? 10 : 7) + (mentalityShift + pressShift) * modeScale,
    7.5,
    width * (tac.mentality === 'all_out' ? 0.6 : 0.52)
  );
  if (owner && owner.team === team) {
    lineDistFromOwn = clamp(
      ballDistFromOwn * 0.56 + 6 + mentalityShift * modeScale,
      9.5,
      width * (tac.mentality === 'all_out' ? 0.66 : 0.56)
    );
  }
  const defLineX = dir === 1 ? lineDistFromOwn : width - lineDistFromOwn;

  // 4. Opponent offside line (so attackers stay intelligently onside!)
  const oppOffsideLineX = getEffectiveOffsideLineX(state, team, ball.x);

  // 5. Supporting pass-triangle teammates around ball carrier
  const supportIds = new Set<string>();
  if (owner && owner.team === team) {
    const candidates = state.players
      .filter((m) => m.team === team && m.id !== owner.id && m.role !== 'GK' && !m.sentOff && !humanIds.has(m.id))
      .sort((a, b) => Math.hypot(a.x - owner.x, a.y - owner.y) - Math.hypot(b.x - owner.x, b.y - owner.y));
    const supCount = tac.offBallRun === 'come_short' ? 3 : tac.offBallRun === 'get_in_behind' ? 1 : 2;
    for (const c of candidates.slice(0, supCount)) {
      supportIds.add(c.id);
    }
  }

  return {
    presserId: presser?.id ?? null,
    coverId: cover?.id ?? null,
    receiverId,
    supportIds,
    defLineX,
    oppOffsideLineX,
  };
}

function updateOutfieldAI(
  state: MatchState,
  p: PlayerEntity,
  ctx: TeamTacticalContext,
  dt: number
) {
  const { width, height } = state.pitch;
  const dir = getAttackDir(state, p.team);
  const ball = state.ball;
  const owner = getPlayerById(state, ball.ownerId);
  const diffScale = getDifficultyScale(state, p.team);
  const ovr = p.profile.ovr;
  const stats = p.profile.stats;
  const playStyle = p.profile.playStyle ?? 'balanced';

  // ========= AI WITH BALL (DECISIVE, PROGRESSIVE, TEAM-TACTICAL!) =========
  if (p.hasBall) {
    const goalX = dir === 1 ? width : 0;
    const goalY = height / 2;
    const distToGoal = Math.hypot(goalX - p.x, goalY - p.y);
    const progress = dir === 1 ? p.x / width : 1 - p.x / width; // 0 (own goal) -> 1 (opp goal)
    const tactic = state.tactics[p.team].style;

    p.aiDecisionTimer -= dt;

    // Evaluate nearest opponent & specifically front-blocking defender in attacking cone!
    let nearestOppDist = Infinity;
    let nearestOpp: PlayerEntity | null = null;
    let frontThreatDist = Infinity;
    const goalAng = Math.atan2(goalY - p.y, goalX - p.x);

    for (const o of state.players) {
      if (o.team === p.team) continue;
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      if (d < nearestOppDist) {
        nearestOppDist = d;
        nearestOpp = o;
      }
      const angToO = Math.atan2(o.y - p.y, o.x - p.x);
      if (Math.abs(normAngle(angToO - goalAng)) < 0.95 && d < frontThreatDist) {
        frontThreatDist = d;
      }
    }

    if (p.aiDecisionTimer <= 0) {
      // Pickup mode: respond to human player calling for a pass ("要球!")
      if (state.callPassTimer > 0 && state.callPassPlayerId && state.callPassPlayerId !== p.id) {
        const caller = getPlayerById(state, state.callPassPlayerId);
        if (caller && caller.team === p.team && !caller.sentOff) {
          const distCaller = Math.hypot(caller.x - p.x, caller.y - p.y);
          const pdCall = p.profile.detailed;
          const maxDist = 14 + (pdCall.passPower / 30) * 34;
          const callerOffside = isPlayerInOffsidePosition(state, caller, ball.x);
          if (distCaller >= 3.0 && distCaller <= maxDist && (!callerOffside || pdCall.vision < 9)) {
            const isSelfish = hasTrait(p, 'BALL_HOG') || playStyle === 'dribble_solo';
            if (isSelfish && nearestOppDist > 3.2 && Math.random() < 0.42) {
              state.callPassTimer = 0;
              addCallout(state, p.x, p.y - 1.25, '我先带两步!', '#fbbf24', 0.95);
            } else {
              const laneC = getPassLaneClearance(state, p.x, p.y, caller.x, caller.y, p.team);
              const wantLob = state.callPassKind === 'lob' || (distCaller > 26 && pdCall.passAccuracy >= 8) || (laneC < 1.1 && pdCall.passAccuracy >= 8);
              const kind = wantLob ? 'lob' : distCaller > 14 && (caller.x - p.x) * dir > 5 && laneC > 2.0 ? 'through' : 'pass';
              state.callPassTimer = 0;
              performKick(
                state,
                p,
                kind,
                clamp((distCaller - 3) / 26, 0.28, 0.88),
                caller.x - p.x,
                caller.y - p.y,
                caller
              );
              return;
            }
          }
        }
      }

      // Tactical tempo: don't spam decisions every 0.18s and cause frantic ping-pong!
      const underPressure = nearestOppDist < 5.0 || frontThreatDist < 6.0;
      p.aiDecisionTimer = underPressure
        ? randRange(0.22, 0.42)
        : tactic === 'tiki_taka'
        ? randRange(0.45, 0.78)
        : randRange(0.55, 0.95);

      // 1. DECISIVE SHOOTING in final third (governed by tactic + personal playStyle, realistic range!)
      let extraRange = tactic === 'aerial_cross' || tactic === 'flair_attack' ? 2.5 : 0.5;
      if (playStyle === 'long_shooter') extraRange += 6.5;
      else if (playStyle === 'poacher') extraRange += 2.5;
      else if (playStyle === 'pass_master') extraRange -= 2.0;
      const shootRange = 16.5 + (stats.sho / 30) * 7.5 + extraRange;
      const inShootCorridor = Math.abs(p.y - goalY) < state.pitch.penaltyWidth * 0.62;
      const shotLane = getPassLaneClearance(state, p.x, p.y, goalX, goalY, p.team);
      if (distToGoal < shootRange && inShootCorridor && (shotLane > 0.85 || distToGoal < 17 || playStyle === 'long_shooter')) {
        const oppGk = state.players.find((o) => o.team !== p.team && o.role === 'GK');
        const cornerSign = oppGk ? (oppGk.y > goalY ? -1 : 1) : (Math.random() < 0.5 ? -1 : 1);
        const aimCornerY = goalY + cornerSign * (state.pitch.goalWidth * randRange(0.24, 0.4));
        const power = clamp(0.5 + (distToGoal / 30) * 0.42, 0.44, 0.96);
        performKick(state, p, 'shoot', power, goalX - p.x, aimCornerY - p.y);
        return;
      }

      // 2. WING CROSS / CUTBACK in final third!
      const inAttackingThird = progress > (playStyle === 'wing_crosser' ? 0.6 : 0.66);
      const isWide = p.y < height * 0.25 || p.y > height * 0.75;
      const crossChance =
        playStyle === 'wing_crosser' ? 0.92 : tactic === 'aerial_cross' ? 0.85 : 0.62;
      if (inAttackingThird && isWide && Math.random() < crossChance) {
        const boxTargets = state.players
          .filter(
            (m) =>
              m.team === p.team &&
              m.id !== p.id &&
              m.role !== 'GK' &&
              !isPlayerInOffsidePosition(state, m, ball.x) &&
              (dir === 1 ? m.x > width * 0.68 : m.x < width * 0.32) &&
              Math.abs(m.y - goalY) < height * 0.34
          )
          .sort((a, b) => b.profile.stats.air - a.profile.stats.air);

        const boxTarget = boxTargets[0];
        if (boxTarget) {
          const laneClear = getPassLaneClearance(state, p.x, p.y, boxTarget.x, boxTarget.y, p.team);
          const useGroundCutback =
            tactic === 'tiki_taka' && laneClear > 2.0 && Math.hypot(boxTarget.x - p.x, boxTarget.y - p.y) < 20;
          performKick(
            state,
            p,
            useGroundCutback ? 'pass' : 'lob',
            useGroundCutback ? 0.55 : 0.62,
            boxTarget.x - p.x,
            boxTarget.y - p.y,
            boxTarget
          );
          return;
        }
      }

      // 3. PROGRESSIVE PASS EVALUATION (drive forward when open; respect personal playStyle!)
      const isCarryDribbler =
        hasTrait(p, 'CARRY_STAR') || stats.dri >= 20 || playStyle === 'dribble_solo';
      const openRunwayAhead = frontThreatDist > (playStyle === 'dribble_solo' ? 3.8 : 6.2) && progress < 0.82;
      const wantsToDribbleForward =
        playStyle !== 'pass_master' &&
        playStyle !== 'lazy_walker' &&
        openRunwayAhead &&
        (p.role !== 'DEF' || progress < 0.45) &&
        (isCarryDribbler || tactic === 'flair_attack' || tactic === 'chaos_fun' || hasTrait(p, 'BALL_HOG') || frontThreatDist > 9.5);

      const basePassProb =
        playStyle === 'pass_master'
          ? 0.78
          : playStyle === 'lazy_walker'
          ? 0.72
          : playStyle === 'dribble_solo'
          ? 0.14
          : tactic === 'tiki_taka'
          ? 0.46
          : 0.34;

      const shouldScanPass =
        underPressure ||
        (p.role === 'DEF' && frontThreatDist < 9.5) ||
        (!wantsToDribbleForward && Math.random() < basePassProb) ||
        (wantsToDribbleForward && Math.random() < (playStyle === 'dribble_solo' ? 0.08 : 0.16));

      if (shouldScanPass) {
        let bestMate: PlayerEntity | null = null;
        let bestKind: 'pass' | 'through' | 'lob' = 'pass';
        let bestScore = -Infinity;

        for (const m of state.players) {
          if (m.team !== p.team || m.id === p.id || m.role === 'GK') continue;
          const d = Math.hypot(m.x - p.x, m.y - p.y);
          if (d < 5.5 || d > 44) continue;

          // Respect offside! (Low vision/passAccuracy amateurs sometimes accidentally pass offside)
          const mateOffside = isPlayerInOffsidePosition(state, m, ball.x);
          const pd = p.profile.detailed;
          if (mateOffside && pd.vision >= 9) continue;

          // Respect player's real passPower range so low-power players don't try impossible 40m pings!
          const maxAiPassDist = 14 + (pd.passPower / 30) * 34;
          if (d > maxAiPassDist) continue;

          const forwardGain = (m.x - p.x) * dir;
          if (forwardGain < -2.5 && !underPressure) continue;

          const laneClear = getPassLaneClearance(state, p.x, p.y, m.x, m.y, p.team);
          const canAiLob = pd.passAccuracy >= 8;
          const isLongSwitch = canAiLob && d > 27;
          const isAerialPlay =
            canAiLob &&
            (tactic === 'aerial_cross' || playStyle === 'wing_crosser') &&
            (hasTrait(m, 'AERIAL_TOWER') || m.profile.playStyle === 'target_man' || m.profile.detailed.heading >= 19) &&
            forwardGain > 11;
          const groundBlocked = laneClear < 1.25;

          if (groundBlocked && !isLongSwitch && !isAerialPlay) continue;
          const useLob = isLongSwitch || isAerialPlay;

          // Cap oppSpace at 7.5m so deep defenders don't outscore attacking runners!
          let rawOppSpace = Infinity;
          for (const o of state.players) {
            if (o.team === p.team) continue;
            const od = Math.hypot(o.x - m.x, o.y - m.y);
            if (od < rawOppSpace) rawOppSpace = od;
          }
          const oppSpace = Math.min(rawOppSpace, 7.5);
          if (oppSpace < 2.2 && !hasTrait(m, 'AERIAL_TOWER')) continue;

          // Anti-ping-pong penalty: avoid immediately returning to who just passed to us!
          const pingPongPenalty =
            ball.prevPasserId === m.id && !underPressure ? -14 : ball.prevPasserId === m.id ? -5 : 0;

          // Tactical bonuses
          let tacticBonus = 0;
          if (tactic === 'feed_carry' && hasTrait(m, 'CARRY_STAR')) tacticBonus += 10;
          if (tactic === 'aerial_cross' && (hasTrait(m, 'AERIAL_TOWER') || ['LW', 'RW', 'LM', 'RM'].includes(m.slotLabel))) {
            tacticBonus += 5.5;
          }
          if (tactic === 'tiki_taka' && !useLob && d >= 8 && d <= 22) tacticBonus += 4.5;
          if (tactic === 'flair_attack' && m.role === 'FWD') tacticBonus += 5.0;

          const backPenalty = forwardGain < 0 ? forwardGain * 1.6 : 0;
          const forwardScore = Math.max(0, forwardGain) * 1.38;
          const finalThirdBonus = (dir === 1 ? m.x / width : 1 - m.x / width) > 0.68 ? 4.0 : 0;
          const roleAdvanceBonus = m.role === 'FWD' ? 5.2 : m.role === 'MID' ? 2.2 : -4.5;
          const carryPull = hasTrait(m, 'CARRY_STAR') ? 5.5 : 0;
          const rookieAvoid = m.profile.ovr < 5 && ovr >= 10 ? -4.5 : 0;
          const offsidePenalty = mateOffside ? -12 : 0;
          const laneBonus = !useLob ? Math.min(laneClear, 5) * 1.05 : -2.0;

          const score =
            forwardScore +
            finalThirdBonus +
            backPenalty +
            oppSpace * 0.9 +
            roleAdvanceBonus +
            tacticBonus +
            carryPull +
            rookieAvoid +
            offsidePenalty +
            pingPongPenalty +
            laneBonus -
            Math.abs(d - 16) * 0.1;

          if (score > bestScore) {
            bestScore = score;
            bestMate = m;
            if (useLob) {
              bestKind = 'lob';
            } else if (
              forwardGain > 8 &&
              pd.vision >= 14 &&
              pd.passAccuracy >= 12 &&
              m.role === 'FWD' &&
              !mateOffside &&
              laneClear > 2.4 &&
              oppSpace > 3.2
            ) {
              bestKind = 'through';
            } else {
              bestKind = 'pass';
            }
          }
        }

        // Only pass if we found a genuinely good target (higher bar when NOT pressed!)
        const minPassThreshold = underPressure ? 2.5 : 8.0;
        if (bestMate && bestScore >= minPassThreshold) {
          const dist = Math.hypot(bestMate.x - p.x, bestMate.y - p.y);
          performKick(
            state,
            p,
            bestKind,
            clamp((dist - 4) / 28, 0.25, 0.85),
            bestMate.x - p.x,
            bestMate.y - p.y,
            bestMate
          );
          return;
        }
      }
    }

    // Dribble purposefully toward goal / open attacking channel while evading nearby defender
    let moveX = goalX - p.x;
    let moveY = goalY - p.y;
    const gLen = Math.hypot(moveX, moveY) || 1;
    moveX /= gLen;
    moveY /= gLen;

    // Wingers (or wing_crosser playStyle) drive down flank into crossing zone before cutting inside
    if ((['LW', 'RW', 'LM', 'RM'].includes(p.slotLabel) || playStyle === 'wing_crosser') && progress < 0.76) {
      moveX = dir * 0.92;
      moveY = (p.y < height / 2 ? -0.28 : 0.28);
    }

    if (nearestOpp && nearestOppDist < 6.0) {
      const awayX = p.x - nearestOpp.x;
      const awayY = p.y - nearestOpp.y;
      const aLen = Math.hypot(awayX, awayY) || 1;
      // Sidestep laterally while keeping forward progress toward goal!
      const evadeWeight = stats.dri >= 15 ? 0.75 : 0.45;
      moveX += (awayX / aLen) * evadeWeight * 0.45;
      moveY += (awayY / aLen) * evadeWeight * 1.1;
    }

    const mLen = Math.hypot(moveX, moveY) || 1;
    moveX /= mLen;
    moveY /= mLen;

    const wantSprint = (frontThreatDist > 6.5 || nearestOppDist < 6.5) && p.stamina > 18;
    p.isSprinting = wantSprint;
    const maxSpd = getMaxSpeed(p, wantSprint, true) * diffScale;
    p.vx += (moveX * maxSpd - p.vx) * clamp(9.5 * dt, 0, 1);
    p.vy += (moveY * maxSpd - p.vy) * clamp(9.5 * dt, 0, 1);
    p.facing = Math.atan2(moveY, moveX);
    return;
  }

  // ========= AI WITHOUT BALL =========
  const ballOwnedByTeam = owner !== null && owner.team === p.team;
  const ballOwnedByOpp = owner !== null && owner.team !== p.team;
  const ownGoalX = dir === 1 ? 0 : width;

  let tx = p.homeX;
  let ty = p.homeY;
  let sprint = false;

  // CASE A: Receiving an incoming teammate pass (EVERYONE intercepts cleanly along the ball line!)
  if (ctx.receiverId === p.id && ball.ownerId === null) {
    const ballSpd = Math.hypot(ball.vx, ball.vy);
    const distToBall = Math.hypot(ball.x - p.x, ball.y - p.y);
    // Project player onto ball ray to find true earliest intercept point
    let projT = 0.25;
    if (ballSpd > 2.5) {
      const rx = p.x - ball.x;
      const ry = p.y - ball.y;
      projT = clamp((rx * ball.vx + ry * ball.vy) / (ballSpd * ballSpd), 0.05, 0.7);
    }

    if (ball.isHighPass && ball.z > 0.75 && (hasTrait(p, 'NO_AERIAL') || stats.air <= 7)) {
      tx = ball.x + ball.vx * projT + p.aerialErrorX;
      ty = ball.y + ball.vy * projT + p.aerialErrorY;
    } else {
      tx = ball.x + ball.vx * projT;
      ty = ball.y + ball.vy * projT;
    }
    sprint = distToBall > 3.5 && p.stamina > 10;
  }
  // CASE B: Defending / Loose ball — 1st Presser closes down goal-side
  else if (!ballOwnedByTeam && ctx.presserId === p.id) {
    if (ball.isHighPass && ball.z > 0.7 && (hasTrait(p, 'NO_AERIAL') || stats.air <= 7)) {
      tx = ball.x + ball.vx * 0.45 + p.aerialErrorX;
      ty = ball.y + ball.vy * 0.45 + p.aerialErrorY;
    } else if (ballOwnedByOpp && owner) {
      if (isGkHoldingBall(state, owner)) {
        // Respect goalkeeper ball protection: hold off outside close range instead of crowding/tackling GK
        tx = clamp(owner.x - dir * 5.2, 3, width - 3);
        ty = clamp(owner.y + (p.y >= owner.y ? 2.6 : -2.6), 3, height - 3);
        sprint = false;
      } else {
      const goalSideX = owner.x - dir * 1.1;
      const goalSideY = owner.y + (height / 2 - owner.y) * 0.06;
      const anticipate = 0.08 + (stats.def / 30) * 0.2;
      tx = goalSideX + owner.vx * anticipate;
      ty = goalSideY + owner.vy * anticipate;

      sprint = Math.hypot(tx - p.x, ty - p.y) > 4.2 && p.stamina > 16;

      const dOwner = Math.hypot(owner.x - p.x, owner.y - p.y);
      const pd = p.profile.detailed;
      if (dOwner < 1.9 && p.tackleCooldown <= 0) {
        // Frame-rate independent tackle cadence governed by tackling + aggression!
        const aggBonus = ((pd.aggression - 14) / 16) * 1.4;
        const styleBonus = playStyle === 'destroyer' ? 1.5 : playStyle === 'lazy_walker' ? -0.9 : 0;
        const tackleRatePerSec = Math.max(
          0.5,
          (hasTrait(p, 'NO_DEFENSE') || pd.tackling <= 7 ? 1.0 : 2.0 + (pd.tackling / 30) * 3.0) +
            aggBonus +
            styleBonus
        );
        if (Math.random() < tackleRatePerSec * dt) {
          attemptStandingTackle(state, p);
        }
      } else if (dOwner < 2.65 && p.tackleCooldown <= 0 && !p.sentOff) {
        // AI tactical foul probability governed by foulTendency + high aggression!
        const tendency = clamp((p.profile.foulTendency ?? 4) + (pd.aggression >= 22 ? 1 : pd.aggression <= 7 ? -1 : 0), 1, 10);
        if (tendency >= 4) {
          const inOwnBox = isInsideDefendingPenaltyBox(state, p.team, owner.x, owner.y);
          // Defenders try to avoid fouling inside their own box unless reckless (tendency >= 8)
          const boxDamp = inOwnBox ? (tendency >= 8 ? 0.55 : 0.22) : 1.0;
          const foulRatePerSec = ((tendency - 3) / 7) * 0.34 * boxDamp;
          if (Math.random() < foulRatePerSec * dt) {
            attemptTacticalFoul(state, p, false);
          }
        }
      }
      }
    } else {
      tx = ball.x + ball.vx * 0.25;
      ty = ball.y + ball.vy * 0.25;
      sprint = Math.hypot(tx - p.x, ty - p.y) > 3.2 && p.stamina > 14;
    }
  }
  // CASE C: Defending — 2nd Cover Defender guards inside channel & cuts off pass (governed by PressMode!)
  else if (!ballOwnedByTeam && ctx.coverId === p.id) {
    const tac = state.tactics[p.team];
    const baseDepth =
      tac.pressMode === 'high_press' ? 3.2 : tac.pressMode === 'low_block' ? 8.6 : 6.2;
    const coverDepth = hasTrait(p, 'NO_DEFENSE') ? baseDepth + 2.2 : baseDepth;
    tx = ball.x - dir * coverDepth;
    ty = ball.y + (height / 2 - ball.y) * (tac.pressMode === 'high_press' ? 0.14 : 0.28);
    sprint =
      (tac.pressMode === 'high_press' && Math.hypot(tx - p.x, ty - p.y) > 4.5 && p.stamina > 18) ||
      (Math.hypot(tx - p.x, ty - p.y) > 9 && p.stamina > 25);
  }
  // CASE D: Team HAS Possession — Intelligent Attacking Support, Live Tactics & Off-Ball Run Plans!
  else if (ballOwnedByTeam && owner) {
    const tac = state.tactics[p.team];
    const isWinger = ['LW', 'RW', 'LM', 'RM'].includes(p.slotLabel);
    const isFullback = ['LB', 'RB'].includes(p.slotLabel);
    const laneSign = p.homeY < height / 2 ? -1 : 1;
    const ballProgress = dir === 1 ? ball.x / width : 1 - ball.x / width;
    const modeScale = state.config.mode === '11v11' ? 1.0 : 0.68;

    const mentalityPush =
      tac.mentality === 'park_bus'
        ? -9.0 * modeScale
        : tac.mentality === 'defensive'
        ? -4.0 * modeScale
        : tac.mentality === 'attacking'
        ? 6.5 * modeScale
        : tac.mentality === 'all_out'
        ? 12.0 * modeScale
        : 0;

    // 0. Highest priority: instant player-issued Quick Run Command (1前插 / 2接应 / 3套边)!
    if (
      tac.activeCommand &&
      tac.activeCommandTimer > 0 &&
      tac.activeCommandTargetIds.includes(p.id)
    ) {
      if (tac.activeCommand === 'make_run') {
        const targetAhead = dir === 1 ? ctx.oppOffsideLineX - 1.0 : ctx.oppOffsideLineX + 1.0;
        tx = targetAhead;
        const laneOff = (p.y < height / 2 ? -1 : 1) * height * 0.18;
        ty = clamp(height / 2 + laneOff, 6, height - 6);
        sprint = p.stamina > 12;
      } else if (tac.activeCommand === 'come_short') {
        const side = p.y < owner.y ? -1 : 1;
        tx = owner.x + dir * (6.5 * modeScale);
        ty = clamp(owner.y + side * (7.5 * modeScale), 4.5, height - 4.5);
        sprint = Math.hypot(tx - p.x, ty - p.y) > 4.5 && p.stamina > 15;
      } else {
        // wing_overlap: sprint wide to touchline and push ahead of carrier
        tx = clamp(owner.x + dir * (15 * modeScale), 5, width - 5);
        if (dir === 1) tx = Math.min(tx, ctx.oppOffsideLineX - 1.2);
        else tx = Math.max(tx, ctx.oppOffsideLineX + 1.2);
        ty = laneSign < 0 ? height * 0.08 : height * 0.92;
        sprint = p.stamina > 12;
      }
    } else if (p.role === 'FWD') {
      const baseAhead = state.config.mode === '11v11' ? 17 : 12;
      const runAheadMod =
        tac.offBallRun === 'get_in_behind'
          ? 7.5 * modeScale
          : tac.offBallRun === 'come_short'
          ? -7.5 * modeScale
          : tac.offBallRun === 'crash_box'
          ? 5.0 * modeScale
          : 0;
      const desiredAhead = baseAhead + runAheadMod + mentalityPush * 0.6;
      const rawX = Math.max(ball.x * dir + desiredAhead, p.homeX * dir + ballProgress * 12) * dir;
      // Positioning awareness governs offside-line timing! (High positioning hugs line cleanly; low positioning drifts offside!)
      const posStat = p.profile.detailed.positioning;
      const onsideBuffer =
        posStat >= 18
          ? tac.offBallRun === 'get_in_behind'
            ? 0.72
            : 1.05
          : posStat >= 9
          ? (Math.sin(state.elapsedHalfSec * 0.9 + p.slotIndex * 2.3) > 0.84 ? -0.9 : 2.1)
          : Math.sin(state.elapsedHalfSec * 0.8 + p.slotIndex * 1.9) > 0.48
          ? -1.6
          : 3.0;
      if (dir === 1) {
        tx = Math.min(rawX, ctx.oppOffsideLineX - onsideBuffer);
        tx = Math.max(tx, width * (tac.mentality === 'park_bus' ? 0.34 : 0.44));
      } else {
        tx = Math.max(rawX, ctx.oppOffsideLineX + onsideBuffer);
        tx = Math.min(tx, width * (tac.mentality === 'park_bus' ? 0.66 : 0.56));
      }

      if (tac.offBallRun === 'come_short') {
        tx = owner.x + dir * (9.5 * modeScale);
        if (dir === 1) tx = Math.min(tx, ctx.oppOffsideLineX - 1.5);
        else tx = Math.max(tx, ctx.oppOffsideLineX + 1.5);
        ty = clamp(owner.y + laneSign * (9.5 * modeScale), 6, height - 6);
      } else if (tac.offBallRun === 'crash_box' && ballProgress > 0.48) {
        ty = clamp(height / 2 + laneSign * (state.pitch.goalWidth * 0.48), height * 0.25, height * 0.75);
      } else if (tac.offBallRun === 'hug_touchline' && isWinger) {
        ty = laneSign < 0 ? height * 0.08 : height * 0.92;
      } else if (tac.offBallRun === 'free_roam') {
        const roamWave = Math.sin(state.elapsedHalfSec * 0.65 + p.slotIndex * 2.1);
        ty = clamp(height / 2 + roamWave * height * 0.34, height * 0.14, height * 0.86);
      } else if (isWinger) {
        const ballOnOtherSide = (ball.y - height / 2) * laneSign < -height * 0.16;
        ty = ballOnOtherSide ? height / 2 + laneSign * height * 0.16 : height / 2 + laneSign * height * 0.34;
      } else {
        const pullY = p.homeY + (ball.y - height / 2) * 0.22;
        ty = clamp(pullY, height * 0.22, height * 0.78);
      }
      sprint =
        (tac.offBallRun === 'get_in_behind' && Math.hypot(tx - p.x, ty - p.y) > 5 && p.stamina > 20) ||
        (Math.hypot(tx - p.x, ty - p.y) > 8 && p.stamina > 30);
    } else if (ctx.supportIds.has(p.id)) {
      // Progressive Passing Triangle Support! Sit diagonally AHEAD in open left/right channels!
      const isUpper = p.y < owner.y || (Math.abs(p.y - owner.y) < 1 && p.slotIndex % 2 === 0);
      const triYOff =
        (isUpper ? -1 : 1) *
        (tac.offBallRun === 'come_short'
          ? 8.5 * modeScale
          : tac.offBallRun === 'hug_touchline'
          ? 16.5 * modeScale
          : state.config.mode === '11v11'
          ? 12.5
          : 9.0);
      const triXOff =
        tac.offBallRun === 'come_short'
          ? dir * (5.5 * modeScale)
          : p.role === 'DEF'
          ? dir * (4.0 + Math.max(0, mentalityPush * 0.5))
          : dir * ((p.slotIndex % 2 === 0 ? 13.0 : 8.5) + mentalityPush * 0.4);
      tx = owner.x + triXOff;
      ty = clamp(owner.y + triYOff, 4.5, height - 4.5);

      if (dir === 1) tx = Math.min(tx, ctx.oppOffsideLineX - 1.4);
      else tx = Math.max(tx, ctx.oppOffsideLineX + 1.4);
    } else if (p.role === 'MID') {
      const runPush =
        tac.offBallRun === 'get_in_behind'
          ? 6.0 * modeScale
          : tac.offBallRun === 'crash_box' && ballProgress > 0.5
          ? 11.5 * modeScale
          : tac.offBallRun === 'come_short'
          ? -3.5 * modeScale
          : 0;
      const shiftX = (ball.x - width / 2) * 0.42 + dir * (6.5 + mentalityPush + runPush);
      tx = p.homeX + shiftX;
      if (dir === 1) tx = Math.min(tx, ctx.oppOffsideLineX - 1.6);
      else tx = Math.max(tx, ctx.oppOffsideLineX + 1.6);

      if (tac.offBallRun === 'hug_touchline' && isWinger) {
        ty = laneSign < 0 ? height * 0.08 : height * 0.92;
      } else if (tac.offBallRun === 'crash_box' && ballProgress > 0.55) {
        ty = clamp(height / 2 + laneSign * height * 0.16, height * 0.22, height * 0.78);
        sprint = Math.hypot(tx - p.x, ty - p.y) > 7 && p.stamina > 26;
      } else if (tac.offBallRun === 'free_roam') {
        const roamWave = Math.cos(state.elapsedHalfSec * 0.55 + p.slotIndex * 1.7);
        ty = clamp(height / 2 + roamWave * height * 0.32, height * 0.14, height * 0.86);
      } else {
        ty = isWinger
          ? height / 2 + laneSign * height * 0.35
          : p.homeY + (ball.y - height / 2) * 0.28;
      }
    } else {
      // Defenders in possession: Fullbacks overlap under attacking/all_out/hug_touchline!
      if (
        isFullback &&
        (tac.mentality === 'attacking' ||
          tac.mentality === 'all_out' ||
          tac.offBallRun === 'hug_touchline') &&
        ballProgress > 0.35
      ) {
        const overlapBoost = tac.mentality === 'all_out' ? 18 * modeScale : 12 * modeScale;
        tx = ctx.defLineX + dir * overlapBoost;
        if (dir === 1) tx = Math.min(tx, ctx.oppOffsideLineX - 2.0);
        else tx = Math.max(tx, ctx.oppOffsideLineX + 2.0);
        ty = laneSign < 0 ? height * 0.09 : height * 0.91;
        sprint = Math.hypot(tx - p.x, ty - p.y) > 8 && p.stamina > 26;
      } else {
        tx = ctx.defLineX;
        ty = p.homeY + (ball.y - height / 2) * 0.24;
      }
    }

    // Anti-clumping: never crowd within 6.5m of our own ball carrier!
    const minSepCarrier = tac.offBallRun === 'come_short' || tac.activeCommand === 'come_short' ? 5.4 : 7.2;
    const dCarrier = Math.hypot(tx - owner.x, ty - owner.y);
    if (dCarrier < minSepCarrier) {
      const ang = Math.atan2(ty - owner.y || laneSign, tx - owner.x || -dir);
      tx = owner.x + Math.cos(ang) * (minSepCarrier + 0.9);
      ty = owner.y + Math.sin(ang) * (minSepCarrier + 0.9);
    }
  }
  // CASE E: Team is DEFENDING — Compact Backline, Lane Marking & Sensible Shape!
  else {
    const tac = state.tactics[p.team];
    const looseGap = hasTrait(p, 'NO_DEFENSE') ? 2.2 : 0;

    if (p.role === 'DEF') {
      tx = ctx.defLineX + dir * looseGap;
      ty = p.homeY + (ball.y - height / 2) * (tac.mentality === 'park_bus' ? 0.2 : 0.3);

      let dangerMark: PlayerEntity | null = null;
      let bestDangerDist = tac.pressMode === 'high_press' ? 16 : 14;
      for (const opp of state.players) {
        if (opp.team === p.team || opp.role === 'GK') continue;
        const inMyZone = Math.abs(opp.y - ty) < height * 0.26;
        const inOurHalf = Math.abs(opp.x - ownGoalX) < width * (tac.pressMode === 'high_press' ? 0.68 : 0.56);
        if (!inMyZone || !inOurHalf) continue;
        const d = Math.hypot(opp.x - p.x, opp.y - p.y);
        if (d < bestDangerDist) {
          bestDangerDist = d;
          dangerMark = opp;
        }
      }
      if (dangerMark) {
        const markOffset = hasTrait(p, 'NO_DEFENSE') ? 3.2 : tac.pressMode === 'high_press' ? 1.2 : 1.6;
        const goalSideX = dangerMark.x - dir * markOffset;
        tx = ctx.defLineX * 0.45 + goalSideX * 0.55;
        ty = dangerMark.y + (height / 2 - dangerMark.y) * 0.1;
      }
      sprint = Math.hypot(tx - p.x, ty - p.y) > 9 && p.stamina > 22;
    } else if (p.role === 'MID') {
      const midBase = state.config.mode === '11v11' ? 13 : 9.5;
      const midDepth = tac.mentality === 'park_bus' ? midBase * 0.65 : midBase;
      tx = ctx.defLineX + dir * (midDepth + looseGap);
      ty = p.homeY + (ball.y - height / 2) * 0.34;
    } else {
      const fwdBase = state.config.mode === '11v11' ? 24 : 16;
      const fwdOffset = tac.mentality === 'park_bus' ? fwdBase * 0.6 : fwdBase;
      tx = ctx.defLineX + dir * fwdOffset;
      const minX = tac.mentality === 'park_bus' ? 0.24 : 0.36;
      const maxX = tac.pressMode === 'high_press' || tac.mentality === 'all_out' ? 0.72 : 0.62;
      if (dir === 1) tx = clamp(tx, width * minX, width * maxX);
      else tx = clamp(tx, width * (1 - maxX), width * (1 - minX));
      ty = p.homeY + (ball.y - height / 2) * 0.22;
    }
  }

  tx = clamp(tx, 3.0, width - 3.0);
  ty = clamp(ty, 3.0, height - 3.0);

  const dx = tx - p.x;
  const dy = ty - p.y;
  const dist = Math.hypot(dx, dy);

  const pdMove = p.profile.detailed;
  if (playStyle === 'lazy_walker' || (pdMove.aggression <= 7 && !ballOwnedByTeam)) {
    sprint = false;
  }
  p.isSprinting = sprint;
  const maxSpd = getMaxSpeed(p, sprint, false) * diffScale;
  if (dist > 0.55) {
    const aggSpeedFactor = !ballOwnedByTeam && pdMove.aggression <= 7 ? 0.72 : 1.0;
    const desiredSpd = Math.min(maxSpd * aggSpeedFactor, dist * 3.4);
    const tvx = (dx / dist) * desiredSpd;
    const tvy = (dy / dist) * desiredSpd;
    const agility =
      hasTrait(p, 'NO_DEFENSE') && !ballOwnedByTeam
        ? 4.8 + (pdMove.agility / 30) * 2.2
        : 6.5 + (pdMove.agility / 30) * 6.8;
    p.vx += (tvx - p.vx) * clamp(agility * dt, 0, 1);
    p.vy += (tvy - p.vy) * clamp(agility * dt, 0, 1);
    p.facing = Math.atan2(p.vy, p.vx);
  } else {
    p.vx *= 0.8;
    p.vy *= 0.8;
    p.facing = Math.atan2(ball.y - p.y, ball.x - p.x);
  }
}

function updateDribbleAndDuels(state: MatchState, dt: number) {
  const ball = state.ball;
  const owner = getPlayerById(state, ball.ownerId);
  if (!owner) return;

  // Keep set-piece / throw-in ball cleanly positioned and untackleable until kicked/thrown!
  if (state.setPieceLock && state.setPieceLock.takerId === owner.id) {
    const sp = state.setPieceLock;
    if (sp.type === 'throw_in') {
      ball.x = owner.x + Math.cos(owner.facing) * 0.24;
      ball.y = owner.y + Math.sin(owner.facing) * 0.24;
      ball.z = 1.85;
    } else {
      ball.x = sp.spotX;
      ball.y = sp.spotY;
      ball.z = 0;
    }
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.spin = 0;
    return;
  }

  const speed = Math.hypot(owner.vx, owner.vy);
  const od = owner.profile.detailed;
  const dri = od.dribbling;
  const ovr = owner.profile.ovr;

  // 1. Dribbling physics: weak dribblers (<=7, esp. 1-4) lose control after a few steps & knock it out of bounds!
  if (speed > 1.35 && owner.role !== 'GK') {
    const paceTick = owner.isSprinting ? dt * 1.48 : dt;
    owner.dribbleMistakeTimer -= paceTick;
    if (owner.dribbleMistakeTimer <= 0) {
      if (dri <= 4 || ovr < 5 || hasTrait(owner, 'CLUMSY_FEET')) {
        owner.dribbleMistakeTimer = randRange(0.42, 0.85);
        const roll = Math.random();
        if (roll < 0.44) {
          // Wild heavy touch off-angle -> frequently rolls right over the touchline/byline!
          setBallOwner(state, null);
          const wildAng = owner.facing + (Math.random() < 0.5 ? 1 : -1) * randRange(0.28, 0.78);
          const knockSpd = speed + randRange(5.2, 8.8);
          ball.vx = Math.cos(wildAng) * knockSpd;
          ball.vy = Math.sin(wildAng) * knockSpd;
          ball.vz = randRange(0.2, 1.1);
          ball.lastTouchTeam = owner.team;
          ball.lastTouchPlayerId = owner.id;
          ball.kickCooldown = 0.34;
          owner.blunders++;
          state.stats[owner.team].blunders++;
          sfx.playBlunder();
          const nearEdge =
            owner.y < 7 || owner.y > state.pitch.height - 7 || owner.x < 7 || owner.x > state.pitch.width - 7;
          addCallout(
            state,
            owner.x,
            owner.y - 1.15,
            nearEdge ? '带几步直接趟出界!' : '带不住球·趟大了!',
            '#f87171',
            1.2
          );
          return;
        } else if (roll < 0.78) {
          triggerSignatureBlunder(state, owner, 'dribble');
          return;
        }
      } else if (dri <= 7) {
        // 5-7 weak dribbler: loses the ball with an awkward heavy touch after several steps
        owner.dribbleMistakeTimer = randRange(0.95, 1.65);
        if (Math.random() < (owner.isSprinting ? 0.52 : 0.3)) {
          setBallOwner(state, null);
          const strayAng = owner.facing + randRange(-0.42, 0.42);
          ball.vx = Math.cos(strayAng) * (speed + randRange(4.4, 6.8));
          ball.vy = Math.sin(strayAng) * (speed + randRange(4.4, 6.8));
          ball.lastTouchTeam = owner.team;
          ball.lastTouchPlayerId = owner.id;
          ball.kickCooldown = 0.28;
          addCallout(state, owner.x, owner.y - 1.1, '趟大了!', '#fb923c', 1.0);
          return;
        }
      } else if (dri <= 11 && owner.isSprinting) {
        owner.dribbleMistakeTimer = randRange(1.25, 2.0);
        if (Math.random() < 0.22) {
          setBallOwner(state, null);
          ball.vx = Math.cos(owner.facing) * (speed + 4.4);
          ball.vy = Math.sin(owner.facing) * (speed + 4.4);
          ball.kickCooldown = 0.22;
          addCallout(state, owner.x, owner.y - 1.1, '冲太快趟大了!', '#fbbf24', 0.9);
          return;
        }
      } else {
        owner.dribbleMistakeTimer = 1.25;
      }
    }
  }

  // 1b. Goalkeeper holding ball inside penalty box is strictly protected from tackles/duels
  if (isGkHoldingBall(state, owner)) {
    for (const opp of state.players) {
      if (opp.team === owner.team || opp.sentOff) continue;
      const dx = opp.x - owner.x;
      const dy = opp.y - owner.y;
      const d = Math.hypot(dx, dy);
      if (d < 1.85 && d > 0.001) {
        const push = 1.85 - d;
        opp.x = clamp(opp.x + (dx / d) * push, 0.8, state.pitch.width - 0.8);
        opp.y = clamp(opp.y + (dy / d) * push, 0.8, state.pitch.height - 0.8);
        if (opp.isSliding) {
          opp.isSliding = false;
          opp.stunTimer = Math.max(opp.stunTimer, 0.35);
          addCallout(state, opp.x, opp.y - 1.1, '门将抱球不可抢断', '#7dd3fc', 0.95);
        }
      }
    }
    ball.x = owner.x + Math.cos(owner.facing) * 0.44;
    ball.y = owner.y + Math.sin(owner.facing) * 0.44;
    ball.z = 0.55;
    ball.vx = owner.vx;
    ball.vy = owner.vy;
    ball.vz = 0;
    ball.spin = 0;
    return;
  }

  // 2. Passive defensive + PHYSICAL BODY DUEL (strength推力 + physique体格抗倒 + heightCm!)
  const ownerPowerScore =
    od.strength * 0.58 + od.physique * 0.42 + ((owner.profile.heightCm ?? 176) - 172) * 0.1;
  for (const opp of state.players) {
    if (opp.team === owner.team || opp.sentOff || opp.stunTimer > 0) continue;
    const d = Math.hypot(opp.x - owner.x, opp.y - owner.y);
    if (d < 1.32 && opp.role !== 'GK') {
      const opd = opp.profile.detailed;
      const oppPowerScore =
        opd.strength * 0.58 + opd.physique * 0.42 + ((opp.profile.heightCm ?? 176) - 172) * 0.1;
      const physDiff = oppPowerScore - ownerPowerScore;

      if (opp.isSliding) {
        // Slide tackle collision governed by tackling!
        const tack = opd.tackling;
        const winChance = clamp(0.48 + (tack - dri) * 0.025, 0.16, 0.9);
        if (Math.random() < winChance) {
          setBallOwner(state, opp);
          owner.stunTimer = 0.55;
          opp.tacklesWon++;
          state.stats[opp.team].tacklesWon++;
          addCallout(state, opp.x, opp.y - 1.1, '关键铲断!', '#4ade80', 1.0);
          return;
        } else {
          const cleanDiscount = (tack / 30) * 0.16;
          const slideFoulProb = clamp(
            0.24 + (state.referee.foulStrictness / 10) * 0.56 - cleanDiscount,
            0.18,
            0.9
          );
          if (Math.random() < slideFoulProb) {
            opp.isSliding = false;
            attemptTacticalFoul(state, opp, true);
            return;
          }
          opp.stunTimer = 0.7;
          addCallout(state, opp.x, opp.y - 1.1, '铲空了!', '#f87171', 1.0);
        }
      } else if (physDiff >= 6.5 && Math.random() < 0.08) {
        const pushAng = Math.atan2(owner.y - opp.y, owner.x - opp.x);
        owner.x = clamp(owner.x + Math.cos(pushAng) * 1.15, 1, state.pitch.width - 1);
        owner.y = clamp(owner.y + Math.sin(pushAng) * 1.15, 1, state.pitch.height - 1);
        owner.stunTimer = 0.42;
        setBallOwner(state, opp);
        opp.tacklesWon++;
        state.stats[opp.team].tacklesWon++;
        sfx.playTackle();
        addCallout(state, opp.x, opp.y - 1.2, '卡位扛开', '#4ade80', 1.05);
        return;
      } else if (physDiff <= -6.5 && speed > 2.8 && Math.random() < 0.085) {
        const pushAng = Math.atan2(opp.y - owner.y, opp.x - owner.x);
        opp.x = clamp(opp.x + Math.cos(pushAng) * 1.2, 1, state.pitch.width - 1);
        opp.y = clamp(opp.y + Math.sin(pushAng) * 1.2, 1, state.pitch.height - 1);
        opp.stunTimer = 0.44;
        addCallout(state, owner.x, owner.y - 1.2, '护球顶开', '#fbbf24', 1.05);
      } else if (
        (hasTrait(opp, 'NO_DEFENSE') || opd.defending <= 7) &&
        (dri >= 13 || od.agility >= 15) &&
        speed > 3.6
      ) {
        opp.stunTimer = 0.52;
        state.stats[opp.team].defensiveErrors++;
        addCallout(state, opp.x, opp.y - 1.1, '一步过!', '#fb923c', 1.0);
      } else if (opd.tackling * 0.6 + opd.defending * 0.4 >= dri + 8 && Math.random() < 0.08) {
        setBallOwner(state, opp);
        owner.stunTimer = 0.35;
        opp.tacklesWon++;
        state.stats[opp.team].tacklesWon++;
        sfx.playTackle();
        return;
      }
    }
  }

  // 3. Position ball nicely at owner's feet
  const leadDist = dri < 5 ? 1.15 : dri <= 15 ? 0.92 : 0.78;
  ball.x = owner.x + Math.cos(owner.facing) * leadDist;
  ball.y = owner.y + Math.sin(owner.facing) * leadDist;
  ball.z = 0;
  ball.vx = owner.vx;
  ball.vy = owner.vy;
  ball.vz = 0;
  ball.spin = 0;
}

function updateLooseBallAndReception(state: MatchState, dt: number) {
  const ball = state.ball;
  if (ball.ownerId !== null) return;

  // Apply spin curve
  if (Math.abs(ball.spin) > 0.01) {
    const spd = Math.hypot(ball.vx, ball.vy);
    if (spd > 2) {
      const nx = -ball.vy / spd;
      const ny = ball.vx / spd;
      ball.vx += nx * ball.spin * 6.5 * dt;
      ball.vy += ny * ball.spin * 6.5 * dt;
      ball.spin *= Math.pow(0.45, dt);
    }
  }

  // Move ball in 3D
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.z += ball.vz * dt;

  // Gravity & bounce
  const GRAVITY = 14.5;
  if (ball.z > 0 || ball.vz !== 0) {
    ball.vz -= GRAVITY * dt;
  }
  if (ball.z <= 0) {
    ball.z = 0;
    if (ball.vz < -1.8) {
      ball.vz = -ball.vz * 0.52;
      ball.vx *= 0.87;
      ball.vy *= 0.87;
    } else if (ball.vz < 0) {
      ball.vz = 0;
    }
  }

  // Realistic air & grass rolling friction!
  if (ball.z > 0.05) {
    const airFactor = Math.exp(-0.26 * dt);
    ball.vx *= airFactor;
    ball.vy *= airFactor;
  } else {
    const grassFactor = Math.exp(-0.78 * dt);
    ball.vx *= grassFactor;
    ball.vy *= grassFactor;
    const spd = Math.hypot(ball.vx, ball.vy);
    if (spd > 0.01) {
      const decel = Math.min(spd, 1.05 * dt);
      const scale = (spd - decel) / spd;
      ball.vx *= scale;
      ball.vy *= scale;
    }
  }

  if (ball.kickCooldown > 0) {
    ball.kickCooldown = Math.max(0, ball.kickCooldown - dt);
  }

  // Check player reception / headers / GK saves!
  const ballSpeed = Math.hypot(ball.vx, ball.vy);
  let candidates: { p: PlayerEntity; dist: number; reach: number }[] = [];

  for (const p of state.players) {
    if (p.sentOff || p.stunTimer > 0) continue;
    if (ball.kickCooldown > 0 && ball.lastTouchPlayerId === p.id) continue;
    const dist = Math.hypot(p.x - ball.x, p.y - ball.y);
    const heightBonus = ((p.profile.heightCm ?? 176) - 175) / 100; // -0.35 .. +0.35m (140..210cm)
    const pd = p.profile.detailed;
    let reach: number;
    if (p.role === 'GK') {
      const isCloseOrOneOnOneShot =
        ball.shotByTeam !== null &&
        ball.shotByTeam !== p.team &&
        (Boolean(ball.shotWasOneOnOne) || ball.shotOriginDist <= 13);
      if (ball.shotByTeam && ball.shotByTeam !== p.team && ball.shotOriginDist > 17) {
        // Long shots remain strongly saveable
        reach = 1.92 + clamp(heightBonus * 0.9, -0.22, 0.42) + (pd.gkReflexes / 30) * 0.22;
      } else if (isCloseOrOneOnOneShot) {
        // Tight realistic reach on close-range / 1v1 shots so well-placed corners beat the keeper!
        reach = 1.04 + clamp(heightBonus * 0.55, -0.15, 0.22) + (pd.gkReflexes / 30) * 0.14;
      } else {
        reach = 1.38 + clamp(heightBonus * 0.75, -0.2, 0.32) + (pd.gkReflexes / 30) * 0.18;
      }
    } else {
      reach = 1.08 + clamp(heightBonus * 0.25, -0.1, 0.14);
    }
    const maxHeight =
      p.role === 'GK'
        ? 2.1 + heightBonus * 1.25 + (pd.gkAerial / 30) * 0.58
        : 1.66 + heightBonus * 1.25 + (pd.heading / 30) * 0.62;

    if (dist <= reach && ball.z <= maxHeight) {
      candidates.push({ p, dist, reach });
    }
  }

  if (candidates.length === 0) return;

  // Aerial duel or closest player wins touch (heading + heightCm 140..210 + strength!)
  candidates.sort((a, b) => {
    if (ball.z > 0.65) {
      const da = a.p.profile.detailed;
      const db = b.p.profile.detailed;
      const airA = a.p.role === 'GK' ? da.gkAerial : da.heading;
      const airB = b.p.role === 'GK' ? db.gkAerial : db.heading;
      const scoreA =
        airA * 0.14 +
        ((a.p.profile.heightCm ?? 176) - 175) * 0.065 +
        da.strength * 0.045 -
        a.dist +
        (hasTrait(a.p, 'AERIAL_TOWER') ? 1.4 : 0);
      const scoreB =
        airB * 0.14 +
        ((b.p.profile.heightCm ?? 176) - 175) * 0.065 +
        db.strength * 0.045 -
        b.dist +
        (hasTrait(b.p, 'AERIAL_TOWER') ? 1.4 : 0);
      return scoreB - scoreA;
    }
    return a.dist - b.dist;
  });

  const winner = candidates[0].p;
  const wd = winner.profile.detailed;
  const ovr = winner.profile.ovr;
  const isAerial = ball.z > 0.58 || ball.isHighPass;

  // ========= REAL OFFSIDE ENFORCEMENT (affected by Referee accuracy & bias!) =========
  if (
    ball.offsideTeam === winner.team &&
    ball.offsidePlayerIds.includes(winner.id)
  ) {
    const ref = state.referee;
    const baseSpotProb = clamp(0.45 + (ref.accuracy / 10) * 0.55, 0.45, 1.0);
    const biasAdj = ref.bias === winner.team ? -0.18 : ref.bias !== 'neutral' ? 0.12 : 0;
    if (Math.random() > clamp(baseSpotProb + biasAdj, 0.35, 1.0)) {
      // Blind/biased ref missed the offside!
      addCallout(state, winner.x, winner.y - 1.3, `裁判【${ref.name}】漏判越位?!`, '#a78bfa', 1.4);
      addCommentary(
        state,
        `争议判罚！${winner.profile.name} 疑似越位，但裁判【${ref.name}】竟然没举旗！`,
        'highlight'
      );
      ball.offsideTeam = null;
      ball.offsideLineX = null;
      ball.offsidePlayerIds = [];
    } else {
      const lineX = ball.offsideLineX ?? winner.x;
      const oppTeam: 'home' | 'away' = winner.team === 'home' ? 'away' : 'home';
      state.stats[winner.team].offsides++;
      state.offsideFlash = {
        lineX,
        playerX: winner.x,
        playerY: winner.y,
        playerName: winner.profile.name,
        team: winner.team,
        timer: 1.75,
      };
      addCallout(state, winner.x, winner.y - 1.3, '越位', '#facc15', 1.65);
      addCommentary(
        state,
        `主裁${ref.name}吹罚越位，${winner.profile.name}接球时处于越位位置，由对方主罚间接任意球。`,
        'highlight'
      );
      setBallOwner(state, null);
      ball.vx = 0;
      ball.vy = 0;
      ball.vz = 0;
      ball.offsideTeam = null;
      ball.offsidePlayerIds = [];
      state.phase = 'out_of_play';
      state.phaseTimer = 1.3;
      state.restartType = 'offside';
      state.restartTeam = oppTeam;
      state.restartX = clamp(winner.x, 4, state.pitch.width - 4);
      state.restartY = clamp(winner.y, 4, state.pitch.height - 4);
      sfx.playWhistle(true);
      return;
    }
  }

  // Clear pending offside flags once an opponent plays the ball or a legal onside teammate touches it
  ball.offsideTeam = null;
  ball.offsideLineX = null;
  ball.offsidePlayerIds = [];

  // ---- Goalkeeper Save Handling (gkReflexes / gkAerial / gkHandling + realistic 1v1 & corner placement!) ----
  if (winner.role === 'GK' && ballSpeed > 9 && ball.shotByTeam && ball.shotByTeam !== winner.team) {
    const saveStat = isAerial
      ? wd.gkAerial * 0.6 + wd.gkReflexes * 0.4
      : wd.gkReflexes * 0.65 + wd.gkPositioning * 0.35;
    const longShotBonus =
      ball.shotOriginDist > 16
        ? clamp((ball.shotOriginDist - 16) * 0.028, 0, 0.36)
        : 0;
    // Edge-of-reach penalty: shots placed wide of the keeper's body are much harder to stop than shots straight at chest!
    const gkReach = Math.max(0.65, candidates[0].reach);
    const edgeRatio = clamp(candidates[0].dist / gkReach, 0, 1);
    const edgePenalty = Math.pow(edgeRatio, 1.35) * 0.34;

    // Close-range reaction penalty (<14m gives keeper very little time to react)
    const closePenalty =
      ball.shotOriginDist < 14 ? clamp((14 - ball.shotOriginDist) / 14, 0, 1) * 0.34 : 0;

    // Clear 1v1 breakaway finishing advantage (rookies still miss/kick at keeper; skilled finishers bury 1v1s!)
    const shooter = getPlayerById(state, ball.lastTouchPlayerId);
    let oneOnOnePenalty = 0;
    if (ball.shotWasOneOnOne) {
      const finishStat = shooter
        ? shooter.profile.detailed.shotAccuracy * 0.6 + shooter.profile.detailed.composure * 0.4
        : 15;
      oneOnOnePenalty = 0.12 + clamp((finishStat - 8) / 22, 0, 1) * 0.16;
    }

    let saveProb =
      0.28 +
      (saveStat / 30) * 0.56 +
      longShotBonus -
      clamp((ballSpeed - 20) * 0.018, 0, 0.24) -
      edgePenalty -
      closePenalty -
      oneOnOnePenalty;
    if (ovr < 5 || wd.gkReflexes < 5) saveProb -= 0.32;
    if (isAerial && (hasTrait(winner, 'NO_AERIAL') || wd.gkAerial <= 7)) saveProb -= 0.36;
    saveProb = clamp(saveProb, 0.06, 0.94);

    if (Math.random() < saveProb) {
      state.stats[ball.shotByTeam].shotsOnTarget++;
      // Handling check: high gkHandling catches cleanly; low gkHandling drops butter-fingers rebound!
      const catchProb = clamp(0.2 + (wd.gkHandling / 30) * 0.75 - Math.max(0, ballSpeed - 20) * 0.04, 0.05, 0.92);
      if (Math.random() < catchProb) {
        setBallOwner(state, winner);
        winner.saves++;
        winner.aiDecisionTimer = 0.85;
        addCallout(state, winner.x, winner.y - 1.3, '稳稳抱住!', '#4ade80', 1.1);
        sfx.playKick(0.3, false);
      } else if (wd.gkHandling <= 10 && Math.random() < 0.52) {
        // Classic campus butter-fingers spill right in front of goal!
        const dir = getAttackDir(state, winner.team);
        const spillAng = (dir === 1 ? 0 : Math.PI) + randRange(-0.55, 0.55);
        ball.vx = Math.cos(spillAng) * randRange(3.2, 5.8);
        ball.vy = Math.sin(spillAng) * randRange(3.2, 5.8);
        ball.vz = randRange(1.0, 2.2);
        ball.lastTouchTeam = winner.team;
        ball.lastTouchPlayerId = winner.id;
        ball.shotByTeam = null;
        ball.kickCooldown = 0.32;
        winner.stunTimer = 0.35;
        winner.blunders++;
        state.stats[winner.team].blunders++;
        addCallout(state, winner.x, winner.y - 1.3, '黄油手脱手!', '#f87171', 1.25);
        sfx.playBlunder();
        addCommentary(state, `门将${winner.profile.name}(手型${wd.gkHandling})扑球脱手，门前险象环生！`, 'blunder');
      } else {
        // Parry / punch away
        winner.saves++;
        const dir = getAttackDir(state, winner.team);
        const parryAng = (dir === 1 ? 0 : Math.PI) + randRange(-0.85, 0.85);
        ball.vx = Math.cos(parryAng) * randRange(9, 14);
        ball.vy = Math.sin(parryAng) * randRange(9, 14);
        ball.vz = randRange(2.5, 5.0);
        ball.lastTouchTeam = winner.team;
        ball.lastTouchPlayerId = winner.id;
        ball.shotByTeam = null;
        ball.kickCooldown = 0.25;
        addCallout(state, winner.x, winner.y - 1.3, '神扑解围!', '#38bdf8', 1.2);
        sfx.playKick(0.65, false);
        addCommentary(state, `门将${winner.profile.name}飞身将球扑出！`, 'highlight');
        addMatchEvent(state, winner.team, 'save', winner.profile.name, winner.profile.number, '飞身扑救');
      }
    } else {
      winner.stunTimer = 0.5;
      ball.kickCooldown = 0.22;
      if (isAerial && (hasTrait(winner, 'NO_AERIAL') || wd.gkAerial <= 7)) {
        state.stats[winner.team].aerialWhiffs++;
        addCallout(state, winner.x, winner.y - 1.3, '高球摘空了!', '#f87171', 1.2);
      } else if (ovr < 5 || wd.gkHandling <= 6) {
        addCallout(state, winner.x, winner.y - 1.3, '黄油手漏进!', '#f87171', 1.2);
      }
    }
    return;
  }

  // ---- Aerial Reception / Header / 停高空球 & 头球争顶 ----
  if (isAerial) {
    const airTouchStat = winner.role === 'GK' ? wd.gkAerial : wd.firstTouchAir;
    const headStat = winner.role === 'GK' ? wd.gkAerial : wd.heading;
    if (hasTrait(winner, 'NO_AERIAL') || airTouchStat <= 7 || headStat <= 7 || ovr < 5) {
      const worstAir = Math.min(airTouchStat, headStat);
      const whiffProb = ovr < 5 || worstAir <= 4 ? 0.8 : 0.62;
      if (Math.random() < whiffProb) {
        const wildAng = Math.random() * Math.PI * 2;
        ball.vx = Math.cos(wildAng) * randRange(4.5, 9.5);
        ball.vy = Math.sin(wildAng) * randRange(4.5, 9.5);
        ball.vz = randRange(3.2, 6.2);
        ball.isHighPass = false;
        ball.kickCooldown = 0.28;
        ball.lastTouchTeam = winner.team;
        ball.lastTouchPlayerId = winner.id;
        winner.stunTimer = 0.38;
        winner.blunders++;
        state.stats[winner.team].aerialWhiffs++;
        state.stats[winner.team].blunders++;
        const tags = headStat <= 7 ? ['闭眼冒顶!', '头球顶呲!'] : ['高球停飞!', '不会停高球!'];
        addCallout(
          state,
          winner.x,
          winner.y - 1.2,
          tags[Math.floor(Math.random() * tags.length)],
          '#fb923c',
          1.3
        );
        sfx.playBlunder();
        if (Math.random() < 0.48) {
          addCommentary(
            state,
            `${winner.profile.name}(停高球${airTouchStat}/头球${headStat})面对高空球直接冒顶停飞！`,
            'blunder'
          );
        }
        return;
      }
    }

    // Header on goal if attacking inside box and ball is high!
    const dir = getAttackDir(state, winner.team);
    const goalX = dir === 1 ? state.pitch.width : 0;
    const goalY = state.pitch.height / 2;
    const distToGoal = Math.hypot(goalX - winner.x, goalY - winner.y);
    if (ball.z > 0.95 && distToGoal < 16 && winner.role !== 'GK' && headStat >= 13) {
      const aimAng = Math.atan2(goalY + randRange(-2.2, 2.2) - winner.y, goalX - winner.x);
      const err = randRange(-0.18, 0.18) * (1 - headStat / 34);
      const headerSpd = 15 + (headStat / 30) * 10 + (wd.strength / 30) * 3.5 + (hasTrait(winner, 'AERIAL_TOWER') ? 3.5 : 0);
      ball.vx = Math.cos(aimAng + err) * headerSpd;
      ball.vy = Math.sin(aimAng + err) * headerSpd;
      ball.vz = randRange(0.4, 2.2);
      ball.isHighPass = false;
      ball.shotByTeam = winner.team;
      ball.lastTouchTeam = winner.team;
      ball.lastTouchPlayerId = winner.id;
      ball.kickCooldown = 0.25;
      state.stats[winner.team].shots++;
      addCallout(
        state,
        winner.x,
        winner.y - 1.3,
        hasTrait(winner, 'AERIAL_TOWER') || headStat >= 24 ? '空霸暴扣头球!' : '头球攻门!',
        '#fbbf24',
        1.25
      );
      sfx.playKick(0.85, true);
      return;
    }
  }

  // ---- First-Touch Control (停地面球 firstTouchGround vs 停高空球 firstTouchAir + 高压冷静 composure!) ----
  const prevTouchTeam = ball.lastTouchTeam;
  const prevTouchPlayer = getPlayerById(state, ball.lastTouchPlayerId);

  if (winner.role !== 'GK' && ballSpeed > 3.5) {
    const touchStat = isAerial ? wd.firstTouchAir : wd.firstTouchGround;
    const speedFactor = clamp((ballSpeed - 6.5) / 15.5, 0, 1.25);
    const isBouncing = ball.z > 0.22 || Math.abs(ball.vz) > 1.1;
    const bounceBonus = isBouncing ? 0.18 : 0;
    const sprintBonus = winner.isSprinting ? 0.11 : 0;
    const underClosePress = isUnderHeavyPressure(state, winner, 2.7);
    const composureRisk = underClosePress && wd.composure < 15 ? ((15 - wd.composure) / 15) * 0.16 : 0;
    const pressBonus = (underClosePress ? 0.1 : 0) + composureRisk;

    let trapFailProb = 0;
    let heavySpeedMin = 4.0;
    let heavySpeedMax = 6.8;
    let failTexts: string[] = ['停大了!', '没停稳!'];
    let failColor = '#fbbf24';
    let isMajorBlunder = false;

    if (ovr < 5 || touchStat < 5) {
      trapFailProb = clamp(0.56 + speedFactor * 0.24 + bounceBonus + pressBonus, 0.56, 0.9);
      heavySpeedMin = 5.8;
      heavySpeedMax = 9.8;
      failTexts = isAerial ? ['高球停飞!', '小腿停球三米!'] : ['停球三米远!', '停呲了!', '停飞了!'];
      failColor = '#f87171';
      isMajorBlunder = true;
    } else if (touchStat <= 15) {
      const amateurRisk = ((15 - touchStat) / 10) * 0.2;
      if (ballSpeed > 7.0 || isBouncing || underClosePress || winner.isSprinting) {
        trapFailProb = clamp(
          0.05 + amateurRisk + speedFactor * 0.18 + bounceBonus + sprintBonus + pressBonus,
          0.04,
          0.56
        );
      }
      heavySpeedMin = 4.4;
      heavySpeedMax = 7.6;
      failTexts = underClosePress && wd.composure <= 8 ? ['一慌停大了!', '停球失误!'] : ['停大了!', '停球失误!', '没停稳!'];
      failColor = '#fb923c';
      isMajorBlunder = trapFailProb > 0.32;
    } else if (touchStat <= 25) {
      if (ballSpeed > 12.5 || isBouncing || (winner.isSprinting && underClosePress)) {
        const skilledRisk = ((25 - touchStat) / 10) * 0.06;
        trapFailProb = clamp(
          skilledRisk + Math.max(0, speedFactor - 0.42) * 0.15 + bounceBonus * 0.55 + (sprintBonus + pressBonus) * 0.5,
          0,
          0.22
        );
      }
      heavySpeedMin = 3.2;
      heavySpeedMax = 5.4;
      failTexts = ['停略大!', '卸球稍重!'];
      failColor = '#fde047';
    } else {
      if (ballSpeed > 20.5 && (isBouncing || underClosePress)) {
        trapFailProb = 0.05;
        heavySpeedMin = 2.6;
        heavySpeedMax = 4.0;
        failTexts = ['磕了一下!'];
        failColor = '#fde047';
      }
    }

    if (trapFailProb > 0 && Math.random() < trapFailProb) {
      if (isMajorBlunder && (ovr < 5 || (winner.profile.signatureBlunder && winner.profile.signatureBlunder !== 'random'))) {
        triggerSignatureBlunder(state, winner, 'trap');
        return;
      }
      const baseAng =
        Math.hypot(winner.vx, winner.vy) > 1.2
          ? Math.atan2(winner.vy, winner.vx)
          : Math.atan2(ball.vy, ball.vx);
      const scatter = isMajorBlunder ? randRange(-0.95, 0.95) : randRange(-0.55, 0.55);
      const bounceAng = baseAng + scatter;
      ball.vx = Math.cos(bounceAng) * randRange(heavySpeedMin, heavySpeedMax);
      ball.vy = Math.sin(bounceAng) * randRange(heavySpeedMin, heavySpeedMax);
      ball.vz = isMajorBlunder ? randRange(1.0, 2.5) : randRange(0.3, 1.2);
      ball.lastTouchTeam = winner.team;
      ball.lastTouchPlayerId = winner.id;
      ball.kickCooldown = 0.28;
      winner.stunTimer = isMajorBlunder ? 0.3 : 0.18;
      if (isMajorBlunder) {
        winner.blunders++;
        state.stats[winner.team].blunders++;
      }
      const msg = failTexts[Math.floor(Math.random() * failTexts.length)];
      addCallout(state, winner.x, winner.y - 1.2, msg, failColor, 1.15);
      sfx.playBlunder();
      if (isMajorBlunder && Math.random() < 0.25) {
        addCommentary(
          state,
          `${winner.profile.name}(${isAerial ? '停高球' : '停地面球'}${touchStat})${msg}球直接弹出了控制范围！`,
          'blunder'
        );
      }
      return;
    }
  }

  // Successful ball control!
  if (prevTouchTeam === winner.team && prevTouchPlayer && prevTouchPlayer.id !== winner.id) {
    state.stats[winner.team].passesCompleted++;
    prevTouchPlayer.passesCompleted++;
  }
  setBallOwner(state, winner);
  sfx.playKick(0.18, false);
}

function checkBoundsAndGoals(state: MatchState) {
  // Never re-trigger out-of-bounds while ball is locked for a set piece or throw-in on the touchline!
  if (state.setPieceLock) return;
  const ball = state.ball;
  const { width, height, goalWidth, goalHeight } = state.pitch;
  const cy = height / 2;
  const inGoalY = Math.abs(ball.y - cy) < goalWidth / 2 - 0.12;

  // Goalpost collision check
  const nearLeftLine = ball.x <= 0.25 && ball.x >= -0.6;
  const nearRightLine = ball.x >= width - 0.25 && ball.x <= width + 0.6;
  if (
    (nearLeftLine || nearRightLine) &&
    ball.z <= goalHeight + 0.25 &&
    Math.abs(Math.abs(ball.y - cy) - goalWidth / 2) < 0.38 &&
    ball.ownerId === null
  ) {
    ball.vx = -ball.vx * 0.65;
    ball.vy = ball.vy * 0.7 + randRange(-3, 3);
    ball.x = nearLeftLine ? 0.45 : width - 0.45;
    sfx.playPostHit();
    state.screenShake = 0.35;
    addCallout(state, ball.x, ball.y - 1.2, '咣当！门柱!', '#fbbf24', 1.4);
    addCommentary(state, '咣当一声！皮球重重砸在门柱上弹了出来！', 'highlight');
    const postShooter = getPlayerById(state, ball.lastTouchPlayerId);
    if (postShooter) {
      addMatchEvent(state, postShooter.team, 'woodwork', postShooter.profile.name, postShooter.profile.number, '击中门柱');
    }
    return;
  }

  // Check Goal scored at Left (x < 0) or Right (x > width)
  if ((ball.x < -0.25 || ball.x > width + 0.25) && inGoalY && ball.z <= goalHeight) {
    const homeAttackDir = getAttackDir(state, 'home');
    const scoringTeam: 'home' | 'away' =
      (ball.x > width && homeAttackDir === 1) || (ball.x < 0 && homeAttackDir === -1)
        ? 'home'
        : 'away';

    if (scoringTeam === 'home') {
      state.homeScore++;
      state.stats.home.goals++;
      state.stats.home.shotsOnTarget++;
    } else {
      state.awayScore++;
      state.stats.away.goals++;
      state.stats.away.shotsOnTarget++;
    }

    const scorer = getPlayerById(state, ball.lastTouchPlayerId);
    const isOwnGoal = Boolean(scorer && scorer.team !== scoringTeam);
    if (scorer && !isOwnGoal) {
      scorer.goals++;
    }
    const assister =
      !isOwnGoal && ball.prevPasserId && ball.prevPasserId !== scorer?.id
        ? getPlayerById(state, ball.prevPasserId)
        : null;
    const validAssister = assister && assister.team === scoringTeam ? assister : null;
    if (validAssister) {
      validAssister.assists++;
    }

    const minute = getMatchMinute(state);
    const scorerLabel = scorer ? getPlayerDisplayName(state, scorer) : '未知球员';
    const scorerName =
      scorer && !isOwnGoal
        ? scorerLabel
        : scorer && isOwnGoal
        ? `${scorerLabel}(乌龙)`
        : '未知球员';
    const isScorerBlackBox = isPickupBlackBoxPlayer(state, scorer);

    state.lastGoalInfo = {
      scorerName,
      scorerNumber: scorer?.profile.number ?? 9,
      scorerOvr: isScorerBlackBox ? 0 : (scorer?.profile.ovr ?? 15),
      team: scoringTeam,
      minute,
      isHeader: ball.z > 0.85,
    };

    const goalDetails: string[] = [];
    if (isOwnGoal) goalDetails.push('乌龙球');
    else if (ball.z > 0.85) goalDetails.push('头球');
    if (validAssister) goalDetails.push(`助攻：${getPlayerDisplayName(state, validAssister)}`);
    addMatchEvent(
      state,
      scoringTeam,
      'goal',
      scorerLabel,
      scorer?.profile.number ?? 9,
      goalDetails.join(' · ') || `${state.homeScore}:${state.awayScore}`
    );

    const teamName = getTeamById(
      scoringTeam === 'home' ? state.config.homeTeamId : state.config.awayTeamId
    ).shortName;

    const tierTag = isScorerBlackBox
      ? ''
      : scorer && scorer.profile.ovr >= 26
      ? '【区市大腿降维打击】'
      : scorer && scorer.profile.ovr < 5
      ? '【天啊！菜鸟居然蒙进了！】'
      : '';

    addCommentary(
      state,
      `球进了！！${tierTag}${teamName} ${scorerName} 破门得分！比分 ${state.homeScore}:${state.awayScore}`,
      'goal'
    );

    state.phase = 'goal_celebration';
    state.phaseTimer = 2.4;
    state.restartTeam = scoringTeam === 'home' ? 'away' : 'home';
    state.screenShake = 0.5;
    setBallOwner(state, null);
    ball.vx *= 0.25;
    ball.vy *= 0.25;
    sfx.playGoalCheer();
    sfx.playWhistle(true);
    return;
  }

  // Out of play: Touchlines (top / bottom) -> Throw-in
  if (ball.y < -0.2 || ball.y > height + 0.2) {
    const restartTeam: 'home' | 'away' =
      ball.lastTouchTeam === 'home' ? 'away' : 'home';
    state.phase = 'out_of_play';
    state.phaseTimer = 0.85;
    state.restartType = 'throw_in';
    state.restartTeam = restartTeam;
    state.restartX = clamp(ball.x, 2, width - 2);
    state.restartY = ball.y < 0 ? 0.35 : height - 0.35;
    setBallOwner(state, null);
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.shotByTeam = null;
    ball.shotWasOneOnOne = false;
    sfx.playWhistle(false);
    return;
  }

  // Out of play: Goal lines (left / right, missed goal or over crossbar)
  if (ball.x < -0.2 || ball.x > width + 0.2) {
    if (inGoalY && ball.z > goalHeight) {
      addCallout(state, clamp(ball.x, 1, width - 1), cy, '高出横梁!', '#94a3b8', 1.2);
    }
    const homeDir = getAttackDir(state, 'home');
    // Which team defends this goal line?
    const defendingTeam: 'home' | 'away' =
      (ball.x < 0 && homeDir === 1) || (ball.x > width && homeDir === -1)
        ? 'home'
        : 'away';
    const attackingTeam: 'home' | 'away' = defendingTeam === 'home' ? 'away' : 'home';

    setBallOwner(state, null);
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    state.phase = 'out_of_play';
    state.phaseTimer = 0.9;

    if (ball.lastTouchTeam === defendingTeam) {
      // Corner kick!
      state.restartType = 'corner';
      state.restartTeam = attackingTeam;
      state.restartX = ball.x < 0 ? 1.2 : width - 1.2;
      state.restartY = ball.y < cy ? 1.2 : height - 1.2;
      addCommentary(
        state,
        `${getTeamById(attackingTeam === 'home' ? state.config.homeTeamId : state.config.awayTeamId).shortName}获得角球机会！`,
        'info'
      );
    } else {
      // Goal kick
      state.restartType = 'goal_kick';
      state.restartTeam = defendingTeam;
      state.restartX = ball.x < 0 ? 5.2 : width - 5.2;
      state.restartY = cy;
    }
    sfx.playWhistle(false);
  }
}

function executeRestart(state: MatchState) {
  const ball = state.ball;
  ball.x = state.restartX;
  ball.y = state.restartY;
  ball.z = 0;
  ball.vx = 0;
  ball.vy = 0;
  ball.vz = 0;
  ball.isHighPass = false;
  ball.intendedReceiverId = null;
  ball.offsideTeam = null;
  ball.offsideLineX = null;
  ball.offsidePlayerIds = [];
  // Laws of the Game: no offside directly from throw-in, corner kick, or goal kick!
  state.nextKickOffsideExempt =
    state.restartType === 'throw_in' ||
    state.restartType === 'corner' ||
    state.restartType === 'goal_kick';

  const team = state.restartTeam;
  let taker: PlayerEntity | null = null;
  if (state.restartType === 'goal_kick') {
    taker = state.players.find((p) => p.team === team && p.role === 'GK') ?? null;
  } else if (
    state.restartType === 'free_kick' ||
    state.restartType === 'offside' ||
    state.restartType === 'corner'
  ) {
    // Pick best set-piece specialist by default (player can freely switch to any teammate!)
    const candidates = getSetPieceCandidatesForTeam(state, team);
    taker = candidates[0] ?? findClosestPlayer(state, team, state.restartX, state.restartY, true);
  } else {
    taker = findClosestPlayer(state, team, state.restartX, state.restartY, true);
  }

  if (taker) {
    const atkDir = getAttackDir(state, team);
    if (state.restartType === 'throw_in') {
      const isTopEdge = state.restartY < state.pitch.height / 2;
      taker.facing = isTopEdge ? Math.PI / 2 : -Math.PI / 2;
      taker.x = state.restartX;
      taker.y = isTopEdge ? -0.35 : state.pitch.height + 0.35;
      ball.z = 1.85;
    } else {
      taker.facing = atkDir === 1 ? 0 : Math.PI;
      taker.x = state.restartX - Math.cos(taker.facing) * 0.85;
      taker.y = state.restartY - Math.sin(taker.facing) * 0.85;
    }
    taker.vx = 0;
    taker.vy = 0;
    taker.stunTimer = 0;
    setBallOwner(state, taker);

    if (state.restartType === 'goal_kick') {
      // FIFA Law 16 (2019+): Teammates MAY enter own penalty box to receive short goal kicks,
      // while opponents MUST stay outside the penalty box!
      const ownGoalX = atkDir === 1 ? 0 : state.pitch.width;
      const midY = state.pitch.height / 2;
      const penL = state.pitch.penaltyLength;
      const penHalfW = state.pitch.penaltyWidth / 2;

      const mates = state.players
        .filter((p) => p.team === team && !p.sentOff && p.id !== taker!.id && p.role !== 'GK')
        .sort((a, b) => {
          const score = (pl: PlayerEntity) =>
            (pl.role === 'DEF' ? 0 : pl.role === 'MID' ? 10 : 20) +
            Math.abs(pl.homeX - ownGoalX) * 0.1;
          return score(a) - score(b);
        });

      // Position two defenders inside the penalty box (left & right options) + one pivot outside arc
      const boxSpots: Array<[number, number]> = [
        [ownGoalX + atkDir * (penL * 0.64), midY - penHalfW * 0.56],
        [ownGoalX + atkDir * (penL * 0.64), midY + penHalfW * 0.56],
        [ownGoalX + atkDir * (penL + 3.2), midY],
      ];
      for (let i = 0; i < Math.min(boxSpots.length, mates.length); i++) {
        mates[i].x = clamp(boxSpots[i][0], 2, state.pitch.width - 2);
        mates[i].y = clamp(boxSpots[i][1], 2, state.pitch.height - 2);
        mates[i].vx = 0;
        mates[i].vy = 0;
        mates[i].facing = Math.atan2(state.restartY - mates[i].y, state.restartX - mates[i].x);
      }

      // Push all opponents strictly outside the defending penalty box
      for (const opp of state.players) {
        if (opp.team === team || opp.sentOff) continue;
        if (isInsideDefendingPenaltyBox(state, team, opp.x, opp.y)) {
          opp.x = clamp(ownGoalX + atkDir * (penL + 1.8), 2, state.pitch.width - 2);
        }
      }
    } else if (state.restartType === 'throw_in') {
      // FIFA Law 15: Opponents must stand at least 2m from throw-in spot; bring 2 nearby teammates into throw range!
      const isTopEdge = state.restartY < state.pitch.height / 2;
      const inDir = isTopEdge ? 1 : -1;
      for (const opp of state.players) {
        if (opp.team === team || opp.sentOff) continue;
        const d = Math.hypot(opp.x - state.restartX, opp.y - state.restartY);
        if (d < 2.6) {
          const ang = Math.atan2(opp.y - state.restartY || inDir, opp.x - state.restartX);
          opp.x = clamp(state.restartX + Math.cos(ang) * 2.8, 2, state.pitch.width - 2);
          opp.y = clamp(state.restartY + Math.sin(ang) * 2.8, 2.2, state.pitch.height - 2.2);
        }
      }
      const nearMates = state.players
        .filter((m) => m.team === team && !m.sentOff && m.id !== taker!.id && m.role !== 'GK')
        .sort((a, b) => Math.hypot(a.x - state.restartX, a.y - state.restartY) - Math.hypot(b.x - state.restartX, b.y - state.restartY));
      const throwSpots: Array<[number, number]> = [
        [clamp(state.restartX + atkDir * 7.5, 4, state.pitch.width - 4), clamp(state.restartY + inDir * 6.5, 3, state.pitch.height - 3)],
        [clamp(state.restartX - atkDir * 4.5, 4, state.pitch.width - 4), clamp(state.restartY + inDir * 10.5, 3, state.pitch.height - 3)],
      ];
      for (let i = 0; i < Math.min(2, nearMates.length); i++) {
        if (Math.hypot(nearMates[i].x - state.restartX, nearMates[i].y - state.restartY) > 13) {
          nearMates[i].x = throwSpots[i][0];
          nearMates[i].y = throwSpots[i][1];
          nearMates[i].vx = 0;
          nearMates[i].vy = 0;
        }
      }
    } else {
      // Push nearby opponents 9.15m (or 7m in 8v8) away for clean free kick / set piece!
      const wallDist = state.config.mode === '11v11' ? 9.15 : 7.0;
      for (const opp of state.players) {
        if (opp.team === team || opp.sentOff) continue;
        const d = Math.hypot(opp.x - state.restartX, opp.y - state.restartY);
        if (d < wallDist) {
          const ang = Math.atan2(opp.y - state.restartY, opp.x - state.restartX);
          opp.x = clamp(state.restartX + Math.cos(ang) * (wallDist + 0.5), 2, state.pitch.width - 2);
          opp.y = clamp(state.restartY + Math.sin(ang) * (wallDist + 0.5), 2, state.pitch.height - 2);
        }
      }
    }

    // Lock set-piece taker so Direct Free Kick / Offside / Corner / Throw-in / Goal Kick CANNOT dribble directly!
    state.setPieceLock = {
      type: state.restartType,
      takerId: taker.id,
      spotX: state.restartX,
      spotY: state.restartY,
      aiTimer: 0.78,
    };
  }

  state.phase = 'playing';
}

function getSetPieceCandidatesForTeam(
  state: MatchState,
  team: 'home' | 'away',
  type?: RestartType
): PlayerEntity[] {
  return state.players
    .filter((p) => p.team === team && !p.sentOff && p.role !== 'GK')
    .sort((a, b) => {
      if (type === 'throw_in') {
        const throwScore = (p: PlayerEntity) =>
          p.profile.detailed.strength * 0.42 +
          p.profile.detailed.passAccuracy * 0.36 +
          p.profile.detailed.composure * 0.22;
        return throwScore(b) - throwScore(a);
      }
      const score = (p: PlayerEntity) =>
        p.profile.detailed.shotAccuracy * 0.4 +
        p.profile.detailed.curve * 0.34 +
        p.profile.detailed.passAccuracy * 0.26;
      return score(b) - score(a);
    });
}

/**
 * Returns selectable takers when the local human player is taking a free kick / corner / throw-in.
 */
export function getSelectableSetPieceTakers(state: MatchState): PlayerEntity[] {
  if (state.config.pickup?.enabled) return [];
  const sp = state.setPieceLock;
  if (!sp) return [];
  if (sp.type !== 'free_kick' && sp.type !== 'offside' && sp.type !== 'corner' && sp.type !== 'throw_in') {
    return [];
  }
  const taker = getPlayerById(state, sp.takerId);
  if (!taker) return [];
  const localCtrl = state.controllers.find((c) => c.id === state.localCtrlId);
  if (!localCtrl || localCtrl.team !== taker.team) return [];
  return getSetPieceCandidatesForTeam(state, taker.team, sp.type);
}

/**
 * Swaps the active free-kick / corner / throw-in taker to a chosen teammate (swapping positions cleanly).
 */
export function selectSetPieceTaker(state: MatchState, targetPlayerId: string): boolean {
  const sp = state.setPieceLock;
  if (!sp) return false;
  if (sp.type !== 'free_kick' && sp.type !== 'offside' && sp.type !== 'corner' && sp.type !== 'throw_in') {
    return false;
  }
  const oldTaker = getPlayerById(state, sp.takerId);
  const newTaker = getPlayerById(state, targetPlayerId);
  if (!oldTaker || !newTaker || newTaker.sentOff || newTaker.role === 'GK') return false;
  if (oldTaker.team !== newTaker.team || oldTaker.id === newTaker.id) return false;

  // Swap positions so old taker drops cleanly into field space and new taker steps up to the ball
  const prevX = clamp(newTaker.x, 1.5, state.pitch.width - 1.5);
  const prevY = clamp(newTaker.y, 1.5, state.pitch.height - 1.5);
  newTaker.x = oldTaker.x;
  newTaker.y = oldTaker.y;
  newTaker.facing = oldTaker.facing;
  newTaker.vx = 0;
  newTaker.vy = 0;
  newTaker.stunTimer = 0;

  oldTaker.x = prevX;
  oldTaker.y = prevY;
  oldTaker.vx = 0;
  oldTaker.vy = 0;

  sp.takerId = newTaker.id;
  setBallOwner(state, newTaker);
  if (sp.type === 'throw_in') {
    state.ball.z = 1.85;
  }
  syncLocalView(state);
  addCallout(
    state,
    newTaker.x,
    clamp(newTaker.y, 2, state.pitch.height - 2) - 1.3,
    `${sp.type === 'throw_in' ? '手抛主罚' : '主罚'}：${newTaker.profile.name}`,
    '#fde047',
    1.1
  );
  return true;
}

export function cycleSetPieceTaker(state: MatchState, step = 1): boolean {
  const list = getSelectableSetPieceTakers(state);
  if (list.length < 2 || !state.setPieceLock) return false;
  const curIdx = list.findIndex((p) => p.id === state.setPieceLock!.takerId);
  const nextIdx = ((curIdx < 0 ? 0 : curIdx) + step + list.length) % list.length;
  return selectSetPieceTaker(state, list[nextIdx].id);
}

/**
 * Advance the match. `input` is either a single local snapshot (single-player) or a map
 * of controllerId -> snapshot (LAN host simulating every human).
 */
export function stepMatch(
  state: MatchState,
  input: InputSnapshot | Record<string, InputSnapshot>,
  dt: number
) {
  let inputs: Record<string, InputSnapshot>;
  let pausePressed: boolean;
  if (typeof (input as InputSnapshot).moveX === 'number') {
    const single = input as InputSnapshot;
    inputs = {};
    const localId = state.localCtrlId ?? state.controllers[0]?.id;
    if (localId) inputs[localId] = single;
    pausePressed = single.pausePressed;
  } else {
    inputs = input as Record<string, InputSnapshot>;
    pausePressed = Object.values(inputs).some((i) => i.pausePressed);
  }
  stepMatchInner(state, inputs, pausePressed, dt);
  syncLocalView(state);
}

function stepMatchInner(
  state: MatchState,
  inputs: Record<string, InputSnapshot>,
  pausePressed: boolean,
  dt: number
) {
  if (pausePressed && state.phase !== 'halftime' && state.phase !== 'fulltime') {
    state.paused = !state.paused;
  }
  if (state.paused) return;

  const clampedDt = Math.min(dt, 0.05);

  // Decay screen shake, offside VAR flash & floating callouts
  if (state.screenShake > 0) {
    state.screenShake = Math.max(0, state.screenShake - clampedDt * 1.4);
  }
  if (state.offsideFlash) {
    state.offsideFlash.timer -= clampedDt;
    if (state.offsideFlash.timer <= 0) {
      state.offsideFlash = null;
    }
  }
  if (state.cardFlash) {
    state.cardFlash.timer -= clampedDt;
    if (state.cardFlash.timer <= 0) {
      state.cardFlash = null;
    }
  }
  for (let i = state.callouts.length - 1; i >= 0; i--) {
    state.callouts[i].life -= clampedDt;
    state.callouts[i].y -= clampedDt * 1.4;
    if (state.callouts[i].life <= 0) {
      state.callouts.splice(i, 1);
    }
  }

  // Smooth camera tracking (Pickup mode blends ball + locked player so you never lose yourself off-ball!)
  let targetCamX = state.ball.x;
  let targetCamY = state.ball.y;
  if (state.config.pickup?.enabled) {
    const me = getPlayerById(state, state.config.pickup.lockedPlayerId);
    if (me && !me.sentOff) {
      targetCamX = state.ball.x * 0.62 + me.x * 0.38;
      targetCamY = state.ball.y * 0.62 + me.y * 0.38;
    }
  }
  state.cameraX += (targetCamX - state.cameraX) * clamp(clampedDt * 5.5, 0, 1);
  state.cameraY += (targetCamY - state.cameraY) * clamp(clampedDt * 5.5, 0, 1);

  if (state.callPassTimer > 0) {
    state.callPassTimer = Math.max(0, state.callPassTimer - clampedDt);
    if (state.callPassTimer <= 0) state.callPassPlayerId = null;
  }

  // Handle non-playing phases
  if (state.phase === 'halftime' || state.phase === 'fulltime') {
    return;
  }

  if (state.phase === 'kickoff') {
    state.phaseTimer -= clampedDt;
    if (state.phaseTimer <= 0) {
      state.phase = 'playing';
      const taker = findClosestPlayer(
        state,
        state.restartTeam,
        state.pitch.width / 2,
        state.pitch.height / 2,
        true
      );
      if (taker) {
        setBallOwner(state, taker);
      }
      sfx.playWhistle(false);
    }
    return;
  }

  if (state.phase === 'goal_celebration') {
    state.phaseTimer -= clampedDt;
    // Let ball settle inside net
    state.ball.x += state.ball.vx * clampedDt;
    state.ball.y += state.ball.vy * clampedDt;
    state.ball.vx *= 0.9;
    state.ball.vy *= 0.9;
    if (state.phaseTimer <= 0) {
      setupKickoffPositions(state, state.restartTeam);
    }
    return;
  }

  if (state.phase === 'out_of_play') {
    state.phaseTimer -= clampedDt;
    if (state.phaseTimer <= 0) {
      executeRestart(state);
    }
    return;
  }

  // ========= INTERACTIVE PENALTY KICK PHASE =========
  if (state.phase === 'penalty' && state.penalty) {
    const pen = state.penalty;
    const taker = getPlayerById(state, pen.takerId);
    const gk = getPlayerById(state, pen.gkId);
    if (!taker || !gk) {
      state.penalty = null;
      state.phase = 'playing';
      return;
    }

    const gkIn = (pen.gkCtrlId && inputs[pen.gkCtrlId]) || NEUTRAL_INPUT;
    const tkIn = (pen.takerCtrlId && inputs[pen.takerCtrlId]) || NEUTRAL_INPUT;

    // Human GK chooses dive direction via W/S or Mouse Y relative to goal center
    if (pen.defendedByHuman) {
      if (gkIn.moveY < -0.25 || (gkIn.mouseActive && gkIn.mouseWorldY < pen.spotY - 1.2)) {
        pen.gkDiveDir = -1;
      } else if (gkIn.moveY > 0.25 || (gkIn.mouseActive && gkIn.mouseWorldY > pen.spotY + 1.2)) {
        pen.gkDiveDir = 1;
      } else if (Math.abs(gkIn.moveY) < 0.1 && gkIn.mouseActive && Math.abs(gkIn.mouseWorldY - pen.spotY) <= 1.2) {
        pen.gkDiveDir = 0;
      }
    }

    pen.timer -= clampedDt;
    const humanTriggered =
      pen.takenByHuman && (tkIn.shootJustPressed || tkIn.passJustPressed || tkIn.shootReleased || tkIn.passReleased);

    if (humanTriggered || pen.timer <= 0) {
      const gw = state.pitch.goalWidth;
      let aimY = pen.spotY;
      if (pen.takenByHuman && tkIn.mouseActive) {
        aimY = clamp(tkIn.mouseWorldY, pen.spotY - gw * 0.48, pen.spotY + gw * 0.48);
      } else if (pen.takenByHuman) {
        aimY = pen.spotY + tkIn.moveY * gw * 0.42;
      } else {
        // AI taker picks left, center, or right corner
        const pick = [-1, 0, 1][Math.floor(Math.random() * 3)];
        aimY = pen.spotY + pick * gw * randRange(0.3, 0.43);
      }

      // AI GK picks dive direction (gkPositioning + composure)
      if (!pen.defendedByHuman) {
        const gkd = gk.profile.detailed;
        const smartRead = ((gkd.gkPositioning * 0.65 + gkd.composure * 0.35) / 30) * 0.44;
        if (Math.random() < smartRead) {
          pen.gkDiveDir = aimY < pen.spotY - 0.8 ? -1 : aimY > pen.spotY + 0.8 ? 1 : 0;
        } else {
          pen.gkDiveDir = ([-1, 0, 1] as const)[Math.floor(Math.random() * 3)];
        }
      }

      // Launch GK dive! (agility + gkReflexes)
      const gkdDive = gk.profile.detailed;
      gk.vy = pen.gkDiveDir * (5.8 + ((gkdDive.agility * 0.5 + gkdDive.gkReflexes * 0.5) / 30) * 4.4);
      gk.vx = 0;

      // Strike penalty! (shotAccuracy + composure + shotPower)
      const td = taker.profile.detailed;
      const penSkill = td.shotAccuracy * 0.55 + td.composure * 0.45;
      const spread =
        penSkill < 6 ? randRange(-0.42, 0.42) : randRange(-0.08, 0.08) * (1 - penSkill / 34);
      const ang = Math.atan2(aimY - pen.spotY, pen.goalX - pen.spotX) + spread;
      const spd = 17.5 + (td.shotPower / 30) * 12.2;
      state.ball.x = pen.spotX;
      state.ball.y = pen.spotY;
      state.ball.z = 0;
      state.ball.vx = Math.cos(ang) * spd;
      state.ball.vy = Math.sin(ang) * spd;
      state.ball.vz = penSkill < 6 ? randRange(2.5, 6.0) : randRange(0.9, 2.4);
      state.ball.lastTouchTeam = taker.team;
      state.ball.lastTouchPlayerId = taker.id;
      state.ball.shotByTeam = taker.team;
      state.ball.shotOriginDist = state.pitch.penaltySpot;
      state.ball.kickCooldown = 0.16;
      state.stats[taker.team].shots++;
      sfx.playKick(0.95, true);

      state.penalty = null;
      state.phase = 'playing';
    }
    return;
  }

  // ========= ACTIVE PLAYING PHASE =========
  state.elapsedHalfSec += clampedDt;

  // Check Half-Time / Full-Time
  if (state.elapsedHalfSec >= state.config.halfDurationSec) {
    if (state.half === 1) {
      state.phase = 'halftime';
      addCommentary(
        state,
        `上半场结束！目前比分 ${state.homeScore} : ${state.awayScore}`,
        'info'
      );
      sfx.playWhistle(true);
      return;
    } else {
      state.phase = 'fulltime';
      addCommentary(
        state,
        `全场比赛结束！最终比分 ${state.homeScore} : ${state.awayScore}`,
        'info'
      );
      sfx.playWhistle(true);
      return;
    }
  }

  // Possession time stats
  const ballOwner = getPlayerById(state, state.ball.ownerId);
  if (ballOwner) {
    state.stats[ballOwner.team].possessionTime += clampedDt;
  }

  // Update on-pitch Referee jogging smoothly alongside play!
  {
    const refTargetX = clamp(state.ball.x * 0.82 + state.pitch.width * 0.09, 8, state.pitch.width - 8);
    const refOffsetY = state.ball.y > state.pitch.height * 0.5 ? -11 : 11;
    const refTargetY = clamp(state.ball.y + refOffsetY, 5, state.pitch.height - 5);
    const rdx = refTargetX - state.refX;
    const rdy = refTargetY - state.refY;
    const rDist = Math.hypot(rdx, rdy);
    if (rDist > 0.5) {
      const rSpd = Math.min(5.2, rDist * 2.2);
      state.refX += (rdx / rDist) * rSpd * clampedDt;
      state.refY += (rdy / rDist) * rSpd * clampedDt;
    }
  }

  // Decay active tactical quick-run command timers
  for (const side of ['home', 'away'] as const) {
    const tac = state.tactics[side];
    if (tac.activeCommandTimer > 0) {
      tac.activeCommandTimer = Math.max(0, tac.activeCommandTimer - clampedDt);
      if (tac.activeCommandTimer <= 0) {
        tac.activeCommand = null;
        tac.activeCommandTargetIds = [];
      }
    }
  }

  // Handle Set-Piece No-Dribble Lock (keep opponents back & let AI taker kick/throw cleanly!)
  if (state.setPieceLock) {
    const sp = state.setPieceLock;
    const taker = getPlayerById(state, sp.takerId);
    if (!taker || !taker.hasBall || taker.sentOff) {
      state.setPieceLock = null;
    } else {
      // Keep ball strictly on set-piece spot (or held overhead for throw-in) and keep opponents outside wall radius!
      if (sp.type === 'throw_in') {
        state.ball.x = taker.x + Math.cos(taker.facing) * 0.22;
        state.ball.y = taker.y + Math.sin(taker.facing) * 0.22;
        state.ball.z = 1.85;
      } else {
        state.ball.x = sp.spotX;
        state.ball.y = sp.spotY;
      }
      state.ball.vx = 0;
      state.ball.vy = 0;
      const wallDist =
        sp.type === 'throw_in' ? 2.4 : state.config.mode === '11v11' ? 8.8 : 6.8;
      if (sp.type === 'goal_kick') {
        const atkDir = getAttackDir(state, taker.team);
        const ownGoalX = atkDir === 1 ? 0 : state.pitch.width;
        const penL = state.pitch.penaltyLength;
        for (const opp of state.players) {
          if (opp.team === taker.team || opp.sentOff) continue;
          if (isInsideDefendingPenaltyBox(state, taker.team, opp.x, opp.y)) {
            opp.x = clamp(ownGoalX + atkDir * (penL + 1.5), 1.5, state.pitch.width - 1.5);
            opp.vx = 0;
            opp.vy = 0;
          }
        }
      } else {
        for (const opp of state.players) {
          if (opp.team === taker.team || opp.sentOff) continue;
          const d = Math.hypot(opp.x - sp.spotX, opp.y - sp.spotY);
          if (d < wallDist && d > 0.01) {
            const ang = Math.atan2(opp.y - sp.spotY, opp.x - sp.spotX);
            opp.x = clamp(sp.spotX + Math.cos(ang) * wallDist, 1.5, state.pitch.width - 1.5);
            opp.y = clamp(sp.spotY + Math.sin(ang) * wallDist, 1.5, state.pitch.height - 1.5);
            opp.vx = 0;
            opp.vy = 0;
          }
        }
      }

      // If taker is AI, execute set-piece kick / overhead throw cleanly without dribbling!
      if (!isHumanControlled(state, taker)) {
        taker.vx = 0;
        taker.vy = 0;
        sp.aiTimer -= clampedDt;
        if (sp.aiTimer <= 0) {
          const atkDir = getAttackDir(state, taker.team);
          const goalX = atkDir === 1 ? state.pitch.width : 0;
          const goalY = state.pitch.height / 2;
          const distToGoal = Math.hypot(goalX - sp.spotX, goalY - sp.spotY);

          if (sp.type === 'throw_in') {
            const mates = state.players
              .filter((m) => m.team === taker.team && m.id !== taker.id && !m.sentOff && m.role !== 'GK')
              .sort((a, b) => Math.hypot(a.x - taker.x, a.y - taker.y) - Math.hypot(b.x - taker.x, b.y - taker.y));
            const target = mates.find((m) => Math.hypot(m.x - taker.x, m.y - taker.y) >= 3.5 && Math.hypot(m.x - taker.x, m.y - taker.y) <= 20) ?? mates[0];
            if (target) {
              const dist = Math.hypot(target.x - taker.x, target.y - taker.y);
              performKick(state, taker, dist > 13 ? 'lob' : 'pass', clamp(dist / 20, 0.28, 0.82), target.x - taker.x, target.y - taker.y, target);
            } else {
              const isTopEdge = sp.spotY < state.pitch.height / 2;
              performKick(state, taker, 'pass', 0.45, atkDir * 0.5, isTopEdge ? 0.85 : -0.85);
            }
          } else if (sp.type === 'corner') {
            const cx = sp.spotX < state.pitch.width / 2 ? 9.5 : state.pitch.width - 9.5;
            const cy = state.pitch.height / 2 + randRange(-4, 4);
            performKick(state, taker, 'lob', 0.65, cx - taker.x, cy - taker.y);
          } else if (sp.type === 'free_kick' && distToGoal < 27 && taker.profile.stats.sho >= 15) {
            // Direct Free Kick shot on goal!
            performKick(state, taker, 'shoot', clamp(distToGoal / 32, 0.5, 0.88), goalX - taker.x, goalY + randRange(-2.5, 2.5) - taker.y);
          } else {
            // Crisp pass/lob to open teammate (goal kick prefers short build-up inside box when safe!)
            const mates = state.players
              .filter((m) => m.team === taker.team && m.id !== taker.id && !m.sentOff && m.role !== 'GK')
              .sort((a, b) => Math.hypot(a.x - taker.x, a.y - taker.y) - Math.hypot(b.x - taker.x, b.y - taker.y));
            const target =
              sp.type === 'goal_kick'
                ? mates.find((m) => Math.hypot(m.x - taker.x, m.y - taker.y) > 4.5 && Math.hypot(m.x - taker.x, m.y - taker.y) < 16) ?? mates[0]
                : mates.find((m) => Math.hypot(m.x - taker.x, m.y - taker.y) > 6) ?? mates[0];
            if (target) {
              const dist = Math.hypot(target.x - taker.x, target.y - taker.y);
              const kind = sp.type === 'goal_kick' && dist > 22 && taker.profile.detailed.gkKickAccuracy >= 8 ? 'lob' : 'pass';
              performKick(state, taker, kind, clamp(dist / 26, 0.32, 0.8), target.x - taker.x, target.y - taker.y, target);
            } else {
              performKick(state, taker, 'lob', 0.6, atkDir, 0);
            }
          }
        }
      }
    }
  }

  // 1. Human input (every human controller: local player + LAN guests)
  const rushByTeam = { home: false, away: false };
  for (const c of state.controllers) {
    if (inputs[c.id]?.gkRush) rushByTeam[c.team] = true;
  }
  for (const c of state.controllers) {
    handleHumanInput(state, c, inputs[c.id] ?? NEUTRAL_INPUT, rushByTeam[c.team], clampedDt);
  }

  // 2. Build tactical context for both teams (presser, cover, pass receiver, defensive line, offside line)
  const homeCtx = buildTacticalContext(state, 'home');
  const awayCtx = buildTacticalContext(state, 'away');

  // 3. Update all players (skip sent-off players; anchor set-piece taker!)
  for (const p of state.players) {
    if (p.sentOff) continue;
    if (state.setPieceLock && state.setPieceLock.takerId === p.id) {
      p.vx = 0;
      p.vy = 0;
      continue;
    }
    // During a goal kick, hold the box-receiving teammates steady in the penalty area so GK can pass short cleanly
    if (
      state.setPieceLock &&
      state.setPieceLock.type === 'goal_kick' &&
      p.team === getPlayerById(state, state.setPieceLock.takerId)?.team &&
      p.role !== 'GK' &&
      isInsideDefendingPenaltyBox(state, p.team, p.x, p.y)
    ) {
      p.vx *= 0.7;
      p.vy *= 0.7;
      p.facing = Math.atan2(state.ball.y - p.y, state.ball.x - p.x);
      continue;
    }
    if (p.tackleCooldown > 0) p.tackleCooldown = Math.max(0, p.tackleCooldown - clampedDt);
    if (p.stunTimer > 0) {
      p.stunTimer = Math.max(0, p.stunTimer - clampedDt);
      p.vx *= 0.85;
      p.vy *= 0.85;
    } else if (p.isSliding) {
      p.slideTimer -= clampedDt;
      p.vx = p.slideVx;
      p.vy = p.slideVy;
      p.slideVx *= 0.92;
      p.slideVy *= 0.92;
      if (p.slideTimer <= 0) {
        p.isSliding = false;
        p.stunTimer = 0.25;
      }
    } else if (!isHumanControlled(state, p)) {
      if (p.role === 'GK') {
        updateGoalkeeperAI(state, p, clampedDt);
      } else {
        updateOutfieldAI(state, p, p.team === 'home' ? homeCtx : awayCtx, clampedDt);
      }
    }

    // Integrate player position
    p.x = clamp(p.x + p.vx * clampedDt, 0.8, state.pitch.width - 0.8);
    p.y = clamp(p.y + p.vy * clampedDt, 0.8, state.pitch.height - 0.8);

    // Animation phase & stamina
    const spd = Math.hypot(p.vx, p.vy);
    p.animPhase += spd * clampedDt * 2.4;

    const stamStat = p.profile.detailed.stamina;
    const drainMult = (2.15 - (stamStat / 30) * 1.55) * (hasTrait(p, 'LOW_STAMINA') ? 1.25 : 1.0);
    const recoverRate = 4.2 + (stamStat / 30) * 4.8;
    if (p.isSprinting && spd > 2) {
      p.stamina = Math.max(0, p.stamina - 9.2 * drainMult * clampedDt);
    } else if (spd > 2) {
      p.stamina = Math.max(0, p.stamina - 1.35 * drainMult * clampedDt);
    } else {
      p.stamina = Math.min(100, p.stamina + recoverRate * clampedDt);
    }
  }

  // 4. Soft player-to-player separation (skip sent-off players!)
  for (let i = 0; i < state.players.length; i++) {
    const a = state.players[i];
    if (a.sentOff) continue;
    for (let j = i + 1; j < state.players.length; j++) {
      const b = state.players[j];
      if (b.sentOff) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const minSep = 1.05;
      if (d > 0.001 && d < minSep) {
        const push = (minSep - d) * 0.5;
        const nx = dx / d;
        const ny = dy / d;
        a.x = clamp(a.x - nx * push, 0.8, state.pitch.width - 0.8);
        a.y = clamp(a.y - ny * push, 0.8, state.pitch.height - 0.8);
        b.x = clamp(b.x + nx * push, 0.8, state.pitch.width - 0.8);
        b.y = clamp(b.y + ny * push, 0.8, state.pitch.height - 0.8);
      }
    }
  }

  // 5. Dribble physics, loose ball 3D physics & reception
  updateDribbleAndDuels(state, clampedDt);
  updateLooseBallAndReception(state, clampedDt);

  // 6. Goals & out-of-bounds
  checkBoundsAndGoals(state);
}

export function computePlayerRating(p: PlayerEntity, state: MatchState): number {
  const teamWon =
    (p.team === 'home' && state.homeScore > state.awayScore) ||
    (p.team === 'away' && state.awayScore > state.homeScore);
  const teamLost =
    (p.team === 'home' && state.homeScore < state.awayScore) ||
    (p.team === 'away' && state.awayScore < state.homeScore);

  let rating = 6.2;
  rating += p.goals * 1.35;
  rating += p.assists * 0.85;
  rating += Math.min(1.2, p.passesCompleted * 0.08);
  rating += Math.min(1.5, p.tacklesWon * 0.32);
  rating += Math.min(1.8, p.saves * 0.45);
  rating += Math.min(0.4, p.shots * 0.08);
  rating -= p.blunders * 0.35;
  rating -= p.yellowCards * 0.25;
  if (p.sentOff) rating -= 1.2;
  if (teamWon) rating += 0.35;
  else if (teamLost) rating -= 0.2;
  if (p.role === 'GK') {
    const conceded = p.team === 'home' ? state.awayScore : state.homeScore;
    if (conceded === 0) rating += 0.65;
    else rating -= Math.min(1.2, conceded * 0.25);
  }
  return Math.round(clamp(rating, 4.0, 10.0) * 10) / 10;
}

export function getMatchMVP(state: MatchState): PlayerEntity {
  let best = state.players[0];
  let bestScore = -Infinity;
  for (const p of state.players) {
    const rating = computePlayerRating(p, state);
    const score = rating * 10 + p.goals * 4 + p.assists * 2 + p.saves * 1.2 + p.profile.ovr * 0.08;
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

export function getTierColor(ovr: number): string {
  const t = getRatingTier(ovr);
  if (t === 'carry') return '#fbbf24';
  if (t === 'skilled') return '#4ade80';
  if (t === 'amateur') return '#38bdf8';
  return '#94a3b8';
}

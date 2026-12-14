import { getFormationsByMode } from '../data/formations';
import {
  clampHeight,
  clampStat,
  computeOvrFromDetailed,
  deriveTraits,
  expandDetailedStats,
  getAllTeams,
  inferPreferredFoot,
  recalculateTeam,
  registerTransientTeams,
  summarizeDetailedToSix,
} from '../data/teams';
import {
  Difficulty,
  MatchConfig,
  OffBallRunPlan,
  PitchMode,
  PlayerProfile,
  PlayerStats,
  PlayerTrait,
  PressMode,
  RefereeConfig,
  RoleGroup,
  TeamData,
  TeamMentality,
  TeamTactic,
} from './types';

export type PickupPositionChoice = 'ST' | 'LW' | 'CAM' | 'CM' | 'CB';

export interface PickupSetupOptions {
  playerName: string;
  playerNumber: number;
  position: PickupPositionChoice;
  ovrLevel: number; // 1..30
  heightCm: number; // 140..210
  mode: PitchMode;
  halfDurationSec: number;
  difficulty: Difficulty;
  referee?: RefereeConfig;
}

export interface PickupRevealEntry {
  playerEntityId: string;
  team: 'home' | 'away';
  jerseyNumber: number;
  isMe: boolean;
  realName: string;
  sourceTeamName: string;
  ovr: number;
  position: string;
  role: RoleGroup;
  traits: PlayerTrait[];
}

export interface PickupMatchBundle {
  config: MatchConfig;
  revealMap: Record<string, PickupRevealEntry>;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function positionToRole(pos: PickupPositionChoice): RoleGroup {
  if (pos === 'CB') return 'DEF';
  if (pos === 'CM' || pos === 'CAM') return 'MID';
  return 'FWD';
}

function buildUserPickupPlayer(opts: PickupSetupOptions): PlayerProfile {
  const role = positionToRole(opts.position);
  const lvl = clampStat(opts.ovrLevel);
  const h = clampHeight(opts.heightCm);

  const rawByRole: Record<RoleGroup, PlayerStats> = {
    GK: { pac: lvl - 2, dri: lvl, pas: lvl, sho: Math.max(1, lvl - 5), def: lvl + 1, air: lvl },
    DEF: { pac: lvl, dri: Math.max(1, lvl - 2), pas: Math.max(1, lvl - 1), sho: Math.max(1, lvl - 4), def: lvl + 2, air: lvl + 1 },
    MID: { pac: lvl, dri: lvl + 1, pas: lvl + 2, sho: lvl, def: Math.max(1, lvl - 1), air: Math.max(1, lvl - 2) },
    FWD: { pac: lvl + 1, dri: lvl + 1, pas: Math.max(1, lvl - 1), sho: lvl + 2, def: Math.max(1, lvl - 5), air: lvl },
  };
  const baseStats = rawByRole[role];
  const clampedSix: PlayerStats = {
    pac: clampStat(baseStats.pac),
    dri: clampStat(baseStats.dri),
    pas: clampStat(baseStats.pas),
    sho: clampStat(baseStats.sho),
    def: clampStat(baseStats.def),
    air: clampStat(baseStats.air),
  };

  const pid = 'pickup_me';
  const detailed = expandDetailedStats(role, clampedSix, {
    seed: `pickup_me_${opts.playerName}_${lvl}`,
    heightCm: h,
    position: opts.position,
  });
  const stats = summarizeDetailedToSix(role, detailed);
  const ovr = computeOvrFromDetailed(role, detailed);
  return {
    id: pid,
    name: opts.playerName.trim() || '我',
    number: Math.max(1, Math.min(99, Math.round(opts.playerNumber || 10))),
    position: opts.position,
    role,
    stats,
    detailed,
    preferredFoot: inferPreferredFoot(opts.position, pid),
    ovr,
    heightCm: h,
    physique: detailed.physique,
    traits: deriveTraits(ovr, stats, undefined, detailed),
    playStyle: 'balanced',
    signatureBlunder: 'random',
    foulStyle: role === 'DEF' ? 'shoulder_barge' : 'jersey_pull',
    foulTendency: 4,
    inEightSide: true,
    bio: '野球场本人上场操控队员',
  };
}

interface PoolCandidate {
  profile: PlayerProfile;
  sourceTeamName: string;
}

function takeFromPool(
  pool: PoolCandidate[],
  role: RoleGroup,
  usedIds: Set<string>
): PoolCandidate {
  const exactIdx = pool.findIndex((c) => !usedIds.has(c.profile.id) && c.profile.role === role);
  if (exactIdx >= 0) {
    const picked = pool[exactIdx];
    usedIds.add(picked.profile.id);
    return picked;
  }
  const anyIdx = pool.findIndex((c) => !usedIds.has(c.profile.id) && c.profile.role !== 'GK');
  const fallback = pool[anyIdx >= 0 ? anyIdx : 0];
  usedIds.add(fallback.profile.id);
  return fallback;
}

/**
 * Generates a black-box Pickup Football match:
 * - User controls ONLY themselves (locked single-player control).
 * - All remaining teammates and opponents are randomly drafted from campus teams
 *   and kept strictly black-box until fulltime reveal!
 */
export function createPickupMatchBundle(opts: PickupSetupOptions): PickupMatchBundle {
  const allTeams = getAllTeams();
  const pool: PoolCandidate[] = shuffle(
    allTeams.flatMap((t) => t.players.map((p) => ({ profile: p, sourceTeamName: t.name })))
  );
  const usedIds = new Set<string>();
  const forms = getFormationsByMode(opts.mode);
  const homeForm = pickRandom(forms);
  const awayForm = pickRandom(forms);

  const meProfile = buildUserPickupPlayer(opts);
  const revealMap: Record<string, PickupRevealEntry> = {};

  // Build home squad (slots match homeForm; inject player into a matching role slot!)
  const homeRoles = homeForm.slots.map((s) => s.role);
  let mySlotIdx = homeRoles.findIndex((r, idx) => idx > 0 && r === meProfile.role);
  if (mySlotIdx < 0) mySlotIdx = homeRoles.length - 1;

  const homeUsedNums = new Set<number>([meProfile.number]);
  const allocNum = (preferred: number, used: Set<number>): number => {
    if (!used.has(preferred) && preferred >= 1 && preferred <= 99) {
      used.add(preferred);
      return preferred;
    }
    for (let n = 1; n <= 99; n++) {
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
    return 99;
  };

  const homePlayers: PlayerProfile[] = homeForm.slots.map((slot, idx) => {
    if (idx === mySlotIdx) {
      revealMap['home_pickup_me'] = {
        playerEntityId: 'home_pickup_me',
        team: 'home',
        jerseyNumber: meProfile.number,
        isMe: true,
        realName: meProfile.name,
        sourceTeamName: '本人操控',
        ovr: meProfile.ovr,
        position: meProfile.position,
        role: meProfile.role,
        traits: [...meProfile.traits],
      };
      return meProfile;
    }
    const cand = takeFromPool(pool, slot.role, usedIds);
    const num = allocNum(cand.profile.number, homeUsedNums);
    const pid = `pickup_h_${idx}`;
    const clone: PlayerProfile = {
      ...cand.profile,
      id: pid,
      number: num,
      inEightSide: true,
      stats: { ...cand.profile.stats },
      detailed: { ...cand.profile.detailed },
      traits: [...cand.profile.traits],
      bio: `原属：${cand.sourceTeamName}`,
    };
    revealMap[`home_${pid}`] = {
      playerEntityId: `home_${pid}`,
      team: 'home',
      jerseyNumber: num,
      isMe: false,
      realName: cand.profile.name,
      sourceTeamName: cand.sourceTeamName,
      ovr: cand.profile.ovr,
      position: cand.profile.position,
      role: cand.profile.role,
      traits: [...cand.profile.traits],
    };
    return clone;
  });

  // Build away squad (fully black-box random opponents)
  const awayUsedNums = new Set<number>();
  const awayPlayers: PlayerProfile[] = awayForm.slots.map((slot, idx) => {
    const cand = takeFromPool(pool, slot.role, usedIds);
    const num = allocNum(cand.profile.number, awayUsedNums);
    const pid = `pickup_a_${idx}`;
    const clone: PlayerProfile = {
      ...cand.profile,
      id: pid,
      number: num,
      inEightSide: true,
      stats: { ...cand.profile.stats },
      detailed: { ...cand.profile.detailed },
      traits: [...cand.profile.traits],
      bio: `原属：${cand.sourceTeamName}`,
    };
    revealMap[`away_${pid}`] = {
      playerEntityId: `away_${pid}`,
      team: 'away',
      jerseyNumber: num,
      isMe: false,
      realName: cand.profile.name,
      sourceTeamName: cand.sourceTeamName,
      ovr: cand.profile.ovr,
      position: cand.profile.position,
      role: cand.profile.role,
      traits: [...cand.profile.traits],
    };
    return clone;
  });

  const tacticsPool: TeamTactic[] = ['tiki_taka', 'aerial_cross', 'feed_carry', 'flair_attack', 'chaos_fun'];
  const mentalities: TeamMentality[] = ['defensive', 'balanced', 'attacking'];
  const runs: OffBallRunPlan[] = ['balanced', 'get_in_behind', 'come_short', 'hug_touchline', 'free_roam'];
  const presses: PressMode[] = ['low_block', 'balanced', 'high_press'];

  const homeTeam: TeamData = recalculateTeam({
    id: 'pickup_home',
    name: '绿背心野球队',
    shortName: '绿背心',
    badgeText: '绿队',
    campusTag: '野球盲盒组队',
    styleTag: '黑箱随机球友',
    tactic: pickRandom(tacticsPool),
    defaultMentality: pickRandom(mentalities),
    defaultOffBallRun: pickRandom(runs),
    defaultPressMode: pickRandom(presses),
    description: '操场临时拉起的绿背心野球队，除你之外全员身份与能力未知。',
    defaultFormation11: homeForm.id,
    defaultFormation8: homeForm.id,
    kit: {
      primary: '#16a34a',
      secondary: '#dcfce7',
      shorts: '#14532d',
      numberColor: '#ffffff',
      gkColor: '#eab308',
      accent: '#4ade80',
    },
    players: homePlayers,
    avgOvr: 15,
    maxOvr: 25,
    tierCounts: { rookie: 0, amateur: 0, skilled: 0, carry: 0 },
  });

  const awayTeam: TeamData = recalculateTeam({
    id: 'pickup_away',
    name: '橙背心野球队',
    shortName: '橙背心',
    badgeText: '橙队',
    campusTag: '野球盲盒组队',
    styleTag: '黑箱随机对手',
    tactic: pickRandom(tacticsPool),
    defaultMentality: pickRandom(mentalities),
    defaultOffBallRun: pickRandom(runs),
    defaultPressMode: pickRandom(presses),
    description: '操场对面临时组起的橙背心野球队，全员深藏不露。',
    defaultFormation11: awayForm.id,
    defaultFormation8: awayForm.id,
    kit: {
      primary: '#ea580c',
      secondary: '#ffedd5',
      shorts: '#431407',
      numberColor: '#ffffff',
      gkColor: '#38bdf8',
      accent: '#fb923c',
    },
    players: awayPlayers,
    avgOvr: 15,
    maxOvr: 25,
    tierCounts: { rookie: 0, amateur: 0, skilled: 0, carry: 0 },
  });

  registerTransientTeams([homeTeam, awayTeam]);

  const config: MatchConfig = {
    mode: opts.mode,
    homeTeamId: homeTeam.id,
    awayTeamId: awayTeam.id,
    homeFormationId: homeForm.id,
    awayFormationId: awayForm.id,
    controlSide: 'home',
    halfDurationSec: opts.halfDurationSec,
    difficulty: opts.difficulty,
    referee: opts.referee,
    pickup: {
      enabled: true,
      lockedPlayerId: 'home_pickup_me',
      blackBox: true,
    },
  };

  return { config, revealMap };
}

import {
  BlunderStyle,
  FoulStyle,
  PlayerDetailedStats,
  PlayerPlayStyle,
  PlayerProfile,
  PlayerStats,
  PlayerTrait,
  PreferredFoot,
  RatingTier,
  RoleGroup,
  TeamData,
  getRatingTier,
} from '../game/types';
import { PRESET_TEAM_SPECS, PresetTeamSpec } from './presetTeams';
import { storageGet, storageSet } from './storage';

export function clampHeight(v: number): number {
  return Math.max(140, Math.min(210, Math.round(v)));
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function detOffset(seed: string, salt: number, amp: number): number {
  const h = hashSeed(`${seed}#${salt}`);
  return Math.round(((h % 1001) / 1000) * 2 * amp - amp);
}

export function inferPreferredFoot(position: string, seed: string): PreferredFoot {
  const pos = position.toUpperCase();
  const h = hashSeed(seed + '#foot') % 100;
  if (pos === 'LB' || pos === 'LM' || pos === 'LW') {
    return h < 68 ? 'left' : h < 82 ? 'both' : 'right';
  }
  if (h < 76) return 'right';
  if (h < 90) return 'left';
  return 'both';
}

/**
 * Expands legacy 6-stat players (preset rosters, old localStorage saves, old JSON imports)
 * into rich 21-stat outfield / 14-stat GK detailed profiles with authentic campus quirks!
 * Preserves any explicit fields already present in `partial`.
 */
export function expandDetailedStats(
  role: RoleGroup,
  s: PlayerStats,
  opts: {
    seed: string;
    physique?: number;
    heightCm?: number;
    traits?: PlayerTrait[];
    playStyle?: PlayerPlayStyle;
    position?: string;
    partial?: Partial<PlayerDetailedStats>;
  }
): PlayerDetailedStats {
  const traits = opts.traits ?? [];
  const ps = opts.playStyle ?? 'balanced';
  const pos = (opts.position ?? role).toUpperCase();
  const seed = opts.seed;
  const hCm = clampHeight(opts.heightCm ?? 176);
  const physBase = clampStat(opts.physique ?? Math.round(s.def * 0.4 + s.air * 0.35 + (hCm - 150) * 0.22));
  const avgCore = (s.pac + s.dri + s.pas + s.sho + s.def + s.air) / 6;
  const isRookie = avgCore < 5.5;
  const isCarry = traits.includes('CARRY_STAR') || avgCore >= 25.5;
  const noAerial = traits.includes('NO_AERIAL');
  const noDef = traits.includes('NO_DEFENSE');
  const clumsy = traits.includes('CLUMSY_FEET');
  const aerialTower = traits.includes('AERIAL_TOWER');
  const speedster = traits.includes('SPEEDSTER');
  const playmaker = traits.includes('PLAYMAKER');
  const lowStam = traits.includes('LOW_STAMINA');
  const ballHog = traits.includes('BALL_HOG');

  const d = (salt: number, amp = 2) => detOffset(seed, salt, isRookie ? 1 : amp);

  const physique = clampStat(physBase);
  const strength = clampStat(
    physique * 0.72 + (role === 'DEF' || ps === 'target_man' || ps === 'destroyer' ? 4 : 0) + (hCm - 172) * 0.14 + d(1, 2)
  );
  const speed = clampStat(s.pac + (speedster ? 2 : 0) - (hCm > 192 ? 2 : 0) + d(2, 1));
  const agility = clampStat(
    s.pac * 0.52 + s.dri * 0.48 + (hCm < 168 ? 3 : hCm > 188 ? -3 : 0) + (speedster ? 2 : 0) + d(3, 2)
  );
  const stamina = clampStat(
    (lowStam ? Math.min(7, 4 + Math.abs(d(4, 2))) : ps === 'lazy_walker' ? Math.min(11, s.pac * 0.7) : Math.max(8, s.pac * 0.55 + physique * 0.45 + d(4, 3)))
  );

  const dribbling = clampStat(s.dri + (clumsy ? -3 : 0) + (ps === 'dribble_solo' ? 2 : 0) + d(5, 1));
  const firstTouchGround = clampStat(
    s.dri * 0.68 + s.pas * 0.32 + (clumsy ? -3 : 0) + (isCarry ? 2 : 0) + d(6, 2)
  );
  const firstTouchAir = clampStat(
    noAerial ? Math.min(6, Math.max(1, s.air - 1 + d(7, 1))) : s.air * 0.65 + s.dri * 0.35 + (aerialTower ? 2 : 0) + d(7, 2)
  );
  const heading = clampStat(
    noAerial
      ? Math.min(6, Math.max(1, s.air - 1 + d(8, 1)))
      : s.air * 0.78 + (hCm - 170) * 0.16 + (aerialTower || ps === 'target_man' ? 4 : 0) + d(8, 2)
  );

  const passAccuracy = clampStat(s.pas + (playmaker || ps === 'pass_master' ? 2 : 0) + d(9, 1));
  const passPower = clampStat(
    s.pas * 0.62 + strength * 0.38 + (ps === 'wing_crosser' || ps === 'long_shooter' ? 3 : 0) + (isRookie ? -2 : 0) + d(10, 2)
  );
  const curve = clampStat(
    passAccuracy < 8
      ? Math.min(6, passAccuracy)
      : s.pas * 0.55 + s.sho * 0.45 + (ps === 'wing_crosser' || playmaker ? 3 : 0) + d(11, 2)
  );
  const vision = clampStat(
    s.pas * 0.75 + (playmaker || ps === 'pass_master' ? 4 : 0) - (ballHog ? 4 : 0) + (role === 'MID' ? 2 : 0) + d(12, 2)
  );
  const weakFoot = clampStat(
    isCarry ? Math.max(18, Math.round(avgCore * 0.8 + d(13, 3))) : Math.round((s.pas + s.sho) * 0.42 + d(13, 4))
  );

  const shotAccuracy = clampStat(s.sho + (ps === 'poacher' ? 2 : 0) + d(14, 1));
  const shotPower = clampStat(
    s.sho * 0.65 + strength * 0.35 + (ps === 'long_shooter' ? 5 : 0) + (isRookie ? -2 : 0) + d(15, 2)
  );
  const composure = clampStat(
    isCarry
      ? Math.max(22, Math.round(avgCore + d(16, 2)))
      : isRookie
      ? Math.min(5, Math.max(1, Math.round(avgCore + d(16, 1))))
      : Math.round((s.dri + s.pas + s.sho) / 3 + (ps === 'poacher' || ps === 'pass_master' ? 2 : 0) + d(16, 3))
  );

  const defending = clampStat(
    noDef ? Math.min(6, Math.max(1, s.def + d(17, 1))) : s.def + (role === 'DEF' ? 1 : 0) + d(17, 1)
  );
  const tackling = clampStat(
    noDef
      ? Math.min(6, Math.max(1, s.def - 1 + d(18, 1)))
      : s.def * 0.82 + strength * 0.18 + (ps === 'destroyer' ? 3 : 0) + d(18, 2)
  );
  const positioning = clampStat(
    role === 'FWD'
      ? s.sho * 0.45 + s.pac * 0.3 + s.pas * 0.25 + (ps === 'poacher' ? 3 : 0) + d(19, 2)
      : role === 'MID'
      ? s.pas * 0.5 + s.def * 0.25 + s.dri * 0.25 + d(19, 2)
      : s.def * 0.6 + s.pas * 0.25 + s.pac * 0.15 + d(19, 2)
  );
  const aggression = clampStat(
    ps === 'lazy_walker'
      ? Math.min(6, 3 + Math.abs(d(20, 2)))
      : ps === 'destroyer'
      ? Math.max(20, s.def + 4 + d(20, 2))
      : role === 'DEF' || pos === 'CDM'
      ? s.def * 0.65 + strength * 0.35 + d(20, 3)
      : Math.round((s.def + s.pac) * 0.45 + d(20, 4))
  );

  // GK-specific 7 attributes
  const gkReflexes = clampStat(s.def * 0.65 + agility * 0.35 + (role === 'GK' ? 1 : -4) + d(21, 2));
  const gkPositioning = clampStat(s.def * 0.72 + s.pas * 0.28 + (role === 'GK' ? 1 : -4) + d(22, 2));
  const gkHandling = clampStat(s.def * 0.55 + s.dri * 0.45 + (clumsy ? -4 : 0) + d(23, 2));
  const gkAerial = clampStat(
    noAerial ? Math.min(6, s.air) : s.air * 0.75 + (hCm - 170) * 0.18 + d(24, 2)
  );
  const gkRushing = clampStat(s.pac * 0.55 + s.def * 0.45 + d(25, 2));
  const gkKickPower = clampStat(s.pas * 0.5 + strength * 0.5 + (isRookie ? -2 : 0) + d(26, 2));
  const gkKickAccuracy = clampStat(s.pas + d(27, 2));

  const base: PlayerDetailedStats = {
    physique,
    strength,
    speed,
    agility,
    stamina,
    dribbling,
    firstTouchGround,
    firstTouchAir,
    heading,
    passAccuracy,
    passPower,
    curve,
    vision,
    weakFoot,
    shotAccuracy,
    shotPower,
    composure,
    defending,
    tackling,
    positioning,
    aggression,
    gkReflexes,
    gkPositioning,
    gkHandling,
    gkAerial,
    gkRushing,
    gkKickPower,
    gkKickAccuracy,
  };

  if (opts.partial) {
    for (const k of Object.keys(base) as Array<keyof PlayerDetailedStats>) {
      const val = opts.partial[k];
      if (typeof val === 'number' && Number.isFinite(val)) {
        base[k] = clampStat(val);
      }
    }
  }
  return base;
}

/** Summarize detailed attributes back into the classic 6-stat overview (1-30). */
export function summarizeDetailedToSix(role: RoleGroup, d: PlayerDetailedStats): PlayerStats {
  if (role === 'GK') {
    return {
      pac: clampStat(d.speed * 0.45 + d.agility * 0.3 + d.gkRushing * 0.25),
      dri: clampStat(d.gkHandling * 0.65 + d.composure * 0.35),
      pas: clampStat(d.gkKickAccuracy * 0.55 + d.gkKickPower * 0.45),
      sho: clampStat(d.gkKickPower * 0.7 + d.weakFoot * 0.3),
      def: clampStat(d.gkReflexes * 0.48 + d.gkPositioning * 0.34 + d.gkHandling * 0.18),
      air: clampStat(d.gkAerial * 0.75 + d.strength * 0.25),
    };
  }
  return {
    pac: clampStat(d.speed * 0.55 + d.agility * 0.3 + d.stamina * 0.15),
    dri: clampStat(d.dribbling * 0.46 + d.firstTouchGround * 0.34 + d.agility * 0.2),
    pas: clampStat(d.passAccuracy * 0.42 + d.passPower * 0.22 + d.vision * 0.22 + d.curve * 0.14),
    sho: clampStat(d.shotAccuracy * 0.48 + d.shotPower * 0.32 + d.composure * 0.2),
    def: clampStat(d.defending * 0.48 + d.tackling * 0.36 + d.aggression * 0.16),
    air: clampStat(d.firstTouchAir * 0.48 + d.heading * 0.52),
  };
}

export function computeOvrFromDetailed(role: RoleGroup, d: PlayerDetailedStats): number {
  let raw: number;
  switch (role) {
    case 'GK':
      raw =
        d.gkReflexes * 0.25 +
        d.gkPositioning * 0.21 +
        d.gkHandling * 0.16 +
        d.gkAerial * 0.14 +
        d.gkRushing * 0.08 +
        d.gkKickAccuracy * 0.06 +
        d.gkKickPower * 0.05 +
        d.composure * 0.05;
      break;
    case 'DEF':
      raw =
        d.defending * 0.22 +
        d.tackling * 0.18 +
        d.heading * 0.11 +
        d.strength * 0.09 +
        d.physique * 0.06 +
        d.speed * 0.09 +
        d.agility * 0.06 +
        d.passAccuracy * 0.06 +
        d.firstTouchGround * 0.05 +
        d.positioning * 0.05 +
        d.stamina * 0.03;
      break;
    case 'MID':
      raw =
        d.passAccuracy * 0.15 +
        d.vision * 0.13 +
        d.dribbling * 0.12 +
        d.firstTouchGround * 0.1 +
        d.passPower * 0.07 +
        d.positioning * 0.08 +
        d.stamina * 0.07 +
        d.agility * 0.07 +
        d.defending * 0.07 +
        d.composure * 0.06 +
        d.shotAccuracy * 0.04 +
        d.firstTouchAir * 0.04;
      break;
    case 'FWD':
      raw =
        d.shotAccuracy * 0.19 +
        d.shotPower * 0.12 +
        d.composure * 0.09 +
        d.speed * 0.11 +
        d.agility * 0.1 +
        d.dribbling * 0.11 +
        d.firstTouchGround * 0.07 +
        d.positioning * 0.09 +
        d.heading * 0.06 +
        d.passAccuracy * 0.06;
      break;
  }
  return clampStat(raw);
}

export function clampTendency(v: number): number {
  return Math.max(1, Math.min(10, Math.round(v)));
}

function inferDefaultsForPlayer(
  teamId: string,
  role: RoleGroup,
  stats: PlayerStats,
  ovr: number,
  traits: PlayerTrait[],
  idx: number
): {
  heightCm: number;
  physique: number;
  signatureBlunder: BlunderStyle;
  foulStyle: FoulStyle;
  foulTendency: number;
} {
  let heightCm =
    role === 'GK' ? 182 : role === 'DEF' ? 179 : role === 'FWD' ? 177 : 175;
  if (traits.includes('AERIAL_TOWER')) heightCm += 10;
  if (traits.includes('NO_AERIAL')) heightCm -= 5;
  if (teamId === 'sports-elite' || teamId === 'sports-second' || teamId === 'civil-eng') heightCm += 4;
  heightCm = clampHeight(heightCm + ((idx * 3) % 7) - 3);

  let physique = Math.round(stats.def * 0.4 + stats.air * 0.35 + (heightCm - 155) * 0.25);
  if (teamId === 'sports-elite' || teamId === 'sports-second' || teamId === 'civil-eng' || teamId === 'energy-power') {
    physique += 4;
  }
  if (teamId === 'literature' || teamId === 'arts-design') physique -= 3;
  if (traits.includes('AERIAL_TOWER')) physique += 4;
  physique = clampStat(physique);

  const blunderPool: BlunderStyle[] = [
    'shin_bounce',
    'step_on_ball',
    'air_kick',
    'left_foot_curse',
    'sky_clearance',
    'trip_shoelace',
    'own_goal_panic',
  ];
  let signatureBlunder: BlunderStyle = blunderPool[idx % blunderPool.length];
  if (role === 'GK') signatureBlunder = 'butter_fingers';
  else if (traits.includes('NO_AERIAL')) signatureBlunder = 'header_whiff';
  else if (ovr < 5) {
    const rookiePool: BlunderStyle[] = [
      'step_on_ball',
      'air_kick',
      'shin_bounce',
      'trip_shoelace',
      'sky_clearance',
      'left_foot_curse',
    ];
    signatureBlunder = rookiePool[idx % rookiePool.length];
  } else if (role === 'DEF') {
    signatureBlunder = idx % 2 === 0 ? 'own_goal_panic' : 'sky_clearance';
  }

  let foulStyle: FoulStyle = 'jersey_pull';
  let foulTendency = 4;
  if (teamId === 'civil-eng' || teamId === 'mech-eng' || teamId === 'energy-power') {
    foulStyle = idx % 2 === 0 ? 'shoulder_barge' : 'reckless_slide';
    foulTendency = role === 'DEF' ? 7 : 5;
  } else if (teamId === 'literature' || teamId === 'arts-design') {
    foulStyle = idx % 2 === 0 ? 'handball_panic' : 'ankle_trip';
    foulTendency = 6;
  } else if (traits.includes('NO_DEFENSE')) {
    foulStyle = idx % 2 === 0 ? 'jersey_pull' : 'ankle_trip';
    foulTendency = 6;
  } else if (role === 'DEF') {
    foulStyle = idx % 2 === 0 ? 'shoulder_barge' : 'jersey_pull';
    foulTendency = 5;
  } else if (role === 'FWD') {
    foulStyle = 'clean_nudge';
    foulTendency = 3;
  }

  return {
    heightCm,
    physique,
    signatureBlunder,
    foulStyle,
    foulTendency: clampTendency(foulTendency),
  };
}

export function clampStat(v: number): number {
  return Math.max(1, Math.min(30, Math.round(v)));
}

export function computeOvr(role: RoleGroup, s: PlayerStats): number {
  let raw: number;
  switch (role) {
    case 'GK':
      raw = s.def * 0.34 + s.air * 0.28 + s.pac * 0.14 + s.pas * 0.14 + s.dri * 0.05 + s.sho * 0.05;
      break;
    case 'DEF':
      raw = s.def * 0.32 + s.air * 0.22 + s.pac * 0.18 + s.pas * 0.14 + s.dri * 0.09 + s.sho * 0.05;
      break;
    case 'MID':
      raw = s.pas * 0.28 + s.dri * 0.24 + s.pac * 0.16 + s.def * 0.14 + s.sho * 0.1 + s.air * 0.08;
      break;
    case 'FWD':
      raw = s.sho * 0.3 + s.pac * 0.24 + s.dri * 0.22 + s.pas * 0.11 + s.air * 0.09 + s.def * 0.04;
      break;
  }
  return clampStat(raw);
}

export function deriveTraits(
  ovr: number,
  s: PlayerStats,
  explicit?: PlayerTrait[],
  detailed?: PlayerDetailedStats
): PlayerTrait[] {
  const set = new Set<PlayerTrait>(explicit ?? []);
  if (ovr < 5 || (detailed && detailed.dribbling <= 4)) {
    set.add('CLUMSY_FEET');
  }
  if (ovr >= 5 && ovr <= 15) {
    if (s.air <= 7 || (detailed && detailed.firstTouchAir <= 6 && detailed.heading <= 6)) {
      set.add('NO_AERIAL');
    }
    if (s.def <= 7 || (detailed && detailed.defending <= 6)) {
      set.add('NO_DEFENSE');
    }
  }
  if (detailed && detailed.stamina <= 7) {
    set.add('LOW_STAMINA');
  }
  if (ovr >= 26) {
    set.add('CARRY_STAR');
  }
  return Array.from(set);
}

export function recalculateTeam(team: TeamData): TeamData {
  const tierCounts: Record<RatingTier, number> = {
    rookie: 0,
    amateur: 0,
    skilled: 0,
    carry: 0,
  };
  let sum = 0;
  let maxOvr = 1;
  const players = team.players.map((p) => {
    const heightCm = clampHeight(p.heightCm ?? 176);
    const legacyStats: PlayerStats = {
      pac: clampStat(p.stats?.pac ?? 12),
      dri: clampStat(p.stats?.dri ?? 12),
      pas: clampStat(p.stats?.pas ?? 12),
      sho: clampStat(p.stats?.sho ?? 12),
      def: clampStat(p.stats?.def ?? 12),
      air: clampStat(p.stats?.air ?? 12),
    };
    const detailed = expandDetailedStats(p.role, legacyStats, {
      seed: p.id || p.name,
      physique: p.detailed?.physique ?? p.physique,
      heightCm,
      traits: p.traits,
      playStyle: p.playStyle,
      position: p.position,
      partial: p.detailed,
    });
    const stats = summarizeDetailedToSix(p.role, detailed);
    const ovr = computeOvrFromDetailed(p.role, detailed);
    const preferredFoot: PreferredFoot =
      p.preferredFoot === 'left' || p.preferredFoot === 'right' || p.preferredFoot === 'both'
        ? p.preferredFoot
        : inferPreferredFoot(p.position, p.id || p.name);
    sum += ovr;
    if (ovr > maxOvr) maxOvr = ovr;
    tierCounts[getRatingTier(ovr)]++;
    return {
      ...p,
      stats,
      detailed,
      preferredFoot,
      ovr,
      heightCm,
      physique: detailed.physique,
      signatureBlunder: p.signatureBlunder ?? 'random',
      foulStyle: p.foulStyle ?? 'jersey_pull',
      foulTendency: clampTendency(p.foulTendency ?? 4),
    };
  });
  return {
    ...team,
    players,
    avgOvr: players.length ? Math.round((sum / players.length) * 10) / 10 : 1,
    maxOvr,
    tierCounts,
  };
}

function buildTeam(params: PresetTeamSpec): TeamData {
  const players: PlayerProfile[] = params.roster.map((rp, idx) => {
    const legacyStats: PlayerStats = {
      pac: clampStat(rp.stats[0]),
      dri: clampStat(rp.stats[1]),
      pas: clampStat(rp.stats[2]),
      sho: clampStat(rp.stats[3]),
      def: clampStat(rp.stats[4]),
      air: clampStat(rp.stats[5]),
    };
    const pid = `${params.id}_p${idx + 1}`;
    const prelimOvr = computeOvr(rp.role, legacyStats);
    const traits = deriveTraits(prelimOvr, legacyStats, rp.traits);
    const inferred = inferDefaultsForPlayer(params.id, rp.role, legacyStats, prelimOvr, traits, idx);
    const heightCm = rp.heightCm ?? inferred.heightCm;
    const detailed = expandDetailedStats(rp.role, legacyStats, {
      seed: pid,
      physique: rp.physique ?? inferred.physique,
      heightCm,
      traits,
      playStyle: rp.playStyle,
      position: rp.position,
    });
    const stats = summarizeDetailedToSix(rp.role, detailed);
    const ovr = computeOvrFromDetailed(rp.role, detailed);
    return {
      id: pid,
      name: rp.name,
      number: rp.number,
      position: rp.position,
      role: rp.role,
      stats,
      detailed,
      preferredFoot: inferPreferredFoot(rp.position, pid),
      ovr,
      heightCm,
      physique: detailed.physique,
      traits: deriveTraits(ovr, stats, traits, detailed),
      playStyle: rp.playStyle ?? 'balanced',
      signatureBlunder: rp.signatureBlunder ?? inferred.signatureBlunder,
      foulStyle: rp.foulStyle ?? inferred.foulStyle,
      foulTendency: rp.foulTendency ?? inferred.foulTendency,
      inEightSide: rp.eight !== false,
      bio: rp.bio,
    };
  });

  const tierCounts: Record<RatingTier, number> = {
    rookie: 0,
    amateur: 0,
    skilled: 0,
    carry: 0,
  };
  let sum = 0;
  let maxOvr = 1;
  for (const p of players) {
    sum += p.ovr;
    if (p.ovr > maxOvr) maxOvr = p.ovr;
    tierCounts[getRatingTier(p.ovr)]++;
  }

  return {
    id: params.id,
    name: params.name,
    shortName: params.shortName,
    badgeText: params.badgeText,
    campusTag: params.campusTag,
    styleTag: params.styleTag,
    tactic: params.tactic,
    defaultMentality: params.defaultMentality,
    defaultOffBallRun: params.defaultOffBallRun,
    defaultPressMode: params.defaultPressMode,
    description: params.description,
    defaultFormation11: params.defaultFormation11,
    defaultFormation8: params.defaultFormation8,
    kit: params.kit,
    players,
    avgOvr: Math.round((sum / players.length) * 10) / 10,
    maxOvr,
    tierCounts,
  };
}

export const TEAMS: TeamData[] = PRESET_TEAM_SPECS.map(buildTeam);

const CUSTOM_TEAMS_KEY = 'campus_fifa_custom_teams_v1';

let customTeamsCache: TeamData[] | null = null;

export function invalidateCustomTeamsCache() {
  customTeamsCache = null;
}

export function loadCustomTeams(): TeamData[] {
  if (customTeamsCache !== null) return customTeamsCache;
  try {
    const raw = storageGet(CUSTOM_TEAMS_KEY);
    if (!raw) {
      customTeamsCache = [];
      return customTeamsCache;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      customTeamsCache = parsed.map((t) => recalculateTeam({ ...t, isCustom: true }));
      return customTeamsCache;
    }
  } catch {
    // ignore corrupted storage
  }
  customTeamsCache = [];
  return customTeamsCache;
}

function persistCustomTeams(list: TeamData[]) {
  customTeamsCache = list;
  storageSet(CUSTOM_TEAMS_KEY, JSON.stringify(list));
}

export function saveCustomTeam(team: TeamData): TeamData {
  const clean = recalculateTeam({ ...team, isCustom: true });
  const list = [...loadCustomTeams()];
  const idx = list.findIndex((t) => t.id === clean.id);
  if (idx >= 0) {
    list[idx] = clean;
  } else {
    list.unshift(clean);
  }
  persistCustomTeams(list);
  return clean;
}

export function deleteCustomTeam(teamId: string) {
  const list = loadCustomTeams().filter((t) => t.id !== teamId);
  persistCustomTeams(list);
}

export interface TeamPackBundle {
  format: 'campus_fifa_team_pack_v1';
  packName: string;
  exportedAt: number;
  teams: TeamData[];
}

export function buildTeamPackBundle(teams: TeamData[], packName = '野球FC队伍整合包'): TeamPackBundle {
  return {
    format: 'campus_fifa_team_pack_v1',
    packName: packName.trim() || '野球FC队伍整合包',
    exportedAt: Date.now(),
    teams: teams.map((t) => recalculateTeam({ ...t })),
  };
}

function normalizeImportedTeam(raw: unknown, idx: number, stamp: number): TeamData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<TeamData>;
  if (!obj.name || !Array.isArray(obj.players) || obj.players.length === 0) return null;
  const safeName = String(obj.name).trim().slice(0, 24) || `导入球队 ${idx + 1}`;
  const safeShort = String(obj.shortName || safeName).trim().slice(0, 6) || safeName.slice(0, 4);
  const safeBadge = String(obj.badgeText || safeShort).trim().slice(0, 2) || '队';
  const kit = obj.kit && typeof obj.kit === 'object' ? obj.kit : {
    primary: '#2563eb',
    secondary: '#fde047',
    shorts: '#1e3a8a',
    numberColor: '#ffffff',
    gkColor: '#f97316',
    accent: '#60a5fa',
  };
  const newId = `pack_${stamp}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
  const players = obj.players.map((p, pIdx) => ({
    ...p,
    id: `${newId}_p${pIdx + 1}`,
    name: String(p.name || `队员${pIdx + 1}`).trim().slice(0, 12),
    number: Math.max(1, Math.min(99, Math.round(Number(p.number) || pIdx + 1))),
    position: String(p.position || (pIdx === 0 ? 'GK' : 'CM')).toUpperCase(),
    role: p.role === 'GK' || p.role === 'DEF' || p.role === 'MID' || p.role === 'FWD'
      ? p.role
      : pIdx === 0
      ? 'GK'
      : pIdx <= 4
      ? 'DEF'
      : pIdx <= 8
      ? 'MID'
      : 'FWD',
    inEightSide: p.inEightSide !== false,
  }));

  return recalculateTeam({
    id: newId,
    name: safeName,
    shortName: safeShort,
    badgeText: safeBadge,
    campusTag: String(obj.campusTag || '整合包导入球队').trim().slice(0, 20),
    styleTag: String(obj.styleTag || '外部整合包阵容').trim().slice(0, 24),
    tactic: obj.tactic || 'tiki_taka',
    defaultMentality: obj.defaultMentality,
    defaultOffBallRun: obj.defaultOffBallRun,
    defaultPressMode: obj.defaultPressMode,
    description: String(obj.description || '通过队伍整合包导入的球队。').trim().slice(0, 120),
    defaultFormation11: obj.defaultFormation11 || '11-433',
    defaultFormation8: obj.defaultFormation8 || '8-331',
    kit: {
      primary: kit.primary || '#2563eb',
      secondary: kit.secondary || '#ffffff',
      shorts: kit.shorts || '#1e293b',
      numberColor: kit.numberColor || '#ffffff',
      gkColor: kit.gkColor || '#f97316',
      accent: kit.accent || '#60a5fa',
    },
    players,
    avgOvr: 15,
    maxOvr: 15,
    tierCounts: { rookie: 0, amateur: 0, skilled: 0, carry: 0 },
    isCustom: true,
  });
}

/**
 * Parses a team pack JSON in any common shape:
 * - Standard TeamPackBundle ({ format, packName, teams: [...] })
 * - Plain TeamData[] array
 * - Single TeamData object
 * - Full backup bundle containing customTeams
 */
export function parseTeamPackInput(rawText: string): { packName: string; teams: TeamData[] } {
  const cleaned = rawText.trim();
  if (!cleaned) throw new Error('请输入或选择整合包 JSON 文件');
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  let packName = '自定义队伍整合包';
  let rawList: unknown[] = [];

  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    if (typeof parsed.packName === 'string' && parsed.packName.trim()) {
      packName = parsed.packName.trim();
    }
    if (Array.isArray(parsed.teams)) {
      rawList = parsed.teams;
    } else if (Array.isArray(parsed.customTeams)) {
      rawList = parsed.customTeams;
    } else if (
      parsed.data &&
      typeof parsed.data === 'object' &&
      Array.isArray((parsed.data as Record<string, unknown>).customTeams)
    ) {
      rawList = (parsed.data as Record<string, unknown>).customTeams as unknown[];
    } else if (parsed.name && Array.isArray(parsed.players)) {
      rawList = [parsed];
      packName = String(parsed.name);
    }
  }

  const stamp = Date.now();
  const teams: TeamData[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const norm = normalizeImportedTeam(rawList[i], i, stamp);
    if (norm) teams.push(norm);
  }
  if (teams.length === 0) {
    throw new Error('未在文件中解析到有效球队（每支球队需包含 name 和非空 players 数组）');
  }
  return { packName, teams };
}

export function importTeamPack(
  rawText: string,
  mode: 'append' | 'replace' = 'append'
): { packName: string; importedTeams: TeamData[]; totalCustom: number } {
  const { packName, teams } = parseTeamPackInput(rawText);
  const existing = mode === 'replace' ? [] : [...loadCustomTeams()];
  const merged = [...teams, ...existing];
  persistCustomTeams(merged);
  return {
    packName,
    importedTeams: teams,
    totalCustom: merged.length,
  };
}

let transientTeams: TeamData[] = [];

export function registerTransientTeams(teams: TeamData[]) {
  transientTeams = teams.map((t) => recalculateTeam({ ...t }));
}

export function clearTransientTeams() {
  transientTeams = [];
}

export function getAllTeams(): TeamData[] {
  return [...loadCustomTeams(), ...TEAMS];
}

export function getTeamById(id: string): TeamData {
  return (
    transientTeams.find((t) => t.id === id) ??
    getAllTeams().find((t) => t.id === id) ??
    TEAMS[0]
  );
}

export function createBlankCustomTeam(name = '我的校园自建队'): TeamData {
  const id = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const defaults: Array<[string, number, string, RoleGroup, [number, number, number, number, number, number], boolean]> = [
    ['自建门将', 1, 'GK', 'GK', [14, 10, 14, 6, 16, 15], true],
    ['左后卫', 3, 'LB', 'DEF', [16, 13, 14, 9, 15, 12], true],
    ['主力中卫', 4, 'CB', 'DEF', [14, 11, 13, 8, 17, 16], true],
    ['替补中卫', 5, 'CB', 'DEF', [12, 10, 12, 7, 14, 14], false],
    ['右后卫', 2, 'RB', 'DEF', [16, 13, 14, 9, 15, 12], true],
    ['后腰', 6, 'CDM', 'MID', [15, 15, 16, 11, 16, 13], true],
    ['组织核心', 10, 'CAM', 'MID', [18, 19, 20, 17, 12, 12], true],
    ['中前卫', 8, 'CM', 'MID', [16, 16, 17, 13, 14, 12], true],
    ['左边锋', 11, 'LW', 'FWD', [19, 17, 15, 15, 9, 10], false],
    ['主力中锋', 9, 'ST', 'FWD', [18, 17, 14, 19, 8, 15], true],
    ['右边锋', 7, 'RW', 'FWD', [18, 16, 15, 15, 9, 10], false],
  ];
  const players: PlayerProfile[] = defaults.map(([pname, num, pos, role, st, eight], i) => {
    const pid = `${id}_p${i + 1}`;
    const stats: PlayerStats = {
      pac: st[0], dri: st[1], pas: st[2], sho: st[3], def: st[4], air: st[5],
    };
    const heightCm = role === 'GK' ? 183 : role === 'DEF' ? 180 : 176;
    const detailed = expandDetailedStats(role, stats, {
      seed: pid,
      physique: role === 'DEF' ? 17 : 14,
      heightCm,
      position: pos,
    });
    const ovr = computeOvrFromDetailed(role, detailed);
    return {
      id: pid,
      name: pname,
      number: num,
      position: pos,
      role,
      stats: summarizeDetailedToSix(role, detailed),
      detailed,
      preferredFoot: inferPreferredFoot(pos, pid),
      ovr,
      heightCm,
      physique: detailed.physique,
      traits: deriveTraits(ovr, stats, undefined, detailed),
      playStyle: 'balanced',
      signatureBlunder: role === 'GK' ? 'butter_fingers' : 'random',
      foulStyle: role === 'DEF' ? 'shoulder_barge' : 'jersey_pull',
      foulTendency: 4,
      inEightSide: eight,
      bio: '可在球队工坊中调整各项细分能力与个人习惯',
    };
  });
  return recalculateTeam({
    id,
    name,
    shortName: name.slice(0, 5),
    badgeText: '自建',
    campusTag: '自定义球队',
    styleTag: '自定义阵容',
    tactic: 'tiki_taka',
    description: '自定义组建的校园球队，可在球队工坊自由配置阵型、球衣配色与每位球员的细分数据。',
    defaultFormation11: '11-433',
    defaultFormation8: '8-331',
    kit: {
      primary: '#2563eb',
      secondary: '#fde047',
      shorts: '#1e3a8a',
      numberColor: '#ffffff',
      gkColor: '#f97316',
      accent: '#60a5fa',
    },
    players,
    avgOvr: 15,
    maxOvr: 19,
    tierCounts: { rookie: 0, amateur: 5, skilled: 6, carry: 0 },
    isCustom: true,
  });
}

export function cloneTeamAsCustom(source: TeamData): TeamData {
  const id = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const copy: TeamData = {
    ...source,
    id,
    name: `${source.name}(改)`,
    shortName: source.shortName.slice(0, 4) + '改',
    isCustom: true,
    kit: { ...source.kit },
    players: source.players.map((p, i) => ({
      ...p,
      id: `${id}_p${i + 1}`,
      stats: { ...p.stats },
      detailed: { ...p.detailed },
      traits: [...p.traits],
    })),
  };
  return recalculateTeam(copy);
}

/**
 * Maps a team's roster to the exact slot count of a formation (11 or 8),
 * preserving GK in slot 0 and matching roles (DEF / MID / FWD) intelligently.
 */
export function selectLineupForMode(team: TeamData, count: number): PlayerProfile[] {
  const base = team.players;
  if (base.length === 0) return TEAMS[0].players.slice(0, count);
  if (count >= 11) {
    if (base.length >= 11) return base.slice(0, 11);
    const padded = [...base];
    while (padded.length < 11) {
      padded.push({ ...base[padded.length % base.length], id: `${base[0].id}_pad_${padded.length}` });
    }
    return padded;
  }
  const preferred = base.filter((p) => p.inEightSide);
  if (preferred.length === count) return preferred;
  if (preferred.length > count) return preferred.slice(0, count);
  const rest = base.filter((p) => !p.inEightSide);
  const merged = [...preferred, ...rest];
  while (merged.length < count) {
    merged.push({ ...base[merged.length % base.length], id: `${base[0].id}_pad8_${merged.length}` });
  }
  return merged.slice(0, count);
}

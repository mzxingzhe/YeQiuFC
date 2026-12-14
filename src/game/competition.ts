import { storageGet, storageSet } from '../data/storage';
import { getAllTeams, getTeamById, TEAMS } from '../data/teams';
import { Difficulty, MatchState, PitchMode, TeamData } from './types';

export type CompetitionType = 'league' | 'cup';

export interface FixtureGoal {
  minute: number;
  team: 'home' | 'away';
  scorerId: string;
  scorerName: string;
  assistId?: string;
  assistName?: string;
  isOwnGoal?: boolean;
}

export interface CompetitionFixture {
  id: string;
  divisionId?: string; // league division identifier (undefined for cup / legacy single-tier saves)
  roundIndex: number; // 0-based round
  roundLabel: string;
  homeTeamId: string;
  awayTeamId: string;
  played: boolean;
  homeScore: number;
  awayScore: number;
  penHome?: number;
  penAway?: number;
  winnerId?: string;
  goals: FixtureGoal[];
}

export interface CompetitionPlayerStat {
  playerId: string;
  playerName: string;
  playerNumber: number;
  teamId: string;
  teamShortName: string;
  ovr: number;
  goals: number;
  assists: number;
  matches: number;
}

export interface StandingRow {
  teamId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
  form: Array<'W' | 'D' | 'L'>;
}

export interface LeagueDivision {
  id: string;
  name: string;
  tier: number; // 0 = top division, 1 = second tier, ...
  teamIds: string[];
}

export interface PromotionMovement {
  teamId: string;
  fromDivisionId: string;
  fromDivisionName: string;
  toDivisionId: string;
  toDivisionName: string;
  direction: 'up' | 'down';
}

export interface SeasonHistoryRecord {
  season: number;
  topChampionTeamId?: string;
  divisionChampions: Array<{
    divisionId: string;
    divisionName: string;
    championTeamId: string;
  }>;
  topScorer?: { playerName: string; teamShortName: string; goals: number };
  topAssister?: { playerName: string; teamShortName: string; assists: number };
  userTeamId: string | null;
  userDivisionName?: string;
  userRank?: number;
  movements: PromotionMovement[];
}

export interface CompetitionSave {
  id: string;
  name: string;
  type: CompetitionType;
  isPreset?: boolean;
  mode: PitchMode;
  doubleRound: boolean; // league only
  difficulty: Difficulty;
  halfDurationSec: number;
  teamIds: string[];
  /** Current season number (1-based; increments when advancing to Season 2, 3, ...). */
  season?: number;
  /** League tier divisions supporting promotion & relegation. */
  divisions?: LeagueDivision[];
  /** Number of teams promoted/relegated between each adjacent tier per season. */
  promoteCount?: number;
  /** Archived past seasons (most recent first). */
  seasonHistory?: SeasonHistoryRecord[];
  /** Promotion/relegation movements applied at the start of the current season. */
  lastSeasonMovements?: PromotionMovement[];
  userTeamId: string | null; // null = spectate/sim only
  currentRound: number;
  totalRounds: number;
  fixtures: CompetitionFixture[];
  playerStats: Record<string, CompetitionPlayerStat>;
  finished: boolean;
  championTeamId?: string;
  createdAt: number;
}

const COMP_STORAGE_KEY = 'yeqiu_fc_competitions_v1';

export const PRESET_LEAGUE_ID = 'preset_campus_24_ab_league';
export const PRESET_TIERED_LEAGUE_ID = 'preset_campus_24_ab_league';

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getCupRoundLabel(matchesInRound: number): string {
  if (matchesInRound === 1) return '决赛';
  if (matchesInRound === 2) return '半决赛';
  if (matchesInRound === 4) return '1/4 决赛';
  if (matchesInRound === 8) return '1/8 决赛';
  if (matchesInRound === 16) return '1/16 决赛';
  return `${matchesInRound * 2} 强赛`;
}

export function getDivisionNameForTier(tier: number, totalDivisions: number): string {
  if (totalDivisions <= 1) return '联赛组';
  if (totalDivisions === 2) return tier === 0 ? '甲级组' : '乙级组';
  const presetNames = ['超级组', '甲级组', '乙级组', '丙级组', '丁级组', '戊级组'];
  return presetNames[tier] ?? `第 ${tier + 1} 级组`;
}

/**
 * Returns normalized league divisions (backwards-compatible with legacy single-tier saves).
 */
export function getCompetitionDivisions(comp: CompetitionSave): LeagueDivision[] {
  if (comp.divisions && comp.divisions.length > 0) {
    return comp.divisions;
  }
  return [
    {
      id: 'div_0',
      name: '联赛组',
      tier: 0,
      teamIds: [...comp.teamIds],
    },
  ];
}

export function getTeamDivision(comp: CompetitionSave, teamId: string | null): LeagueDivision | null {
  if (!teamId) return null;
  const divs = getCompetitionDivisions(comp);
  return divs.find((d) => d.teamIds.includes(teamId)) ?? null;
}

/**
 * Effective promotion/relegation slots between two adjacent divisions.
 */
export function getEffectivePromoteCount(
  upperCount: number,
  lowerCount: number,
  configured = 1
): number {
  const maxSafe = Math.min(Math.floor(upperCount / 2), Math.floor(lowerCount / 2));
  if (maxSafe <= 0) return 0;
  return Math.max(1, Math.min(configured, maxSafe));
}

/**
 * Splits any number of teams (>=4, no 16-team cap!) into N balanced divisions.
 */
export function buildInitialDivisions(
  teamIds: string[],
  divisionCount: number,
  seedByRating = true
): LeagueDivision[] {
  const unique = Array.from(new Set(teamIds));
  const maxDivs = Math.max(1, Math.floor(unique.length / 2));
  const count = Math.max(1, Math.min(divisionCount, maxDivs));

  const ordered = seedByRating
    ? [...unique].sort((a, b) => {
        const ta = getTeamSafe(a);
        const tb = getTeamSafe(b);
        const pa = ta.avgOvr * 0.7 + ta.maxOvr * 0.3;
        const pb = tb.avgOvr * 0.7 + tb.maxOvr * 0.3;
        return pb - pa;
      })
    : shuffle(unique);

  // Standard 24-team 2-tier campus structure: Tier A (甲级组) 10 teams + Tier B (乙级组) 14 teams!
  const tierSizes: number[] = [];
  if (count === 2 && ordered.length === 24) {
    tierSizes.push(10, 14);
  } else {
    const baseSize = Math.floor(ordered.length / count);
    const remainder = ordered.length % count;
    for (let tier = 0; tier < count; tier++) {
      tierSizes.push(baseSize + (tier < remainder ? 1 : 0));
    }
  }

  const divisions: LeagueDivision[] = [];
  let cursor = 0;

  for (let tier = 0; tier < count; tier++) {
    const size = tierSizes[tier];
    divisions.push({
      id: `div_${tier}`,
      name: getDivisionNameForTier(tier, count),
      tier,
      teamIds: ordered.slice(cursor, cursor + size),
    });
    cursor += size;
  }

  return divisions;
}

/**
 * Standard circle (Berger) round-robin fixture generator for a single division.
 * Guarantees balanced home/away splits and handles odd team counts with clean byes.
 */
function generateSingleDivisionFixtures(
  teamIds: string[],
  doubleRound: boolean,
  divisionId?: string
): {
  fixtures: CompetitionFixture[];
  totalRounds: number;
} {
  if (teamIds.length < 2) {
    return { fixtures: [], totalRounds: 0 };
  }
  const list: Array<string | null> = [...teamIds];
  if (list.length % 2 === 1) list.push(null);

  const n = list.length;
  const singleRounds = n - 1;
  const half = n / 2;
  const firstLeg: CompetitionFixture[] = [];
  const divPrefix = divisionId ? `${divisionId}_` : '';

  const rot = list.slice(1);
  for (let r = 0; r < singleRounds; r++) {
    const roundTeams = [list[0], ...rot];
    for (let i = 0; i < half; i++) {
      const a = roundTeams[i];
      const b = roundTeams[n - 1 - i];
      if (!a || !b) continue;
      // Alternate home/away for fairness
      const swap = (r + i) % 2 === 1;
      const homeTeamId = swap ? b : a;
      const awayTeamId = swap ? a : b;
      firstLeg.push({
        id: `lg_${divPrefix}r${r}_m${i}_${homeTeamId}_${awayTeamId}`,
        divisionId,
        roundIndex: r,
        roundLabel: `第 ${r + 1} 轮`,
        homeTeamId,
        awayTeamId,
        played: false,
        homeScore: 0,
        awayScore: 0,
        goals: [],
      });
    }
    // Rotate clockwise
    const last = rot.pop()!;
    rot.unshift(last);
  }

  if (!doubleRound) {
    return { fixtures: firstLeg, totalRounds: singleRounds };
  }

  const secondLeg: CompetitionFixture[] = firstLeg.map((f, idx) => ({
    id: `lg_${divPrefix}r${f.roundIndex + singleRounds}_m${idx}_${f.awayTeamId}_${f.homeTeamId}`,
    divisionId,
    roundIndex: f.roundIndex + singleRounds,
    roundLabel: `第 ${f.roundIndex + singleRounds + 1} 轮`,
    homeTeamId: f.awayTeamId,
    awayTeamId: f.homeTeamId,
    played: false,
    homeScore: 0,
    awayScore: 0,
    goals: [],
  }));

  return {
    fixtures: [...firstLeg, ...secondLeg],
    totalRounds: singleRounds * 2,
  };
}

function generateMultiDivisionLeagueFixtures(
  divisions: LeagueDivision[],
  doubleRound: boolean
): { fixtures: CompetitionFixture[]; totalRounds: number } {
  const fixtures: CompetitionFixture[] = [];
  let maxRounds = 0;

  for (const div of divisions) {
    const gen = generateSingleDivisionFixtures(div.teamIds, doubleRound, div.id);
    fixtures.push(...gen.fixtures);
    if (gen.totalRounds > maxRounds) maxRounds = gen.totalRounds;
  }

  return { fixtures, totalRounds: maxRounds };
}

/**
 * Generates first round of a knockout cup (4, 8, 16, or 32 teams).
 * Subsequent rounds are materialized dynamically as winners advance.
 */
function generateCupFirstRound(teamIds: string[]): {
  fixtures: CompetitionFixture[];
  totalRounds: number;
} {
  const count = teamIds.length;
  const totalRounds = Math.round(Math.log2(count));
  const seeded = shuffle(teamIds);
  const matches = count / 2;
  const label = getCupRoundLabel(matches);
  const fixtures: CompetitionFixture[] = [];

  for (let i = 0; i < matches; i++) {
    fixtures.push({
      id: `cup_r0_m${i}_${seeded[i * 2]}_${seeded[i * 2 + 1]}`,
      roundIndex: 0,
      roundLabel: label,
      homeTeamId: seeded[i * 2],
      awayTeamId: seeded[i * 2 + 1],
      played: false,
      homeScore: 0,
      awayScore: 0,
      goals: [],
    });
  }
  return { fixtures, totalRounds };
}

export interface CreateCompetitionParams {
  id?: string;
  name: string;
  type: CompetitionType;
  isPreset?: boolean;
  mode: PitchMode;
  doubleRound?: boolean;
  difficulty: Difficulty;
  halfDurationSec: number;
  teamIds: string[];
  userTeamId: string | null;
  /** Number of league tiers (1 = single league, 2+ = promotion/relegation tiers). */
  divisionCount?: number;
  /** Optional explicit custom division assignments. */
  divisions?: LeagueDivision[];
  /** Number of teams promoted/relegated per adjacent tier each season. */
  promoteCount?: number;
  /** Whether initial divisions are seeded by team rating (default true). */
  seedByRating?: boolean;
  season?: number;
}

export function createCompetition(params: CreateCompetitionParams): CompetitionSave {
  const uniqueIds = Array.from(new Set(params.teamIds));
  const doubleRound = params.type === 'league' ? Boolean(params.doubleRound) : false;

  let divisions: LeagueDivision[] | undefined;
  let generated: { fixtures: CompetitionFixture[]; totalRounds: number };
  let promoteCount: number | undefined;

  if (params.type === 'league') {
    if (params.divisions && params.divisions.length > 0) {
      divisions = params.divisions.map((d, idx) => ({
        id: d.id || `div_${idx}`,
        name: d.name || getDivisionNameForTier(idx, params.divisions!.length),
        tier: idx,
        teamIds: Array.from(new Set(d.teamIds)),
      }));
    } else {
      divisions = buildInitialDivisions(
        uniqueIds,
        params.divisionCount ?? 1,
        params.seedByRating ?? true
      );
    }
    const allDivTeamIds = Array.from(new Set(divisions.flatMap((d) => d.teamIds)));
    promoteCount =
      divisions.length >= 2 ? Math.max(1, params.promoteCount ?? 1) : 0;
    generated = generateMultiDivisionLeagueFixtures(divisions, doubleRound);

    return {
      id: params.id || `comp_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      name: params.name.trim() || '野球联赛',
      type: 'league',
      isPreset: params.isPreset,
      mode: params.mode,
      doubleRound,
      difficulty: params.difficulty,
      halfDurationSec: params.halfDurationSec,
      teamIds: allDivTeamIds,
      season: params.season ?? 1,
      divisions,
      promoteCount,
      seasonHistory: [],
      lastSeasonMovements: [],
      userTeamId:
        params.userTeamId && allDivTeamIds.includes(params.userTeamId)
          ? params.userTeamId
          : null,
      currentRound: 0,
      totalRounds: generated.totalRounds,
      fixtures: generated.fixtures,
      playerStats: {},
      finished: false,
      createdAt: Date.now(),
    };
  }

  generated = generateCupFirstRound(uniqueIds);
  return {
    id: params.id || `comp_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    name: params.name.trim() || '野球杯赛',
    type: 'cup',
    isPreset: params.isPreset,
    mode: params.mode,
    doubleRound: false,
    difficulty: params.difficulty,
    halfDurationSec: params.halfDurationSec,
    teamIds: uniqueIds,
    season: params.season ?? 1,
    seasonHistory: [],
    userTeamId:
      params.userTeamId && uniqueIds.includes(params.userTeamId) ? params.userTeamId : null,
    currentRound: 0,
    totalRounds: generated.totalRounds,
    fixtures: generated.fixtures,
    playerStats: {},
    finished: false,
    createdAt: Date.now(),
  };
}

export function createPresetTenTeamLeague(
  userTeamId = 'computer-sci',
  mode: PitchMode = '11v11'
): CompetitionSave {
  return createPresetTieredLeague(userTeamId, mode);
}

/**
 * Default 24-team Campus Promotion/Relegation League:
 * Ranked by team strength into 甲级组 (top 10) & 乙级组 (remaining 14), 2 up / 2 down each season.
 */
export function createPresetTieredLeague(
  userTeamId = 'computer-sci',
  mode: PitchMode = '11v11'
): CompetitionSave {
  const presetIds = TEAMS.map((t) => t.id);
  const sortedByRating = [...presetIds].sort((a, b) => {
    const ta = getTeamSafe(a);
    const tb = getTeamSafe(b);
    return tb.avgOvr * 0.7 + tb.maxOvr * 0.3 - (ta.avgOvr * 0.7 + ta.maxOvr * 0.3);
  });
  const tierATeams = sortedByRating.slice(0, 10);
  const tierBTeams = sortedByRating.slice(10);
  const divisions: LeagueDivision[] = [
    { id: 'div_0', name: '甲级组', tier: 0, teamIds: tierATeams },
    { id: 'div_1', name: '乙级组', tier: 1, teamIds: tierBTeams },
  ];

  return createCompetition({
    id: PRESET_LEAGUE_ID,
    name: '市中学生甲乙级联赛',
    type: 'league',
    isPreset: true,
    mode,
    doubleRound: false,
    difficulty: 'varsity',
    halfDurationSec: 120,
    teamIds: sortedByRating,
    divisions,
    promoteCount: 2,
    seedByRating: true,
    userTeamId: sortedByRating.includes(userTeamId) ? userTeamId : sortedByRating[4] ?? sortedByRating[0],
  });
}

export function loadCompetitions(): CompetitionSave[] {
  let list: CompetitionSave[] = [];
  let dirty = false;
  const validTeamIds = new Set(getAllTeams().map((t) => t.id));
  try {
    const raw = storageGet(COMP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed.filter(
          (c) => c && c.id && Array.isArray(c.teamIds) && Array.isArray(c.fixtures)
        );
      }
    }
  } catch {
    list = [];
  }

  // Migrate legacy preset leagues referencing removed old preset team IDs to the new 24-team 甲10/乙14 league
  const beforeLen = list.length;
  list = list.filter((c) => {
    const isOldPreset =
      c.isPreset ||
      c.id === 'preset_campus_10_league' ||
      c.id === 'preset_campus_tiered_league';
    if (isOldPreset && c.teamIds.some((id) => !validTeamIds.has(id))) {
      dirty = true;
      return false;
    }
    return true;
  });
  if (list.length !== beforeLen) dirty = true;

  // Ensure the default 24-team 甲10/乙14 preset league exists
  if (list.length === 0) {
    const preset = createPresetTieredLeague();
    list = [preset];
    dirty = true;
  }
  if (dirty) {
    saveCompetitions(list);
  }
  return list;
}

export function saveCompetitions(list: CompetitionSave[]) {
  storageSet(COMP_STORAGE_KEY, JSON.stringify(list));
}

export function upsertCompetition(comp: CompetitionSave): CompetitionSave[] {
  const list = loadCompetitions();
  const idx = list.findIndex((c) => c.id === comp.id);
  if (idx >= 0) {
    list[idx] = comp;
  } else {
    list.unshift(comp);
  }
  saveCompetitions(list);
  return list;
}

export function deleteCompetition(compId: string): CompetitionSave[] {
  let list = loadCompetitions().filter((c) => c.id !== compId);
  if (list.length === 0) {
    list = [createPresetTenTeamLeague()];
  }
  saveCompetitions(list);
  return list;
}

export function getActiveUserFixture(comp: CompetitionSave): CompetitionFixture | null {
  if (comp.finished) return null;
  const roundFixtures = comp.fixtures.filter(
    (f) => f.roundIndex === comp.currentRound && !f.played
  );
  if (roundFixtures.length === 0) return null;
  if (comp.userTeamId) {
    const mine = roundFixtures.find(
      (f) => f.homeTeamId === comp.userTeamId || f.awayTeamId === comp.userTeamId
    );
    if (mine) return mine;
    // If user's team has a bye this round, surface a match in their own division first
    const userDiv = getTeamDivision(comp, comp.userTeamId);
    if (userDiv) {
      const sameDiv = roundFixtures.find((f) => f.divisionId === userDiv.id);
      if (sameDiv) return sameDiv;
    }
  }
  return roundFixtures[0];
}

function getTeamSafe(id: string): TeamData {
  const all = getAllTeams();
  return all.find((t) => t.id === id) ?? getTeamById(id);
}

function pickWeightedScorer(team: TeamData, mode: PitchMode) {
  const pool =
    mode === '8v8'
      ? team.players.filter((p) => p.inEightSide && p.role !== 'GK')
      : team.players.filter((p) => p.role !== 'GK');
  const candidates = pool.length > 0 ? pool : team.players;

  const weights = candidates.map((p) => {
    const roleW = p.role === 'FWD' ? 3.4 : p.role === 'MID' ? 1.8 : 0.55;
    const statW = Math.max(
      1,
      p.detailed.shotAccuracy * 0.65 + p.detailed.speed * 0.25 + p.ovr * 0.35
    );
    return roleW * statW;
  });
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let roll = Math.random() * total;
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates[0];
}

function pickWeightedAssister(team: TeamData, mode: PitchMode, excludeId: string) {
  const pool =
    mode === '8v8'
      ? team.players.filter((p) => p.inEightSide && p.id !== excludeId)
      : team.players.filter((p) => p.id !== excludeId);
  const candidates = pool.filter((p) => p.role !== 'GK');
  if (candidates.length === 0) return null;

  const weights = candidates.map((p) => {
    const roleW = p.role === 'MID' ? 2.8 : p.role === 'FWD' ? 1.9 : 0.85;
    const statW = Math.max(
      1,
      p.detailed.passAccuracy * 0.55 + p.detailed.vision * 0.45 + p.ovr * 0.25
    );
    return roleW * statW;
  });
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let roll = Math.random() * total;
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates[0];
}

export function simulatePenaltyShootout(
  home: TeamData,
  away: TeamData
): { penHome: number; penAway: number } {
  const hSkill = 0.68 + (home.avgOvr / 30) * 0.16;
  const aSkill = 0.68 + (away.avgOvr / 30) * 0.16;
  let ph = 0;
  let pa = 0;

  for (let kick = 0; kick < 5; kick++) {
    if (Math.random() < hSkill) ph++;
    const remH = 4 - kick;
    const remA = 5 - kick;
    if (ph > pa + remA || pa > ph + remH) break;
    if (Math.random() < aSkill) pa++;
    const remA2 = 4 - kick;
    if (ph > pa + remA2 || pa > ph + remH) break;
  }

  let sudden = 0;
  while (ph === pa && sudden < 12) {
    const hHit = Math.random() < hSkill;
    const aHit = Math.random() < aSkill;
    if (hHit) ph++;
    if (aHit) pa++;
    sudden++;
  }
  if (ph === pa) {
    if (Math.random() < 0.5) ph++;
    else pa++;
  }
  return { penHome: ph, penAway: pa };
}

function recordPlayerStat(
  comp: CompetitionSave,
  team: TeamData,
  playerId: string,
  playerName: string,
  playerNumber: number,
  ovr: number,
  addGoals: number,
  addAssists: number,
  addMatches: number
) {
  const cur = comp.playerStats[playerId];
  if (cur) {
    cur.goals += addGoals;
    cur.assists += addAssists;
    cur.matches += addMatches;
  } else {
    comp.playerStats[playerId] = {
      playerId,
      playerName,
      playerNumber,
      teamId: team.id,
      teamShortName: team.shortName,
      ovr,
      goals: addGoals,
      assists: addAssists,
      matches: addMatches,
    };
  }
}

/**
 * Simulates a single fixture realistically using both teams' real ratings & player attributes.
 */
export function simulateSingleFixture(comp: CompetitionSave, fixture: CompetitionFixture) {
  if (fixture.played) return;
  const home = getTeamSafe(fixture.homeTeamId);
  const away = getTeamSafe(fixture.awayTeamId);

  const hPow = home.avgOvr * 0.68 + home.maxOvr * 0.32 + 0.6; // slight home pitch edge
  const aPow = away.avgOvr * 0.68 + away.maxOvr * 0.32;
  const diff = (hPow - aPow) / 8;

  const sampleGoals = (lambda: number) => {
    const L = Math.exp(-Math.max(0.18, Math.min(4.8, lambda)));
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= Math.random();
    } while (p > L && k < 8);
    return k - 1;
  };

  const modeBoost = comp.mode === '8v8' ? 1.24 : 1.0;
  const hLambda = Math.max(0.35, (1.32 + diff * 0.62) * modeBoost);
  const aLambda = Math.max(0.32, (1.18 - diff * 0.58) * modeBoost);

  const hs = sampleGoals(hLambda);
  const as = sampleGoals(aLambda);

  const goals: FixtureGoal[] = [];
  for (let i = 0; i < hs; i++) {
    const sc = pickWeightedScorer(home, comp.mode);
    const asst = Math.random() < 0.72 ? pickWeightedAssister(home, comp.mode, sc.id) : null;
    goals.push({
      minute: Math.max(1, Math.min(90, Math.floor(Math.random() * 90) + 1)),
      team: 'home',
      scorerId: sc.id,
      scorerName: sc.name,
      assistId: asst?.id,
      assistName: asst?.name,
    });
  }
  for (let i = 0; i < as; i++) {
    const sc = pickWeightedScorer(away, comp.mode);
    const asst = Math.random() < 0.72 ? pickWeightedAssister(away, comp.mode, sc.id) : null;
    goals.push({
      minute: Math.max(1, Math.min(90, Math.floor(Math.random() * 90) + 1)),
      team: 'away',
      scorerId: sc.id,
      scorerName: sc.name,
      assistId: asst?.id,
      assistName: asst?.name,
    });
  }
  goals.sort((a, b) => a.minute - b.minute);

  fixture.homeScore = hs;
  fixture.awayScore = as;
  fixture.goals = goals;
  fixture.played = true;

  if (comp.type === 'cup') {
    if (hs > as) {
      fixture.winnerId = fixture.homeTeamId;
    } else if (as > hs) {
      fixture.winnerId = fixture.awayTeamId;
    } else {
      const pen = simulatePenaltyShootout(home, away);
      fixture.penHome = pen.penHome;
      fixture.penAway = pen.penAway;
      fixture.winnerId = pen.penHome > pen.penAway ? fixture.homeTeamId : fixture.awayTeamId;
    }
  }

  // Update player leaderboards
  for (const g of goals) {
    const team = g.team === 'home' ? home : away;
    const sc = team.players.find((p) => p.id === g.scorerId);
    if (sc && !g.isOwnGoal) {
      recordPlayerStat(comp, team, sc.id, sc.name, sc.number, sc.ovr, 1, 0, 0);
    }
    if (g.assistId) {
      const asst = team.players.find((p) => p.id === g.assistId);
      if (asst) {
        recordPlayerStat(comp, team, asst.id, asst.name, asst.number, asst.ovr, 0, 1, 0);
      }
    }
  }
}

/**
 * Records a human-played match result into the competition, then simulates remaining fixtures in that round
 * and advances the round / knockout bracket automatically.
 */
export function recordPlayedMatchResult(
  comp: CompetitionSave,
  fixtureId: string,
  state: MatchState
): CompetitionFixture | null {
  const fixture = comp.fixtures.find((f) => f.id === fixtureId);
  if (!fixture || fixture.played) return null;

  const home = getTeamSafe(fixture.homeTeamId);
  const away = getTeamSafe(fixture.awayTeamId);

  fixture.homeScore = state.homeScore;
  fixture.awayScore = state.awayScore;
  fixture.played = true;

  // Build goals list from match events & player entities
  const goals: FixtureGoal[] = [];
  for (const ev of state.events) {
    if (ev.type !== 'goal') continue;
    const team = ev.team === 'home' ? home : away;
    const sc = team.players.find((p) => p.number === ev.playerNumber && p.name === ev.playerName);
    goals.push({
      minute: ev.minute,
      team: ev.team,
      scorerId: sc?.id ?? `${ev.team}_${ev.playerNumber}`,
      scorerName: ev.playerName,
      isOwnGoal: Boolean(ev.detail?.includes('乌龙')),
    });
  }
  fixture.goals = goals;

  // Sync actual player goals & assists from MatchState
  for (const p of state.players) {
    if (p.goals > 0 || p.assists > 0) {
      const team = p.team === 'home' ? home : away;
      recordPlayerStat(
        comp,
        team,
        p.profile.id,
        p.profile.name,
        p.profile.number,
        p.profile.ovr,
        p.goals,
        p.assists,
        1
      );
    }
  }

  // Cup tie-breaker: automatic penalty shootout if level after full time
  if (comp.type === 'cup') {
    if (fixture.homeScore > fixture.awayScore) {
      fixture.winnerId = fixture.homeTeamId;
    } else if (fixture.awayScore > fixture.homeScore) {
      fixture.winnerId = fixture.awayTeamId;
    } else {
      const pen = simulatePenaltyShootout(home, away);
      fixture.penHome = pen.penHome;
      fixture.penAway = pen.penAway;
      fixture.winnerId = pen.penHome > pen.penAway ? fixture.homeTeamId : fixture.awayTeamId;
    }
  }

  // Simulate all other unplayed fixtures in the current round
  advanceRoundIfReady(comp, true);
  upsertCompetition(comp);
  return fixture;
}

/**
 * Simulates the remaining fixtures of the current round and advances to the next round or crowns champion.
 */
export function advanceRoundIfReady(comp: CompetitionSave, simRestOfRound: boolean) {
  if (comp.finished) return;
  const roundFixtures = comp.fixtures.filter((f) => f.roundIndex === comp.currentRound);

  if (simRestOfRound) {
    for (const f of roundFixtures) {
      if (!f.played) simulateSingleFixture(comp, f);
    }
  }

  const allDone = roundFixtures.length > 0 && roundFixtures.every((f) => f.played);
  if (!allDone) return;

  if (comp.type === 'league') {
    if (comp.currentRound + 1 >= comp.totalRounds) {
      comp.finished = true;
      const topDiv = getCompetitionDivisions(comp)[0];
      const table = computeLeagueStandings(comp, topDiv?.id);
      comp.championTeamId = table[0]?.teamId;
    } else {
      comp.currentRound++;
    }
  } else {
    // Cup: generate next knockout round from winners
    const winners = roundFixtures.map((f) => f.winnerId!).filter(Boolean);
    if (winners.length <= 1) {
      comp.finished = true;
      comp.championTeamId = winners[0];
    } else {
      const nextRound = comp.currentRound + 1;
      const nextMatches = Math.floor(winners.length / 2);
      const label = getCupRoundLabel(nextMatches);
      for (let i = 0; i < nextMatches; i++) {
        comp.fixtures.push({
          id: `cup_r${nextRound}_m${i}_${winners[i * 2]}_${winners[i * 2 + 1]}`,
          roundIndex: nextRound,
          roundLabel: label,
          homeTeamId: winners[i * 2],
          awayTeamId: winners[i * 2 + 1],
          played: false,
          homeScore: 0,
          awayScore: 0,
          goals: [],
        });
      }
      comp.currentRound = nextRound;
    }
  }
}

export function simulateCurrentRound(comp: CompetitionSave) {
  advanceRoundIfReady(comp, true);
  upsertCompetition(comp);
}

/**
 * Previews all promotions & relegations that will occur at the end of a finished league season.
 */
export function computePromotionMovements(comp: CompetitionSave): PromotionMovement[] {
  if (comp.type !== 'league') return [];
  const divs = getCompetitionDivisions(comp);
  if (divs.length < 2) return [];

  const configured = comp.promoteCount ?? 1;
  const tables = divs.map((d) => computeLeagueStandings(comp, d.id));
  const movements: PromotionMovement[] = [];

  for (let i = 0; i < divs.length - 1; i++) {
    const upper = divs[i];
    const lower = divs[i + 1];
    const upperTable = tables[i];
    const lowerTable = tables[i + 1];
    const k = getEffectivePromoteCount(upperTable.length, lowerTable.length, configured);
    if (k <= 0) continue;

    const relegated = upperTable.slice(-k);
    const promoted = lowerTable.slice(0, k);

    for (const r of promoted) {
      movements.push({
        teamId: r.teamId,
        fromDivisionId: lower.id,
        fromDivisionName: lower.name,
        toDivisionId: upper.id,
        toDivisionName: upper.name,
        direction: 'up',
      });
    }
    for (const r of relegated) {
      movements.push({
        teamId: r.teamId,
        fromDivisionId: upper.id,
        fromDivisionName: upper.name,
        toDivisionId: lower.id,
        toDivisionName: lower.name,
        direction: 'down',
      });
    }
  }

  return movements;
}

/**
 * Archives the finished season, applies promotion & relegation across all league divisions,
 * regenerates fixtures, and starts Season N+1 seamlessly!
 */
export function startNextSeason(comp: CompetitionSave): CompetitionSave {
  const curSeason = comp.season ?? 1;
  const topScorer = getTopScorers(comp, 1)[0];
  const topAssister = getTopAssisters(comp, 1)[0];
  const history = [...(comp.seasonHistory ?? [])];

  if (comp.type === 'league') {
    const divs = getCompetitionDivisions(comp);
    const tables = divs.map((d) => computeLeagueStandings(comp, d.id));
    const movements = computePromotionMovements(comp);

    const divisionChampions = divs
      .map((d, idx) => ({
        divisionId: d.id,
        divisionName: d.name,
        championTeamId: tables[idx][0]?.teamId ?? d.teamIds[0],
      }))
      .filter((x) => Boolean(x.championTeamId));

    let userDivisionName: string | undefined;
    let userRank: number | undefined;
    if (comp.userTeamId) {
      for (let i = 0; i < divs.length; i++) {
        const rankIdx = tables[i].findIndex((r) => r.teamId === comp.userTeamId);
        if (rankIdx >= 0) {
          userDivisionName = divs[i].name;
          userRank = rankIdx + 1;
          break;
        }
      }
    }

    history.unshift({
      season: curSeason,
      topChampionTeamId: divisionChampions[0]?.championTeamId,
      divisionChampions,
      topScorer: topScorer
        ? {
            playerName: topScorer.playerName,
            teamShortName: topScorer.teamShortName,
            goals: topScorer.goals,
          }
        : undefined,
      topAssister: topAssister
        ? {
            playerName: topAssister.playerName,
            teamShortName: topAssister.teamShortName,
            assists: topAssister.assists,
          }
        : undefined,
      userTeamId: comp.userTeamId,
      userDivisionName,
      userRank,
      movements,
    });

    // Build next-season division rosters atomically from end-of-season tables
    const configured = comp.promoteCount ?? 1;
    const nextDivisions: LeagueDivision[] = divs.map((d, i) => {
      const tableIds = tables[i].map((r) => r.teamId);
      const promoOut =
        i > 0
          ? getEffectivePromoteCount(tables[i - 1].length, tables[i].length, configured)
          : 0;
      const relegOut =
        i < divs.length - 1
          ? getEffectivePromoteCount(tables[i].length, tables[i + 1].length, configured)
          : 0;

      const staying = tableIds.slice(promoOut, tableIds.length - relegOut);
      const relegatedIn =
        i > 0
          ? tables[i - 1]
              .slice(-getEffectivePromoteCount(tables[i - 1].length, tables[i].length, configured))
              .map((r) => r.teamId)
          : [];
      const promotedIn =
        i < divs.length - 1
          ? tables[i + 1]
              .slice(0, getEffectivePromoteCount(tables[i].length, tables[i + 1].length, configured))
              .map((r) => r.teamId)
          : [];

      return {
        id: d.id,
        name: d.name,
        tier: i,
        teamIds: [...relegatedIn, ...staying, ...promotedIn],
      };
    });

    const gen = generateMultiDivisionLeagueFixtures(nextDivisions, comp.doubleRound);
    const updated: CompetitionSave = {
      ...comp,
      season: curSeason + 1,
      divisions: nextDivisions,
      teamIds: nextDivisions.flatMap((d) => d.teamIds),
      seasonHistory: history,
      lastSeasonMovements: movements,
      currentRound: 0,
      totalRounds: gen.totalRounds,
      fixtures: gen.fixtures,
      playerStats: {},
      finished: false,
      championTeamId: undefined,
    };
    upsertCompetition(updated);
    return updated;
  }

  // Cup next edition
  history.unshift({
    season: curSeason,
    topChampionTeamId: comp.championTeamId,
    divisionChampions: comp.championTeamId
      ? [{ divisionId: 'cup', divisionName: comp.name, championTeamId: comp.championTeamId }]
      : [],
    topScorer: topScorer
      ? {
          playerName: topScorer.playerName,
          teamShortName: topScorer.teamShortName,
          goals: topScorer.goals,
        }
      : undefined,
    topAssister: topAssister
      ? {
          playerName: topAssister.playerName,
          teamShortName: topAssister.teamShortName,
          assists: topAssister.assists,
        }
      : undefined,
    userTeamId: comp.userTeamId,
    movements: [],
  });
  const cupGen = generateCupFirstRound(comp.teamIds);
  const updatedCup: CompetitionSave = {
    ...comp,
    season: curSeason + 1,
    seasonHistory: history,
    lastSeasonMovements: [],
    currentRound: 0,
    totalRounds: cupGen.totalRounds,
    fixtures: cupGen.fixtures,
    playerStats: {},
    finished: false,
    championTeamId: undefined,
  };
  upsertCompetition(updatedCup);
  return updatedCup;
}

export function computeLeagueStandings(
  comp: CompetitionSave,
  divisionId?: string
): StandingRow[] {
  const divs = getCompetitionDivisions(comp);
  const targetDiv = divisionId
    ? divs.find((d) => d.id === divisionId) ?? divs[0]
    : divs[0];
  const teamIds = targetDiv ? targetDiv.teamIds : comp.teamIds;
  const teamSet = new Set(teamIds);

  const map = new Map<string, StandingRow>();
  for (const tid of teamIds) {
    map.set(tid, {
      teamId: tid,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      gf: 0,
      ga: 0,
      gd: 0,
      points: 0,
      form: [],
    });
  }

  const sortedPlayed = comp.fixtures
    .filter((f) => {
      if (!f.played) return false;
      if (targetDiv && comp.divisions && comp.divisions.length > 1) {
        if (f.divisionId) return f.divisionId === targetDiv.id;
      }
      return teamSet.has(f.homeTeamId) && teamSet.has(f.awayTeamId);
    })
    .sort((a, b) => a.roundIndex - b.roundIndex);

  for (const f of sortedPlayed) {
    const h = map.get(f.homeTeamId);
    const a = map.get(f.awayTeamId);
    if (!h || !a) continue;
    h.played++;
    a.played++;
    h.gf += f.homeScore;
    h.ga += f.awayScore;
    a.gf += f.awayScore;
    a.ga += f.homeScore;
    if (f.homeScore > f.awayScore) {
      h.won++;
      h.points += 3;
      h.form.push('W');
      a.lost++;
      a.form.push('L');
    } else if (f.homeScore < f.awayScore) {
      a.won++;
      a.points += 3;
      a.form.push('W');
      h.lost++;
      h.form.push('L');
    } else {
      h.drawn++;
      a.drawn++;
      h.points += 1;
      a.points += 1;
      h.form.push('D');
      a.form.push('D');
    }
  }

  const rows = Array.from(map.values()).map((r) => ({
    ...r,
    gd: r.gf - r.ga,
    form: r.form.slice(-5),
  }));

  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.gd !== a.gd) return b.gd - a.gd;
    if (b.gf !== a.gf) return b.gf - a.gf;
    return a.teamId.localeCompare(b.teamId);
  });
  return rows;
}

export function getTopScorers(comp: CompetitionSave, limit = 15): CompetitionPlayerStat[] {
  return Object.values(comp.playerStats)
    .filter((s) => s.goals > 0)
    .sort((a, b) => b.goals - a.goals || b.assists - a.assists || b.ovr - a.ovr)
    .slice(0, limit);
}

export function getTopAssisters(comp: CompetitionSave, limit = 15): CompetitionPlayerStat[] {
  return Object.values(comp.playerStats)
    .filter((s) => s.assists > 0)
    .sort((a, b) => b.assists - a.assists || b.goals - a.goals || b.ovr - a.ovr)
    .slice(0, limit);
}

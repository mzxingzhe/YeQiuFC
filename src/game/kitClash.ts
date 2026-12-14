import { TeamKit } from './types';

interface RGB {
  r: number;
  g: number;
  b: number;
}

const PITCH_GREEN_HEX = '#248644';

function parseHex(hex: string): RGB {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 0,
      g: parseInt(clean[1] + clean[1], 16) || 0,
      b: parseInt(clean[2] + clean[2], 16) || 0,
    };
  }
  const full = clean.padEnd(6, '0').slice(0, 6);
  return {
    r: parseInt(full.slice(0, 2), 16) || 0,
    g: parseInt(full.slice(2, 4), 16) || 0,
    b: parseInt(full.slice(4, 6), 16) || 0,
  };
}

/**
 * Redmean perceptual RGB color distance (0..~765).
 * Much closer to human jersey contrast judgment than raw Euclidean RGB.
 */
export function colorDistance(hexA: string, hexB: string): number {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  const rMean = (a.r + b.r) / 2;
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  const wr = 2 + rMean / 256;
  const wg = 4;
  const wb = 2 + (255 - rMean) / 256;
  return Math.sqrt(wr * dr * dr + wg * dg * dg + wb * db * db);
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function readableTextOn(bgHex: string): string {
  return relativeLuminance(bgHex) > 0.62 ? '#0f172a' : '#ffffff';
}

const AWAY_PALETTE: Array<{ primary: string; shorts: string; fallbackTrim: string }> = [
  { primary: '#f8fafc', shorts: '#1e293b', fallbackTrim: '#334155' }, // Classic away white
  { primary: '#fde047', shorts: '#1e293b', fallbackTrim: '#854d0e' }, // Bright yellow
  { primary: '#18181b', shorts: '#f8fafc', fallbackTrim: '#e2e8f0' }, // Obsidian black
  { primary: '#dc2626', shorts: '#ffffff', fallbackTrim: '#fef2f2' }, // Crimson red
  { primary: '#2563eb', shorts: '#ffffff', fallbackTrim: '#dbeafe' }, // Royal blue
  { primary: '#bae6fd', shorts: '#0f172a', fallbackTrim: '#0369a1' }, // Ice sky blue
  { primary: '#f97316', shorts: '#1e293b', fallbackTrim: '#fff7ed' }, // Vivid orange
  { primary: '#a855f7', shorts: '#ffffff', fallbackTrim: '#f3e8ff' }, // Electric violet
];

const GK_PALETTE = [
  '#38bdf8', // Bright cyan
  '#facc15', // High-vis yellow
  '#fb7185', // Coral pink
  '#f97316', // Bright orange
  '#c084fc', // Lavender purple
  '#f8fafc', // Crisp white
  '#111827', // Classic black
];

function pickDistinctColor(
  candidates: string[],
  avoidList: string[],
  extraWeightOnPitch = true
): string {
  let best = candidates[0];
  let bestScore = -Infinity;
  for (const c of candidates) {
    let minAvoid = Infinity;
    for (const av of avoidList) {
      const d = colorDistance(c, av);
      if (d < minAvoid) minAvoid = d;
    }
    const pitchDist = colorDistance(c, PITCH_GREEN_HEX);
    const score = minAvoid + (extraWeightOnPitch ? Math.min(220, pitchDist) * 0.32 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export interface ResolvedMatchKits {
  homeKit: TeamKit;
  awayKit: TeamKit;
  awaySwapped: boolean;
}

const OUTFIELD_CLASH_THRESHOLD = 172;
const GK_CLASH_THRESHOLD = 142;

/**
 * Automatically detects jersey color clashes between Home and Away teams (as well as Goalkeepers)
 * and resolves a crisp, high-contrast away kit while preserving team trim identity.
 */
export function resolveMatchKits(rawHome: TeamKit, rawAway: TeamKit): ResolvedMatchKits {
  const homeKit: TeamKit = { ...rawHome };
  const awayKit: TeamKit = { ...rawAway };
  let awaySwapped = false;

  const primaryDist = colorDistance(homeKit.primary, awayKit.primary);
  if (primaryDist < OUTFIELD_CLASH_THRESHOLD) {
    awaySwapped = true;

    // 1. Prefer inverting the away team's secondary color if it cleanly separates from both home & pitch
    const invPrimary = rawAway.secondary;
    const canInvert =
      colorDistance(invPrimary, homeKit.primary) >= 210 &&
      colorDistance(invPrimary, PITCH_GREEN_HEX) >= 150;

    if (canInvert) {
      const trim =
        colorDistance(rawAway.primary, invPrimary) >= 110
          ? rawAway.primary
          : readableTextOn(invPrimary);
      awayKit.primary = invPrimary;
      awayKit.secondary = trim;
      awayKit.numberColor = readableTextOn(invPrimary);
      awayKit.shorts = relativeLuminance(invPrimary) > 0.65 ? rawAway.primary : '#f8fafc';
      awayKit.accent = invPrimary;
    } else {
      // 2. Choose the highest-contrast classic away kit against home primary + grass pitch
      let bestEntry = AWAY_PALETTE[0];
      let bestScore = -Infinity;
      for (const entry of AWAY_PALETTE) {
        const dHome = colorDistance(entry.primary, homeKit.primary);
        const dPitch = colorDistance(entry.primary, PITCH_GREEN_HEX);
        const score = dHome * 1.15 + Math.min(240, dPitch) * 0.45;
        if (score > bestScore) {
          bestScore = score;
          bestEntry = entry;
        }
      }
      const trim =
        colorDistance(rawAway.primary, bestEntry.primary) >= 120
          ? rawAway.primary
          : bestEntry.fallbackTrim;
      awayKit.primary = bestEntry.primary;
      awayKit.secondary = trim;
      awayKit.numberColor = readableTextOn(bestEntry.primary);
      awayKit.shorts = bestEntry.shorts;
      awayKit.accent = bestEntry.primary;
    }
  }

  // 3. Ensure Home GK does not clash with either outfield jersey
  const homeGkAvoid = [homeKit.primary, awayKit.primary];
  if (homeGkAvoid.some((c) => colorDistance(homeKit.gkColor, c) < GK_CLASH_THRESHOLD)) {
    homeKit.gkColor = pickDistinctColor(GK_PALETTE, homeGkAvoid, true);
  }

  // 4. Ensure Away GK does not clash with either outfield jersey OR Home GK
  const awayGkAvoid = [homeKit.primary, awayKit.primary, homeKit.gkColor];
  if (awayGkAvoid.some((c) => colorDistance(awayKit.gkColor, c) < GK_CLASH_THRESHOLD)) {
    awayKit.gkColor = pickDistinctColor(GK_PALETTE, awayGkAvoid, true);
  }

  return { homeKit, awayKit, awaySwapped };
}

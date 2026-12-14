import { getTeamById } from '../data/teams';
import {
  findAssistedPassTarget,
  getPlayerDisplayName,
  getTierColor,
  isGkHoldingBall,
  isPickupBlackBoxPlayer,
} from './engine';
import { resolveMatchKits } from './kitClash';
import { HumanController, MatchState, PlayerEntity, TeamKit, getRatingTier } from './types';

export interface RenderOptions {
  showAllNames: boolean;
  mouseWorldX: number;
  mouseWorldY: number;
  mouseActive: boolean;
  highBallMod: boolean;
  isTouchMode?: boolean;
  perfMode?: boolean;
  aimMoveX?: number;
  aimMoveY?: number;
  tapFeedback?: { worldX: number; worldY: number; timer: number; color: string } | null;
}

export interface CameraView {
  camX: number;
  camY: number;
  ppm: number;
}

const FONT_STACK =
  '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif';

const SKIN_TONES = ['#f5cba7', '#f0bf97', '#e7b185', '#f6d2b4', '#dead82'];
const HAIR_TONES = ['#1a1817', '#26211e', '#141518', '#332922', '#201c19'];

// Module-level render caches to avoid per-frame allocations, text shaping, and static pitch overdraw
interface StaticPitchCache {
  key: string;
  canvas: HTMLCanvasElement;
  padX: number;
  padY: number;
  worldW: number;
  worldH: number;
  ppm: number;
}
let staticPitchCache: StaticPitchCache | null = null;
const textWidthCache = new Map<string, number>();
const ctrlByPlayerMap = new Map<string, HumanController>();
let cachedKitKey = '';
let cachedMatchKits: { homeKit: TeamKit; awayKit: TeamKit } | null = null;

function measureTextCached(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  const key = `${font}|${text}`;
  const hit = textWidthCache.get(key);
  if (hit !== undefined) return hit;
  ctx.font = font;
  const w = ctx.measureText(text).width;
  if (textWidthCache.size > 600) textWidthCache.clear();
  textWidthCache.set(key, w);
  return w;
}

function getOrBuildStaticPitch(state: MatchState, ppm: number, perfMode: boolean): StaticPitchCache | null {
  if (typeof document === 'undefined') return null;
  const { pitch } = state;
  const padX = pitch.mode === '11v11' ? 14 : 11;
  const padY = pitch.mode === '11v11' ? 13 : 10;
  const worldW = pitch.width + padX * 2;
  const worldH = pitch.height + padY * 2;
  const ppmRounded = Math.round(ppm * 20) / 20;
  const baseScale = perfMode ? 1 : Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 1.5);
  const maxTexDim = perfMode ? 1920 : 2560;
  const cssW = Math.max(64, Math.ceil(worldW * ppmRounded));
  const cssH = Math.max(64, Math.ceil(worldH * ppmRounded));
  const scale = Math.min(baseScale, maxTexDim / Math.max(cssW, cssH));
  const key = `${pitch.mode}|${pitch.width}x${pitch.height}|${ppmRounded}|${scale.toFixed(2)}`;

  if (staticPitchCache && staticPitchCache.key === key) {
    return staticPitchCache;
  }

  const off = document.createElement('canvas');
  off.width = Math.max(64, Math.ceil(cssW * scale));
  off.height = Math.max(64, Math.ceil(cssH * scale));
  const octx = off.getContext('2d', { alpha: false });
  if (!octx) return null;
  octx.setTransform(scale, 0, 0, scale, 0, 0);

  const cToX = (wx: number) => (wx + padX) * ppmRounded;
  const cToY = (wy: number) => (wy + padY) * ppmRounded;
  drawSurroundings(octx, cssW, cssH, state, cToX, cToY, ppmRounded);
  drawPitch(octx, state, cToX, cToY, ppmRounded);

  staticPitchCache = {
    key,
    canvas: off,
    padX,
    padY,
    worldW,
    worldH,
    ppm: ppmRounded,
  };
  return staticPitchCache;
}

function hashId(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function computeCameraView(
  canvasWidth: number,
  canvasHeight: number,
  state: MatchState
): CameraView {
  const { pitch } = state;
  const baseScale = Math.min(canvasWidth / 74, canvasHeight / 46);
  const ppm = baseScale * (pitch.mode === '8v8' ? 1.18 : 0.96);

  const halfViewW = canvasWidth / (2 * ppm);
  const halfViewH = canvasHeight / (2 * ppm);
  const padX = pitch.mode === '11v11' ? 9 : 7;
  const padY = pitch.mode === '11v11' ? 8 : 6.5;

  let camX = state.cameraX;
  let camY = state.cameraY;

  if (halfViewW * 2 >= pitch.width + padX * 2) {
    camX = pitch.width / 2;
  } else {
    camX = Math.max(halfViewW - padX, Math.min(pitch.width + padX - halfViewW, camX));
  }
  if (halfViewH * 2 >= pitch.height + padY * 2) {
    camY = pitch.height / 2;
  } else {
    camY = Math.max(halfViewH - padY, Math.min(pitch.height + padY - halfViewH, camY));
  }
  return { camX, camY, ppm };
}

export function renderMatch(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  state: MatchState,
  opts: RenderOptions
) {
  const { pitch } = state;
  const perfMode = Boolean(opts.perfMode);
  const nowMs = performance.now();

  const homeTeam = getTeamById(state.config.homeTeamId);
  const awayTeam = getTeamById(state.config.awayTeamId);
  const kitKey = `${homeTeam.id}:${homeTeam.kit.primary}:${homeTeam.kit.secondary}|${awayTeam.id}:${awayTeam.kit.primary}:${awayTeam.kit.secondary}`;
  if (kitKey !== cachedKitKey || !cachedMatchKits) {
    cachedKitKey = kitKey;
    cachedMatchKits = resolveMatchKits(homeTeam.kit, awayTeam.kit);
  }
  const { homeKit, awayKit } = cachedMatchKits;

  ctrlByPlayerMap.clear();
  for (let i = 0; i < state.controllers.length; i++) {
    const c = state.controllers[i];
    if (c.controlledPlayerId) ctrlByPlayerMap.set(c.controlledPlayerId, c);
  }

  ctx.save();

  const { camX, camY, ppm } = computeCameraView(canvasWidth, canvasHeight, state);

  const shakeX = state.screenShake > 0 ? (Math.random() - 0.5) * state.screenShake * 14 : 0;
  const shakeY = state.screenShake > 0 ? (Math.random() - 0.5) * state.screenShake * 14 : 0;

  const toScreenX = (wx: number) => canvasWidth / 2 + (wx - camX) * ppm + shakeX;
  const toScreenY = (wy: number) => canvasHeight / 2 + (wy - camY) * ppm + shakeY;

  // 1 & 2. Surroundings + Pitch Grass & Markings (served from cached offscreen bitmap!)
  const cachedPitch = getOrBuildStaticPitch(state, ppm, perfMode);
  if (cachedPitch) {
    ctx.fillStyle = pitch.mode === '11v11' ? '#1b2420' : '#162922';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    ctx.drawImage(
      cachedPitch.canvas,
      toScreenX(-cachedPitch.padX),
      toScreenY(-cachedPitch.padY),
      cachedPitch.worldW * ppm,
      cachedPitch.worldH * ppm
    );
  } else {
    drawSurroundings(ctx, canvasWidth, canvasHeight, state, toScreenX, toScreenY, ppm);
    drawPitch(ctx, state, toScreenX, toScreenY, ppm);
  }

  // 2b. Offside Line
  if (state.offsideFlash) {
    const fl = state.offsideFlash;
    const lx = toScreenX(fl.lineX);
    const px = toScreenX(fl.playerX);
    const topY = toScreenY(0);
    const botY = toScreenY(pitch.height);
    const alpha = Math.min(1, fl.timer / 0.5);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
    ctx.fillRect(Math.min(lx, px), topY, Math.abs(px - lx), botY - topY);

    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(lx, topY);
    ctx.lineTo(lx, botY);
    ctx.stroke();

    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(px, topY);
    ctx.lineTo(px, botY);
    ctx.stroke();
    ctx.restore();
  }

  // 3. Manual Mouse Aiming Line & Reticle
  if (
    opts.mouseActive &&
    state.controllers.length > 0 &&
    state.phase === 'playing' &&
    !state.paused
  ) {
    const controlled = state.players.find((p) => p.id === state.controlledPlayerId);
    const msx = toScreenX(opts.mouseWorldX);
    const msy = toScreenY(opts.mouseWorldY);

    if (controlled && controlled.hasBall) {
      const psx = toScreenX(controlled.x);
      const psy = toScreenY(controlled.y);
      const isShoot = state.chargeAction === 'shoot';
      const isHighBall = !isShoot && (opts.highBallMod || state.chargeAction === 'lob');
      const aimColor = isShoot
        ? 'rgba(248, 113, 113, 0.88)'
        : isHighBall
        ? 'rgba(251, 191, 36, 0.9)'
        : 'rgba(134, 239, 172, 0.8)';

      ctx.save();
      ctx.strokeStyle = aimColor;
      ctx.lineWidth = state.chargeAction ? 2.4 : 1.7;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      if (isHighBall) {
        const midX = (psx + msx) / 2;
        const midY = (psy + msy) / 2 - Math.min(48, Math.hypot(msx - psx, msy - psy) * 0.22);
        ctx.moveTo(psx, psy);
        ctx.quadraticCurveTo(midX, midY, msx, msy);
      } else {
        ctx.moveTo(psx, psy);
        ctx.lineTo(msx, msy);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = aimColor;
      ctx.lineWidth = isHighBall ? 2.1 : 1.7;
      ctx.beginPath();
      ctx.ellipse(
        msx,
        msy,
        (isHighBall ? 1.05 : 0.56) * ppm,
        (isHighBall ? 0.82 : 0.44) * ppm,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      ctx.fillStyle = aimColor;
      ctx.beginPath();
      ctx.arc(msx, msy, 0.14 * ppm, 0, Math.PI * 2);
      ctx.fill();

      if (isHighBall) {
        drawPillTag(ctx, '高球落点', msx, msy - 1.3 * ppm, 'rgba(20, 28, 22, 0.84)', '#fde68a', 10.5);
      }
      ctx.restore();
    } else if (controlled) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(msx, msy, 0.42 * ppm, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3a-touch. Touch Assisted Target Highlight + Pitch Tap Ripple
  if (opts.isTouchMode && state.phase === 'playing' && !state.paused) {
    const controlled = state.players.find((p) => p.id === state.controlledPlayerId);
    if (controlled && controlled.hasBall) {
      const mx = opts.aimMoveX ?? 0;
      const my = opts.aimMoveY ?? 0;
      const isLob = state.chargeAction === 'lob' || opts.highBallMod;
      const target = findAssistedPassTarget(state, controlled, mx, my, isLob);
      if (target) {
        const psx = toScreenX(controlled.x);
        const psy = toScreenY(controlled.y);
        const tsx = toScreenX(target.x);
        const tsy = toScreenY(target.y);
        const color = isLob ? 'rgba(251, 191, 36, 0.82)' : 'rgba(134, 239, 172, 0.78)';
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(psx, psy);
        ctx.lineTo(tsx, tsy);
        ctx.stroke();
        ctx.setLineDash([]);

        const pulse = 1 + Math.sin(performance.now() * 0.01) * 0.07;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.ellipse(tsx, tsy + 0.25 * ppm, 1.05 * ppm * pulse, 0.65 * ppm * pulse, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (opts.tapFeedback && opts.tapFeedback.timer > 0) {
      const tf = opts.tapFeedback;
      const progress = 1 - Math.max(0, Math.min(1, tf.timer / 0.45));
      const tx = toScreenX(tf.worldX);
      const ty = toScreenY(tf.worldY);
      ctx.save();
      ctx.globalAlpha = (1 - progress) * 0.85;
      ctx.strokeStyle = tf.color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(tx, ty, (0.4 + progress * 1.35) * ppm, (0.28 + progress * 0.92) * ppm, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = tf.color;
      ctx.beginPath();
      ctx.arc(tx, ty, 0.16 * ppm, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 3b. Set-Piece Indicator Ring & Prompt
  if (state.setPieceLock && state.phase === 'playing') {
    const sp = state.setPieceLock;
    const sx = toScreenX(sp.spotX);
    const sy = toScreenY(sp.spotY);
    const wallR = (sp.type === 'throw_in' ? 2.4 : pitch.mode === '11v11' ? 9.15 : 7.0) * ppm;
    const typeName =
      sp.type === 'free_kick'
        ? '直接任意球'
        : sp.type === 'offside'
        ? '间接任意球'
        : sp.type === 'corner'
        ? '角球'
        : sp.type === 'goal_kick'
        ? '球门球'
        : '界外球(手抛)';
    ctx.save();
    ctx.strokeStyle =
      sp.type === 'throw_in' ? 'rgba(250, 204, 21, 0.52)' : 'rgba(186, 230, 253, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(sx, sy, wallR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    if (state.controlledPlayerId === sp.takerId) {
      const tip =
        sp.type === 'throw_in'
          ? opts.isTouchMode
            ? `${typeName} · 点按场内手抛或用传球键 / 顶部可换主罚`
            : `${typeName} · 左键短抛 / 空格+左键大力手抛 / Tab 换主罚`
          : opts.isTouchMode
          ? `${typeName} · 点按场地出球或使用传射键`
          : `${typeName} · 左键短传 / 空格+左键高球 / 右键射门`;
      const isTopEdge = sp.spotY < pitch.height / 2;
      const tipY = sp.type === 'throw_in' ? sy + (isTopEdge ? 2.8 : -2.6) * ppm : sy - 2.35 * ppm;
      drawPillTag(ctx, tip, sx, tipY, 'rgba(18, 24, 20, 0.88)', '#fef08a', 11.5);
    }
    ctx.restore();
  }

  // 3b2. Active Quick Tactical Run Command visual cue on targeted AI teammates
  for (const side of ['home', 'away'] as const) {
    const tac = state.tactics[side];
    if (!tac.activeCommand || tac.activeCommandTimer <= 0 || tac.activeCommandTargetIds.length === 0) continue;
    const color =
      tac.activeCommand === 'make_run'
        ? 'rgba(74, 222, 128, 0.78)'
        : tac.activeCommand === 'come_short'
        ? 'rgba(56, 189, 248, 0.78)'
        : 'rgba(250, 204, 21, 0.78)';
    const pulse = 1 + Math.sin(performance.now() * 0.012) * 0.14;
    for (const pid of tac.activeCommandTargetIds) {
      const pl = state.players.find((x) => x.id === pid && !x.sentOff);
      if (!pl) continue;
      const px = toScreenX(pl.x);
      const py = toScreenY(pl.y);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.0;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.ellipse(px, py + 0.25 * ppm, 1.1 * ppm * pulse, 0.68 * ppm * pulse, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  // 3c. Interactive Penalty Kick aiming / GK dive guide
  if (state.phase === 'penalty' && state.penalty) {
    const pen = state.penalty;
    const spX = toScreenX(pen.spotX);
    const spY = toScreenY(pen.spotY);
    const glX = toScreenX(pen.goalX);
    ctx.save();
    const localTakesPen = Boolean(pen.takenByHuman && pen.takerCtrlId === state.localCtrlId);
    const localDefendsPen = Boolean(pen.defendedByHuman && pen.gkCtrlId === state.localCtrlId);
    if (localTakesPen) {
      const targetY = opts.mouseActive
        ? Math.max(
            pen.spotY - pitch.goalWidth * 0.48,
            Math.min(pen.spotY + pitch.goalWidth * 0.48, opts.mouseWorldY)
          )
        : pen.spotY + (opts.aimMoveY ?? 0) * pitch.goalWidth * 0.44;
      const ty = toScreenY(targetY);
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.9)';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(spX, spY);
      ctx.lineTo(glX, ty);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(glX, ty, 0.52 * ppm, 0, Math.PI * 2);
      ctx.stroke();
      const tip = opts.isTouchMode ? '推摇杆选角后点主罚，或直接点按球门方向' : '移动鼠标选角，左键或右键主罚';
      drawPillTag(ctx, tip, spX, spY - 3.2 * ppm, 'rgba(18, 24, 20, 0.88)', '#fef08a', 12);
    } else if (localDefendsPen) {
      const diveLabel =
        pen.gkDiveDir === -1 ? '扑左侧' : pen.gkDiveDir === 1 ? '扑右侧' : '守中路';
      const tip = opts.isTouchMode
        ? `扑点方向：${diveLabel}（推摇杆或点右侧键切换）`
        : `扑点方向：${diveLabel}（移动鼠标或按 W/S 切换）`;
      drawPillTag(ctx, tip, spX, spY - 3.2 * ppm, 'rgba(18, 24, 20, 0.88)', '#bae6fd', 12);
    }
    ctx.restore();
  }

  // 3d. High-ball landing indicator when airborne
  if (state.ball.z > 0.85 && state.ball.ownerId === null) {
    const tLand = Math.max(
      0.08,
      (state.ball.vz + Math.sqrt(Math.max(0, state.ball.vz * state.ball.vz + 2 * 14.5 * state.ball.z))) / 14.5
    );
    const lx = state.ball.x + state.ball.vx * tLand * 0.85;
    const ly = state.ball.y + state.ball.vy * tLand * 0.85;
    const sx = toScreenX(lx);
    const sy = toScreenY(ly);
    ctx.save();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.74)';
    ctx.lineWidth = 1.9;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.ellipse(sx, sy, 1.05 * ppm, 0.72 * ppm, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 4. Sort active players by Y for clean 2.5D depth layering
  const sortedPlayers = state.players.filter((p) => !p.sentOff).sort((a, b) => a.y - b.y);
  for (const p of sortedPlayers) {
    const kit = p.team === 'home' ? homeKit : awayKit;
    drawPlayer(ctx, p, kit, state, toScreenX, toScreenY, ppm, opts.showAllNames, perfMode, nowMs);
  }

  // 4b. Draw On-Pitch Custom Referee (matching 2.5D character style)
  drawReferee(ctx, state, toScreenX, toScreenY, ppm, opts.showAllNames);

  // 5. Ball
  drawBall(ctx, state, toScreenX, toScreenY, ppm, perfMode);

  // 6. Goals
  drawGoals(ctx, state, toScreenX, toScreenY, ppm);

  // 7. Floating callouts
  drawCallouts(ctx, state, toScreenX, toScreenY);

  ctx.restore();

  // 8. Minimap Radar
  drawMinimap(ctx, canvasWidth, canvasHeight, state, homeKit, awayKit, Boolean(opts.isTouchMode), perfMode);
}

function drawPillTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  bg: string,
  fg: string,
  fontSize = 11
) {
  ctx.save();
  const font = `600 ${fontSize}px ${FONT_STACK}`;
  const tw = measureTextCached(ctx, font, text);
  ctx.font = font;
  const padX = 9;
  const w = tw + padX * 2;
  const h = fontSize + 8;
  ctx.fillStyle = bg;
  roundRectPath(ctx, cx - w / 2, cy - h / 2, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 0.5);
  ctx.restore();
}

function drawSurroundings(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  state: MatchState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  ppm: number
) {
  const { pitch } = state;

  if (pitch.mode === '11v11') {
    ctx.fillStyle = '#1b2420';
    ctx.fillRect(0, 0, cw, ch);

    // Classic brick-red campus running track
    const tx = toScreenX(-8.5);
    const ty = toScreenY(-7.2);
    const tw = (pitch.width + 17) * ppm;
    const th = (pitch.height + 14.4) * ppm;
    const rad = Math.min(tw, th) * 0.16;

    ctx.fillStyle = '#963b22';
    roundRectPath(ctx, tx, ty, tw, th, rad);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.24)';
    ctx.lineWidth = 1.1;
    for (let lane = 1; lane <= 4; lane++) {
      const off = lane * 1.15 * ppm;
      roundRectPath(ctx, tx + off, ty + off, tw - off * 2, th - off * 2, Math.max(8, rad - off));
      ctx.stroke();
    }

    // Inner turf verge
    ctx.fillStyle = '#1b6434';
    ctx.fillRect(
      toScreenX(-3.0),
      toScreenY(-2.4),
      (pitch.width + 6.0) * ppm,
      (pitch.height + 4.8) * ppm
    );

    // School bleachers
    const bX = toScreenX(18);
    const bY = toScreenY(-10.5);
    const bW = (pitch.width - 36) * ppm;
    const bH = 3.0 * ppm;
    ctx.fillStyle = '#2d3732';
    roundRectPath(ctx, bX, bY, bW, bH, 6);
    ctx.fill();
    ctx.fillStyle = '#3d4a43';
    ctx.fillRect(bX + 4, bY + bH * 0.34, bW - 8, bH * 0.22);
    ctx.fillRect(bX + 4, bY + bH * 0.68, bW - 8, bH * 0.2);

    // Subtle touchline board
    const boardW = pitch.width * 0.26 * ppm;
    const boardH = 1.3 * ppm;
    const boardX = toScreenX(pitch.width * 0.5) - boardW / 2;
    const boardY = toScreenY(-4.2);
    ctx.fillStyle = '#243a2b';
    roundRectPath(ctx, boardX, boardY, boardW, boardH, 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(232, 245, 234, 0.9)';
    ctx.font = `600 ${Math.max(10, Math.round(0.76 * ppm))}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('野球FC · 十一人制', toScreenX(pitch.width * 0.5), boardY + boardH / 2);
  } else {
    ctx.fillStyle = '#162922';
    ctx.fillRect(0, 0, cw, ch);

    ctx.fillStyle = '#195a33';
    roundRectPath(
      ctx,
      toScreenX(-3.5),
      toScreenY(-3.2),
      (pitch.width + 7.0) * ppm,
      (pitch.height + 6.4) * ppm,
      10
    );
    ctx.fill();

    ctx.strokeStyle = 'rgba(177, 242, 184, 0.48)';
    ctx.lineWidth = 2.4;
    roundRectPath(
      ctx,
      toScreenX(-3.5),
      toScreenY(-3.2),
      (pitch.width + 7.0) * ppm,
      (pitch.height + 6.4) * ppm,
      10
    );
    ctx.stroke();

    const treeSpots = [
      [-6, 4], [-6, 18], [-6, 36], [pitch.width + 6, 8],
      [pitch.width + 6, 26], [pitch.width + 6, 41],
      [12, -5.8], [34, -5.8], [56, -5.8],
    ];
    for (const [gx, gy] of treeSpots) {
      const sx = toScreenX(gx);
      const sy = toScreenY(gy);
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.beginPath();
      ctx.arc(sx + 4, sy + 5, 2.1 * ppm, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1b6d39';
      ctx.beginPath();
      ctx.arc(sx, sy, 2.0 * ppm, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2d8c4d';
      ctx.beginPath();
      ctx.arc(sx - 0.45 * ppm, sy - 0.45 * ppm, 1.15 * ppm, 0, Math.PI * 2);
      ctx.fill();
    }

    const boardW = pitch.width * 0.36 * ppm;
    const boardH = 1.2 * ppm;
    const boardX = toScreenX(pitch.width * 0.5) - boardW / 2;
    const boardY = toScreenY(-2.7);
    ctx.fillStyle = '#1c3b2c';
    roundRectPath(ctx, boardX, boardY, boardW, boardH, 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(232, 245, 234, 0.9)';
    ctx.font = `600 ${Math.max(10, Math.round(0.72 * ppm))}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('野球FC · 八人制人造草场', toScreenX(pitch.width * 0.5), boardY + boardH / 2);
  }
}

function drawPitch(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  ppm: number
) {
  const { pitch } = state;
  const px = toScreenX(0);
  const py = toScreenY(0);
  const pw = pitch.width * ppm;
  const ph = pitch.height * ppm;

  const stripes = pitch.mode === '11v11' ? 14 : 10;
  const stripeW = pw / stripes;
  const c1 = pitch.mode === '11v11' ? '#288b47' : '#259654';
  const c2 = pitch.mode === '11v11' ? '#237f40' : '#20884b';
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? c1 : c2;
    ctx.fillRect(px + i * stripeW, py, stripeW + 0.6, ph);
  }

  ctx.strokeStyle = 'rgba(248, 252, 248, 0.88)';
  ctx.lineWidth = Math.max(1.7, 0.13 * ppm);

  ctx.strokeRect(px, py, pw, ph);

  const midX = toScreenX(pitch.width / 2);
  const midY = toScreenY(pitch.height / 2);
  ctx.beginPath();
  ctx.moveTo(midX, py);
  ctx.lineTo(midX, py + ph);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(midX, midY, pitch.centerRadius * ppm, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#f8fcf8';
  ctx.beginPath();
  ctx.arc(midX, midY, 0.28 * ppm, 0, Math.PI * 2);
  ctx.fill();

  const penL = pitch.penaltyLength * ppm;
  const penW = pitch.penaltyWidth * ppm;
  const sixL = pitch.sixYardLength * ppm;
  const sixW = pitch.sixYardWidth * ppm;

  ctx.strokeRect(px, midY - penW / 2, penL, penW);
  ctx.strokeRect(px, midY - sixW / 2, sixL, sixW);
  ctx.beginPath();
  ctx.arc(toScreenX(pitch.penaltySpot), midY, 0.24 * ppm, 0, Math.PI * 2);
  ctx.fill();

  const arcR = pitch.centerRadius * ppm;
  const arcAngle = Math.acos(Math.min(1, (pitch.penaltyLength - pitch.penaltySpot) / pitch.centerRadius));
  ctx.beginPath();
  ctx.arc(toScreenX(pitch.penaltySpot), midY, arcR, -arcAngle, arcAngle);
  ctx.stroke();

  ctx.strokeRect(px + pw - penL, midY - penW / 2, penL, penW);
  ctx.strokeRect(px + pw - sixL, midY - sixW / 2, sixL, sixW);
  ctx.beginPath();
  ctx.arc(toScreenX(pitch.width - pitch.penaltySpot), midY, 0.24 * ppm, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(
    toScreenX(pitch.width - pitch.penaltySpot),
    midY,
    arcR,
    Math.PI - arcAngle,
    Math.PI + arcAngle
  );
  ctx.stroke();

  const cr = 1.0 * ppm;
  const corners: [number, number, number, number][] = [
    [px, py, 0, Math.PI / 2],
    [px + pw, py, Math.PI / 2, Math.PI],
    [px + pw, py + ph, Math.PI, Math.PI * 1.5],
    [px, py + ph, Math.PI * 1.5, Math.PI * 2],
  ];
  for (const [cx, cy, a1, a2] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, cr, a1, a2);
    ctx.stroke();
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(cx, cy, 0.22 * ppm, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawGoals(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  ppm: number
) {
  const { pitch } = state;
  const midY = toScreenY(pitch.height / 2);
  const gw = pitch.goalWidth * ppm;
  const gd = pitch.goalDepth * ppm;

  const drawSingleGoal = (isLeft: boolean) => {
    const gx = isLeft ? toScreenX(0) - gd : toScreenX(pitch.width);
    const gy = midY - gw / 2;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(gx, gy, gd, gw);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.lineWidth = 1;
    const step = Math.max(5, 0.55 * ppm);
    ctx.beginPath();
    for (let x = gx; x <= gx + gd; x += step) {
      ctx.moveTo(x, gy);
      ctx.lineTo(x, gy + gw);
    }
    for (let y = gy; y <= gy + gw; y += step) {
      ctx.moveTo(gx, y);
      ctx.lineTo(gx + gd, y);
    }
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(2.8, 0.22 * ppm);
    ctx.strokeRect(gx, gy, gd, gw);

    const postX = isLeft ? toScreenX(0) : toScreenX(pitch.width);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(postX, gy, 0.22 * ppm, 0, Math.PI * 2);
    ctx.arc(postX, gy + gw, 0.22 * ppm, 0, Math.PI * 2);
    ctx.fill();
  };

  drawSingleGoal(true);
  drawSingleGoal(false);
}

/**
 * Refined 2.5D top-down football character with layered shadow, animated boots,
 * broad-shoulder short-sleeve jersey with collar/sleeves, shaded head & hair,
 * perspective ground indicator ring, Material You pill nameplate & charge bar.
 */
function drawPlayer(
  ctx: CanvasRenderingContext2D,
  p: PlayerEntity,
  kit: TeamKit,
  state: MatchState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  ppm: number,
  showAllNames: boolean,
  perfMode: boolean,
  nowMs: number
) {
  const sx = toScreenX(p.x);
  const sy = toScreenY(p.y);
  const hScale = ((p.profile.heightCm ?? 176) - 175) / 100;
  const pScale = ((p.profile.physique ?? 14) - 15) / 120;
  const bodyScale = Math.max(0.78, Math.min(1.26, 1.0 + hScale * 0.58 + pScale * 0.72));
  const r = 0.68 * ppm * bodyScale;

  const ctrl: HumanController | null = ctrlByPlayerMap.get(p.id) ?? null;
  const isControlled = ctrl !== null;
  const isLocalCtrl = ctrl !== null && ctrl.id === state.localCtrlId;
  const multiHuman = state.controllers.length > 1;
  const tier = getRatingTier(p.profile.ovr);
  const seed = hashId(p.id);
  const skinColor = SKIN_TONES[seed % SKIN_TONES.length];
  const hairColor = HAIR_TONES[(seed >> 3) % HAIR_TONES.length];
  const speed = Math.hypot(p.vx, p.vy);
  const bob = speed > 0.6 ? Math.abs(Math.sin(p.animPhase)) * r * 0.08 : 0;

  const isBlackBox = isPickupBlackBoxPlayer(state, p);

  // 1. Subtle perspective ground aura for top-tier (26-30) players (HIDDEN for black-box players in Pickup mode!)
  if (tier === 'carry' && !isBlackBox) {
    const pulse = 1 + Math.sin(nowMs * 0.005) * 0.05;
    ctx.save();
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(sx, sy + r * 0.36, r * 1.38 * pulse, r * 0.84 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 1b. Goalkeeper rush pulsing ground ring (manual F rush OR autonomous AI sweeper rush)
  if (p.role === 'GK' && (state.gkRushTeam === p.team || (p.isSprinting && !p.hasBall))) {
    const pulse = 1 + Math.sin(nowMs * 0.011) * 0.1;
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.9)';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.ellipse(sx, sy + r * 0.36, r * 1.68 * pulse, r * 1.02 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    drawPillTag(ctx, '门将出击', sx, sy - r * 2.1, 'rgba(12, 34, 48, 0.86)', '#bae6fd', 10);
    ctx.restore();
  }

  // 1c. Goalkeeper ball-holding protection halo (cannot be tackled inside box)
  if (isGkHoldingBall(state, p)) {
    ctx.save();
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.85)';
    ctx.fillStyle = 'rgba(134, 239, 172, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(sx, sy + r * 0.36, r * 1.55, r * 0.94, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    drawPillTag(ctx, '抱球保护', sx, sy - r * 2.05, 'rgba(14, 34, 24, 0.86)', '#bbf7d0', 10);
    ctx.restore();
  }

  // 2. Perspective FIFA/eFootball ground control ring + sleek facing chevron
  if (isControlled && ctrl) {
    const ringColor = isLocalCtrl ? '#fef08a' : ctrl.color;
    const rx = r * 1.56;
    const ry = r * 0.95;
    const gy = sy + r * 0.36;

    ctx.save();
    ctx.fillStyle = isLocalCtrl ? 'rgba(254, 240, 138, 0.14)' : 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.ellipse(sx, gy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = ringColor;
    ctx.lineWidth = isLocalCtrl ? 2.2 : 1.8;
    ctx.beginPath();
    ctx.ellipse(sx, gy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Directional chevron arrow on ring perimeter
    const ax = sx + Math.cos(p.facing) * (rx + 0.18 * ppm);
    const ay = gy + Math.sin(p.facing) * (ry + 0.14 * ppm);
    ctx.translate(ax, ay);
    ctx.rotate(p.facing);
    ctx.fillStyle = ringColor;
    ctx.beginPath();
    ctx.moveTo(0.28 * ppm, 0);
    ctx.lineTo(-0.18 * ppm, -0.22 * ppm);
    ctx.lineTo(-0.08 * ppm, 0);
    ctx.lineTo(-0.18 * ppm, 0.22 * ppm);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Clean rounded overhead pointer diamond/chevron
    ctx.save();
    const triY = sy - r * 2.05;
    const markerColor = multiHuman ? ctrl.color : p.team === 'home' ? '#60a5fa' : '#fb7185';
    ctx.fillStyle = markerColor;
    ctx.beginPath();
    ctx.moveTo(sx, triY + 0.44 * ppm);
    ctx.lineTo(sx - 0.34 * ppm, triY - 0.08 * ppm);
    ctx.quadraticCurveTo(sx, triY - 0.22 * ppm, sx + 0.34 * ppm, triY - 0.08 * ppm);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 23, 20, 0.72)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    if (multiHuman) {
      drawPillTag(ctx, ctrl.name, sx, triY - 0.68 * ppm, 'rgba(15, 23, 20, 0.84)', ctrl.color, 10);
    }
    ctx.restore();
  }

  // 3. Soft ground shadow (single pass in perfMode)
  ctx.fillStyle = perfMode ? 'rgba(8, 22, 12, 0.34)' : 'rgba(8, 22, 12, 0.3)';
  ctx.beginPath();
  ctx.ellipse(sx, sy + r * 0.46, r * 1.05, r * 0.5, 0, 0, Math.PI * 2);
  ctx.fill();
  if (!perfMode) {
    ctx.fillStyle = 'rgba(8, 22, 12, 0.18)';
    ctx.beginPath();
    ctx.ellipse(sx, sy + r * 0.46, r * 0.72, r * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. 2.5D Character Body (Oriented along facing direction)
  const jerseyMain = p.role === 'GK' ? kit.gkColor : kit.primary;
  const jerseyTrim = p.role === 'GK' ? '#ffffff' : kit.secondary;
  const shortsColor = p.role === 'GK' ? '#1e293b' : kit.shorts;
  const stride = speed > 0.55 ? Math.sin(p.animPhase) * r * 0.48 : 0;

  ctx.save();
  ctx.translate(sx, sy - bob);
  ctx.rotate(p.facing);

  if (p.isSliding) {
    // Extended slide-tackle pose
    ctx.fillStyle = shortsColor;
    roundRectPath(ctx, -r * 0.45, -r * 0.44, r * 0.9, r * 0.88, r * 0.35);
    ctx.fill();

    // Extended cleats forward
    ctx.fillStyle = '#18181b';
    roundRectPath(ctx, r * 0.3, -r * 0.36, r * 0.95, r * 0.28, r * 0.12);
    ctx.fill();
    roundRectPath(ctx, r * 0.18, r * 0.08, r * 0.82, r * 0.26, r * 0.12);
    ctx.fill();

    // Leaning jersey torso
    ctx.fillStyle = jerseyMain;
    roundRectPath(ctx, -r * 1.02, -r * 0.58, r * 1.08, r * 1.16, r * 0.46);
    ctx.fill();
    ctx.strokeStyle = jerseyTrim;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Head trailing back
    ctx.fillStyle = skinColor;
    ctx.beginPath();
    ctx.arc(-r * 0.62, 0, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = hairColor;
    ctx.beginPath();
    ctx.arc(-r * 0.69, 0, r * 0.35, Math.PI * 0.42, Math.PI * 1.58);
    ctx.fill();
  } else {
    // 4a. Animated boots & socks peeking under torso
    const leftBootX = stride;
    const rightBootX = -stride;
    // Socks
    ctx.fillStyle = jerseyTrim;
    ctx.beginPath();
    ctx.ellipse(leftBootX - r * 0.08, -r * 0.38, r * 0.22, r * 0.16, 0, 0, Math.PI * 2);
    ctx.ellipse(rightBootX - r * 0.08, r * 0.38, r * 0.22, r * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    // Football boots
    ctx.fillStyle = '#17191c';
    roundRectPath(ctx, leftBootX - r * 0.14, -r * 0.52, r * 0.46, r * 0.26, r * 0.12);
    ctx.fill();
    roundRectPath(ctx, rightBootX - r * 0.14, r * 0.26, r * 0.46, r * 0.26, r * 0.12);
    ctx.fill();

    // 4b. Arms / Goalkeeper gloves swinging opposite to stride (or raised overhead holding ball on Throw-in!)
    const isHoldingThrowIn =
      state.setPieceLock?.type === 'throw_in' && state.setPieceLock.takerId === p.id;
    const armSwing = -stride * 0.55;
    ctx.fillStyle = skinColor;
    if (isHoldingThrowIn) {
      // Both arms raised forward/overhead gripping the ball for a two-handed throw-in!
      ctx.beginPath();
      ctx.ellipse(r * 0.34, -r * 0.48, r * 0.34, r * 0.16, 0.52, 0, Math.PI * 2);
      ctx.ellipse(r * 0.34, r * 0.48, r * 0.34, r * 0.16, -0.52, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(r * 0.12 + armSwing, -r * 0.82, r * 0.24, r * 0.15, 0.2, 0, Math.PI * 2);
      ctx.ellipse(r * 0.12 - armSwing, r * 0.82, r * 0.24, r * 0.15, -0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (p.role === 'GK') {
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(r * 0.3 + armSwing, -r * 0.84, r * 0.19, 0, Math.PI * 2);
      ctx.arc(r * 0.3 - armSwing, r * 0.84, r * 0.19, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 4c. Broad-shoulder short-sleeve jersey torso (capsule perpendicular to facing)
    const torsoW = r * 1.06;  // chest-to-back depth
    const torsoH = r * 1.88;  // shoulder-to-shoulder width
    ctx.fillStyle = jerseyMain;
    roundRectPath(ctx, -torsoW * 0.52, -torsoH * 0.5, torsoW, torsoH, torsoW * 0.46);
    ctx.fill();

    // Subtle zero-allocation 2.5D sheen highlight (replaces 22x/frame createLinearGradient)
    if (!perfMode) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      roundRectPath(ctx, -torsoW * 0.44, -torsoH * 0.44, torsoW * 0.44, torsoH * 0.88, torsoW * 0.22);
      ctx.fill();
    }

    // Shoulder sleeve trim bands
    ctx.fillStyle = jerseyTrim;
    roundRectPath(ctx, -torsoW * 0.34, -torsoH * 0.5, torsoW * 0.68, r * 0.2, r * 0.08);
    ctx.fill();
    roundRectPath(ctx, -torsoW * 0.34, torsoH * 0.5 - r * 0.2, torsoW * 0.68, r * 0.2, r * 0.08);
    ctx.fill();

    // Clean jersey outline (skip in perfMode to halve path strokes)
    if (!perfMode) {
      ctx.strokeStyle = 'rgba(10, 18, 12, 0.55)';
      ctx.lineWidth = Math.max(1.1, 0.09 * ppm);
      roundRectPath(ctx, -torsoW * 0.52, -torsoH * 0.5, torsoW, torsoH, torsoW * 0.46);
      ctx.stroke();
    }

    // Collar detail
    ctx.fillStyle = jerseyTrim;
    ctx.beginPath();
    ctx.arc(r * 0.1, 0, r * 0.38, 0, Math.PI * 2);
    ctx.fill();

    // 4d. Head + hair slightly forward along facing direction
    const headX = r * 0.16;
    const headR = r * 0.43;
    ctx.fillStyle = skinColor;
    ctx.beginPath();
    ctx.arc(headX, 0, headR, 0, Math.PI * 2);
    ctx.fill();

    // Hair cap (covers back/top of head so facing direction is immediately obvious!)
    ctx.fillStyle = hairColor;
    ctx.beginPath();
    ctx.arc(headX - headR * 0.12, 0, headR * 0.96, Math.PI * 0.34, Math.PI * 1.66);
    ctx.closePath();
    ctx.fill();

    // Subtle hairline contour
    if (!perfMode) {
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(headX, 0, headR, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();

  // 4e. Stunned / tripped subtle halo
  if (p.stunTimer > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(252, 165, 165, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(sx, sy - r * 0.4, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 4f. Crisp upright jersey number badge on back/chest corner
  if (!p.isSliding) {
    const numX = sx - Math.cos(p.facing) * r * 0.38;
    const numY = sy - bob - Math.sin(p.facing) * r * 0.38;
    const numSize = Math.max(8, Math.round(0.5 * ppm));
    ctx.font = `800 ${numSize}px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (!perfMode) {
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = 'rgba(10, 16, 12, 0.65)';
      ctx.strokeText(String(p.profile.number), numX, numY + 0.5);
    }
    ctx.fillStyle = p.role === 'GK' ? '#ffffff' : kit.numberColor;
    ctx.fillText(String(p.profile.number), numX, numY + 0.5);
  }

  // 5. Yellow card indicator
  if (p.yellowCards > 0) {
    ctx.save();
    const cw = Math.max(5.5, 0.34 * ppm);
    const ch = Math.max(7.5, 0.48 * ppm);
    ctx.fillStyle = '#facc15';
    ctx.strokeStyle = 'rgba(15, 23, 20, 0.75)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, sx + r * 0.86, sy - r * 1.12, cw, ch, 1.5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 6. Material You capsule Charge Power Bar underneath active player
  if (isControlled && ctrl && ctrl.chargeAction && ctrl.chargePower > 0.02) {
    const barW = 2.75 * ppm;
    const barH = Math.max(5, 0.32 * ppm);
    const bx = sx - barW / 2;
    const by = sy + r * 1.28;
    ctx.save();
    ctx.fillStyle = 'rgba(16, 22, 18, 0.78)';
    roundRectPath(ctx, bx - 1.5, by - 1.5, barW + 3, barH + 3, barH);
    ctx.fill();

    const color =
      ctrl.chargeAction === 'shoot'
        ? '#f87171'
        : ctrl.chargeAction === 'lob'
        ? '#fbbf24'
        : ctrl.chargeAction === 'through'
        ? '#60a5fa'
        : '#86efac';
    ctx.fillStyle = color;
    roundRectPath(ctx, bx, by, Math.max(barH, barW * ctrl.chargePower), barH, barH / 2);
    ctx.fill();
    ctx.restore();
  }

  // 7. Sleek Material You pill nameplate (dot + name + rating; masked in Pickup Black-Box mode!)
  const shouldLabel = showAllNames || isControlled || p.hasBall || (tier === 'carry' && !isBlackBox);
  if (shouldLabel) {
    const fontSize = Math.max(9.5, Math.round(0.58 * ppm));
    const nameText = getPlayerDisplayName(state, p);
    const ovrText = isBlackBox ? '?' : String(p.profile.ovr);
    const nameFont = `600 ${fontSize}px ${FONT_STACK}`;
    const ovrFont = `700 ${Math.max(8.5, fontSize - 0.5)}px ${FONT_STACK}`;
    const nameW = measureTextCached(ctx, nameFont, nameText);
    const ovrW = measureTextCached(ctx, ovrFont, ovrText);
    const dotR = 2.6;
    const pillH = fontSize + 6;
    const pillW = 7 + dotR * 2 + 5 + nameW + 6 + ovrW + 7;
    const lx = sx - pillW / 2;
    const ly = sy + r * (isControlled && ctrl?.chargeAction ? 1.88 : 1.26);

    ctx.fillStyle = isControlled ? 'rgba(18, 28, 22, 0.88)' : 'rgba(16, 22, 18, 0.74)';
    if (perfMode) {
      ctx.fillRect(lx, ly, pillW, pillH);
    } else {
      roundRectPath(ctx, lx, ly, pillW, pillH, pillH / 2);
      ctx.fill();
    }

    if (isControlled) {
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.5)';
      ctx.lineWidth = 1;
      if (perfMode) ctx.strokeRect(lx, ly, pillW, pillH);
      else ctx.stroke();
    }

    // Tier dot (neutral gray in black-box mode so tier isn't leaked!)
    ctx.fillStyle = isBlackBox ? '#94a3b8' : getTierColor(p.profile.ovr);
    ctx.beginPath();
    ctx.arc(lx + 7 + dotR, ly + pillH / 2, dotR, 0, Math.PI * 2);
    ctx.fill();

    // Player name
    ctx.font = nameFont;
    ctx.fillStyle = '#f3f7f4';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(nameText, lx + 7 + dotR * 2 + 5, ly + pillH / 2 + 0.5);

    // Subtle rating number
    ctx.fillStyle = 'rgba(216, 230, 220, 0.78)';
    ctx.font = ovrFont;
    ctx.fillText(ovrText, lx + 7 + dotR * 2 + 5 + nameW + 5, ly + pillH / 2 + 0.5);
  }
}

function drawReferee(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  ppm: number,
  showAllNames: boolean
) {
  const rx = toScreenX(state.refX);
  const ry = toScreenY(state.refY);
  const r = 0.6 * ppm;
  const angle = Math.atan2(state.ball.y - state.refY, state.ball.x - state.refX);

  ctx.save();
  ctx.fillStyle = 'rgba(8, 22, 12, 0.25)';
  ctx.beginPath();
  ctx.ellipse(rx, ry + r * 0.44, r * 0.92, r * 0.44, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.translate(rx, ry);
  ctx.rotate(angle);

  // Dark referee torso with yellow collar & sleeve stripes
  const torsoW = r * 1.0;
  const torsoH = r * 1.72;
  ctx.fillStyle = '#181c20';
  roundRectPath(ctx, -torsoW * 0.5, -torsoH * 0.5, torsoW, torsoH, torsoW * 0.45);
  ctx.fill();

  ctx.fillStyle = '#facc15';
  roundRectPath(ctx, -torsoW * 0.3, -torsoH * 0.5, torsoW * 0.6, r * 0.18, r * 0.08);
  ctx.fill();
  roundRectPath(ctx, -torsoW * 0.3, torsoH * 0.5 - r * 0.18, torsoW * 0.6, r * 0.18, r * 0.08);
  ctx.fill();

  ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
  ctx.lineWidth = 1.1;
  roundRectPath(ctx, -torsoW * 0.5, -torsoH * 0.5, torsoW, torsoH, torsoW * 0.45);
  ctx.stroke();

  // Head
  ctx.fillStyle = '#efc098';
  ctx.beginPath();
  ctx.arc(r * 0.14, 0, r * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#201e1c';
  ctx.beginPath();
  ctx.arc(r * 0.08, 0, r * 0.38, Math.PI * 0.38, Math.PI * 1.62);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  if (showAllNames) {
    drawPillTag(ctx, state.referee.name, rx, ry + r * 1.75, 'rgba(18, 22, 20, 0.72)', '#fde68a', 9.5);
  }
}

function drawBall(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number,
  ppm: number,
  perfMode: boolean
) {
  const { ball } = state;
  const safeZ = Math.max(0, ball.z);
  const sx = toScreenX(ball.x);
  const sy = toScreenY(ball.y);
  const lift = safeZ * ppm * 0.92;
  const ballR = Math.max(2.6, (0.37 + Math.min(safeZ * 0.045, 0.22)) * ppm);

  const shadowScale = Math.max(0.42, 1 - safeZ * 0.1);
  ctx.fillStyle = `rgba(6, 18, 10, ${Math.max(0.14, 0.36 - safeZ * 0.04)})`;
  ctx.beginPath();
  ctx.ellipse(
    sx,
    sy + 0.16 * ppm,
    0.44 * ppm * shadowScale,
    0.24 * ppm * shadowScale,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();

  const by = sy - lift;
  if (perfMode) {
    ctx.fillStyle = '#f3f6f8';
  } else {
    const grad = ctx.createRadialGradient(
      sx - ballR * 0.32,
      by - ballR * 0.32,
      ballR * 0.1,
      sx,
      by,
      ballR
    );
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.75, '#e8eef0');
    grad.addColorStop(1, '#bcc7cc');
    ctx.fillStyle = grad;
  }
  ctx.beginPath();
  ctx.arc(sx, by, ballR, 0, Math.PI * 2);
  ctx.fill();

  // Rotating panel markings kept strictly inside ballR (avoids expensive ctx.clip() stencil switch!)
  const rot = (ball.x + ball.y) * 1.45;
  ctx.fillStyle = '#1f2933';
  ctx.beginPath();
  ctx.arc(
    sx + Math.cos(rot) * ballR * 0.32,
    by + Math.sin(rot) * ballR * 0.32,
    ballR * 0.28,
    0,
    Math.PI * 2
  );
  ctx.fill();

  ctx.beginPath();
  ctx.arc(
    sx - Math.cos(rot) * ballR * 0.54,
    by - Math.sin(rot) * ballR * 0.54,
    ballR * 0.21,
    0,
    Math.PI * 2
  );
  ctx.fill();

  ctx.strokeStyle = 'rgba(15, 23, 28, 0.65)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(sx, by, ballR, 0, Math.PI * 2);
  ctx.stroke();

  if (ball.z > 1.2) {
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.58)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(sx, by, ballR * 1.32, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function drawCallouts(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  toScreenX: (x: number) => number,
  toScreenY: (y: number) => number
) {
  for (const c of state.callouts) {
    const sx = toScreenX(c.x);
    const sy = toScreenY(c.y);
    const alpha = Math.min(1, c.life / Math.min(0.45, c.maxLife));
    ctx.save();
    ctx.globalAlpha = alpha;
    drawPillTag(ctx, c.text, sx, sy, 'rgba(16, 22, 18, 0.84)', c.color, 11.5);
    ctx.restore();
  }
}

function drawMinimap(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  state: MatchState,
  homeKit: TeamKit,
  awayKit: TeamKit,
  isTouchMode = false,
  perfMode = false
) {
  const { pitch } = state;
  const aspect = pitch.width / pitch.height;
  const maxW = isTouchMode ? Math.max(84, cw * 0.24) : Math.max(100, cw - 520);
  const mh = isTouchMode
    ? Math.min(62, Math.max(42, Math.min(ch * 0.14, maxW / aspect)))
    : Math.min(98, Math.max(60, Math.min(ch * 0.125, maxW / aspect)));
  const mw = mh * aspect;
  const mx = (cw - mw) / 2;
  const my = isTouchMode ? ch - mh - 10 : ch - mh - 14;

  ctx.save();
  ctx.fillStyle = 'rgba(16, 24, 19, 0.8)';
  roundRectPath(ctx, mx - 6, my - 6, mw + 12, mh + 12, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(235, 245, 238, 0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(235, 245, 238, 0.36)';
  ctx.lineWidth = 1;
  roundRectPath(ctx, mx, my, mw, mh, 4);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(mx + mw / 2, my);
  ctx.lineTo(mx + mw / 2, my + mh);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(mx + mw / 2, my + mh / 2, mh * 0.15, 0, Math.PI * 2);
  ctx.stroke();

  // Mini penalty boxes
  const pBoxW = (pitch.penaltyLength / pitch.width) * mw;
  const pBoxH = (pitch.penaltyWidth / pitch.height) * mh;
  ctx.strokeRect(mx, my + (mh - pBoxH) / 2, pBoxW, pBoxH);
  ctx.strokeRect(mx + mw - pBoxW, my + (mh - pBoxH) / 2, pBoxW, pBoxH);

  for (const p of state.players) {
    if (p.sentOff) continue;
    const px = mx + (p.x / pitch.width) * mw;
    const py = my + (p.y / pitch.height) * mh;
    const isCarry = p.profile.ovr >= 26 && !isPickupBlackBoxPlayer(state, p);
    const ctrlOnMini = ctrlByPlayerMap.get(p.id) ?? null;
    const isCtrl = ctrlOnMini !== null;

    ctx.fillStyle = p.team === 'home' ? homeKit.primary : awayKit.primary;
    ctx.beginPath();
    ctx.arc(px, py, isCtrl ? 4.0 : isCarry ? 3.5 : 2.9, 0, Math.PI * 2);
    ctx.fill();

    if (!perfMode || isCtrl || isCarry) {
      ctx.strokeStyle = ctrlOnMini
        ? ctrlOnMini.id === state.localCtrlId
          ? '#fef08a'
          : ctrlOnMini.color
        : isCarry
        ? '#fde047'
        : 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = isCtrl ? 1.7 : 0.9;
      ctx.stroke();
    }
  }

  const bx = mx + (state.ball.x / pitch.width) * mw;
  const by = my + (state.ball.y / pitch.height) * mh;
  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  ctx.arc(bx, by, 2.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

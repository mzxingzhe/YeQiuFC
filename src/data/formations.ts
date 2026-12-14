import { FormationDef, PitchMode, PitchSpec } from '../game/types';

export const PITCH_SPECS: Record<PitchMode, PitchSpec> = {
  '11v11': {
    mode: '11v11',
    width: 105,
    height: 68,
    goalWidth: 7.32,
    goalDepth: 2.6,
    goalHeight: 2.44,
    penaltyLength: 16.5,
    penaltyWidth: 40.3,
    sixYardLength: 5.5,
    sixYardWidth: 18.32,
    centerRadius: 9.15,
    penaltySpot: 11,
    playerCount: 11,
    cameraZoom: 1.0,
    venueName: '十一人制田径场草坪',
  },
  '8v8': {
    mode: '8v8',
    width: 68,
    height: 46,
    goalWidth: 5.6,
    goalDepth: 2.2,
    goalHeight: 2.15,
    penaltyLength: 12,
    penaltyWidth: 26,
    sixYardLength: 4.2,
    sixYardWidth: 13.5,
    centerRadius: 7.0,
    penaltySpot: 9,
    playerCount: 8,
    cameraZoom: 1.28,
    venueName: '八人制围网人造草场',
  },
};

export const FORMATIONS: FormationDef[] = [
  // ============ 11v11 Formations ============
  {
    id: '11-442',
    name: '4-4-2 平行中场',
    mode: '11v11',
    summary: '两条四人人墙层次清楚，边路传中与双前锋接应均衡',
    slots: [
      { label: 'GK', role: 'GK', x: 0.045, y: 0.5 },
      { label: 'LB', role: 'DEF', x: 0.21, y: 0.16 },
      { label: 'CB', role: 'DEF', x: 0.18, y: 0.39 },
      { label: 'CB', role: 'DEF', x: 0.18, y: 0.61 },
      { label: 'RB', role: 'DEF', x: 0.21, y: 0.84 },
      { label: 'LM', role: 'MID', x: 0.45, y: 0.14 },
      { label: 'CM', role: 'MID', x: 0.41, y: 0.38 },
      { label: 'CM', role: 'MID', x: 0.41, y: 0.62 },
      { label: 'RM', role: 'MID', x: 0.45, y: 0.86 },
      { label: 'ST', role: 'FWD', x: 0.69, y: 0.38 },
      { label: 'ST', role: 'FWD', x: 0.69, y: 0.62 },
    ],
  },
  {
    id: '11-433',
    name: '4-3-3 边锋拉开',
    mode: '11v11',
    summary: '单后腰保护，两翼压上拉开宽度冲击肋部',
    slots: [
      { label: 'GK', role: 'GK', x: 0.045, y: 0.5 },
      { label: 'LB', role: 'DEF', x: 0.21, y: 0.15 },
      { label: 'CB', role: 'DEF', x: 0.18, y: 0.39 },
      { label: 'CB', role: 'DEF', x: 0.18, y: 0.61 },
      { label: 'RB', role: 'DEF', x: 0.21, y: 0.85 },
      { label: 'CDM', role: 'MID', x: 0.36, y: 0.5 },
      { label: 'CM', role: 'MID', x: 0.46, y: 0.3 },
      { label: 'CM', role: 'MID', x: 0.46, y: 0.7 },
      { label: 'LW', role: 'FWD', x: 0.68, y: 0.17 },
      { label: 'ST', role: 'FWD', x: 0.73, y: 0.5 },
      { label: 'RW', role: 'FWD', x: 0.68, y: 0.83 },
    ],
  },
  {
    id: '11-352',
    name: '3-5-2 三中卫',
    mode: '11v11',
    summary: '中路人数占优，依靠两名边前卫上下往返覆盖边线',
    slots: [
      { label: 'GK', role: 'GK', x: 0.045, y: 0.5 },
      { label: 'CB', role: 'DEF', x: 0.18, y: 0.26 },
      { label: 'CB', role: 'DEF', x: 0.16, y: 0.5 },
      { label: 'CB', role: 'DEF', x: 0.18, y: 0.74 },
      { label: 'LM', role: 'MID', x: 0.44, y: 0.12 },
      { label: 'CDM', role: 'MID', x: 0.35, y: 0.37 },
      { label: 'CDM', role: 'MID', x: 0.35, y: 0.63 },
      { label: 'CAM', role: 'MID', x: 0.52, y: 0.5 },
      { label: 'RM', role: 'MID', x: 0.44, y: 0.88 },
      { label: 'ST', role: 'FWD', x: 0.71, y: 0.37 },
      { label: 'ST', role: 'FWD', x: 0.71, y: 0.63 },
    ],
  },
  {
    id: '11-4231',
    name: '4-2-3-1 双后腰单前腰',
    mode: '11v11',
    summary: '双后腰稳固中路防守，前腰在防线身前负责组织与远射',
    slots: [
      { label: 'GK', role: 'GK', x: 0.045, y: 0.5 },
      { label: 'LB', role: 'DEF', x: 0.2, y: 0.15 },
      { label: 'CB', role: 'DEF', x: 0.17, y: 0.39 },
      { label: 'CB', role: 'DEF', x: 0.17, y: 0.61 },
      { label: 'RB', role: 'DEF', x: 0.2, y: 0.85 },
      { label: 'CDM', role: 'MID', x: 0.35, y: 0.38 },
      { label: 'CDM', role: 'MID', x: 0.35, y: 0.62 },
      { label: 'LW', role: 'MID', x: 0.55, y: 0.17 },
      { label: 'CAM', role: 'MID', x: 0.56, y: 0.5 },
      { label: 'RW', role: 'MID', x: 0.55, y: 0.83 },
      { label: 'ST', role: 'FWD', x: 0.74, y: 0.5 },
    ],
  },

  // ============ 8v8 Formations ============
  {
    id: '8-331',
    name: '3-3-1 均衡站位',
    mode: '8v8',
    summary: '三后卫保障防线宽度，三中场衔接单前锋，八人制常用阵型',
    slots: [
      { label: 'GK', role: 'GK', x: 0.055, y: 0.5 },
      { label: 'LB', role: 'DEF', x: 0.23, y: 0.2 },
      { label: 'CB', role: 'DEF', x: 0.2, y: 0.5 },
      { label: 'RB', role: 'DEF', x: 0.23, y: 0.8 },
      { label: 'LM', role: 'MID', x: 0.48, y: 0.18 },
      { label: 'CM', role: 'MID', x: 0.45, y: 0.5 },
      { label: 'RM', role: 'MID', x: 0.48, y: 0.82 },
      { label: 'ST', role: 'FWD', x: 0.72, y: 0.5 },
    ],
  },
  {
    id: '8-232',
    name: '2-3-2 双前锋压上',
    mode: '8v8',
    summary: '前场投入两人抢点施压，攻防转换快，对两中卫回追要求高',
    slots: [
      { label: 'GK', role: 'GK', x: 0.055, y: 0.5 },
      { label: 'CB', role: 'DEF', x: 0.21, y: 0.33 },
      { label: 'CB', role: 'DEF', x: 0.21, y: 0.67 },
      { label: 'LM', role: 'MID', x: 0.46, y: 0.17 },
      { label: 'CM', role: 'MID', x: 0.43, y: 0.5 },
      { label: 'RM', role: 'MID', x: 0.46, y: 0.83 },
      { label: 'ST', role: 'FWD', x: 0.71, y: 0.34 },
      { label: 'ST', role: 'FWD', x: 0.71, y: 0.66 },
    ],
  },
  {
    id: '8-322',
    name: '3-2-2 稳守反击',
    mode: '8v8',
    summary: '后场留足三人保护禁区，断球后直接找前场双箭头',
    slots: [
      { label: 'GK', role: 'GK', x: 0.055, y: 0.5 },
      { label: 'LB', role: 'DEF', x: 0.22, y: 0.19 },
      { label: 'CB', role: 'DEF', x: 0.19, y: 0.5 },
      { label: 'RB', role: 'DEF', x: 0.22, y: 0.81 },
      { label: 'CM', role: 'MID', x: 0.45, y: 0.34 },
      { label: 'CM', role: 'MID', x: 0.45, y: 0.66 },
      { label: 'ST', role: 'FWD', x: 0.71, y: 0.34 },
      { label: 'ST', role: 'FWD', x: 0.71, y: 0.66 },
    ],
  },
  {
    id: '8-241',
    name: '2-4-1 菱形中场',
    mode: '8v8',
    summary: '中场四人形成菱形接应，适合地面短传推进',
    slots: [
      { label: 'GK', role: 'GK', x: 0.055, y: 0.5 },
      { label: 'CB', role: 'DEF', x: 0.2, y: 0.34 },
      { label: 'CB', role: 'DEF', x: 0.2, y: 0.66 },
      { label: 'CDM', role: 'MID', x: 0.36, y: 0.5 },
      { label: 'LM', role: 'MID', x: 0.49, y: 0.16 },
      { label: 'RM', role: 'MID', x: 0.49, y: 0.84 },
      { label: 'CAM', role: 'MID', x: 0.56, y: 0.5 },
      { label: 'ST', role: 'FWD', x: 0.74, y: 0.5 },
    ],
  },
];

export function getFormationsByMode(mode: PitchMode): FormationDef[] {
  return FORMATIONS.filter((f) => f.mode === mode);
}

export function getFormationById(id: string, fallbackMode: PitchMode): FormationDef {
  const found = FORMATIONS.find((f) => f.id === id && f.mode === fallbackMode);
  if (found) return found;
  return FORMATIONS.find((f) => f.mode === fallbackMode)!;
}

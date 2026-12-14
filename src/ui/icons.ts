import { FormationDef, TeamKit } from '../game/types';

/**
 * Material Symbols Rounded inspired inline SVG icons (1.75px stroke).
 * Eliminates all emoji clutter across the interface.
 */
export const ICONS = {
  brandMark: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><polygon points="12 7.2 16.2 10.2 14.6 15.1 9.4 15.1 7.8 10.2" fill="currentColor" fill-opacity="0.16"/><line x1="12" y1="2.5" x2="12" y2="7.2"/><line x1="16.2" y1="10.2" x2="21" y2="8.8"/><line x1="14.6" y1="15.1" x2="18.2" y2="19.1"/><line x1="9.4" y1="15.1" x2="5.8" y2="19.1"/><line x1="7.8" y1="10.2" x2="3" y2="8.8"/></svg>`,
  signal: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M3.2 7.6a9.6 9.6 0 0 1 13.6 0"/><path d="M6.1 10.6a5.5 5.5 0 0 1 7.8 0"/><circle cx="10" cy="14" r="1.4" fill="currentColor" stroke="none"/></svg>`,
  sliders: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><line x1="3" y1="5" x2="17" y2="5"/><circle cx="7" cy="5" r="2" fill="currentColor"/><line x1="3" y1="10" x2="17" y2="10"/><circle cx="13" cy="10" r="2" fill="currentColor"/><line x1="3" y1="15" x2="17" y2="15"/><circle cx="9" cy="15" r="2" fill="currentColor"/></svg>`,
  shuffle: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="14 3.5 17 6.5 14 9.5"/><path d="M3 6.5h4.2l5.6 7H17"/><polyline points="14 10.5 17 13.5 14 16.5"/><path d="M3 13.5h4.2l2-2.5"/></svg>`,
  play: `<svg viewBox="0 0 20 20" width="15" height="15" fill="currentColor"><path d="M6 4.4c0-.8.9-1.3 1.6-.9l9 5.6c.7.4.7 1.4 0 1.8l-9 5.6c-.7.4-1.6-.1-1.6-.9V4.4z"/></svg>`,
  pause: `<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor"><rect x="5" y="4" width="3.5" height="12" rx="1.2"/><rect x="11.5" y="4" width="3.5" height="12" rx="1.2"/></svg>`,
  whistle: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 8.5h8.5a4.8 4.8 0 1 1-4.3 6.8L2.5 11.2z"/><line x1="6.5" y1="5" x2="6.5" y2="6.5"/></svg>`,
  volumeOn: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polygon points="3.5 7.5 7.2 7.5 11.5 4 11.5 16 7.2 12.5 3.5 12.5"/><path d="M14.2 7.2a4.2 4.2 0 0 1 0 5.6"/><path d="M16.4 5a7.3 7.3 0 0 1 0 10"/></svg>`,
  volumeOff: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polygon points="3.5 7.5 7.2 7.5 11.5 4 11.5 16 7.2 12.5 3.5 12.5"/><line x1="14.2" y1="7.5" x2="18" y2="12.5"/><line x1="18" y1="7.5" x2="14.2" y2="12.5"/></svg>`,
  fullscreen: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="3.5 7.5 3.5 3.5 7.5 3.5"/><polyline points="12.5 3.5 16.5 3.5 16.5 7.5"/><polyline points="16.5 12.5 16.5 16.5 12.5 16.5"/><polyline points="7.5 16.5 3.5 16.5 3.5 12.5"/></svg>`,
  back: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="8.5 5 3.5 10 8.5 15"/><path d="M4 10h12.5"/></svg>`,
  close: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="5" y1="5" x2="15" y2="15"/><line x1="15" y1="5" x2="5" y2="15"/></svg>`,
  touch: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="5" y="2.5" width="10" height="15" rx="2.2"/><circle cx="10" cy="14.5" r="0.9" fill="currentColor" stroke="none"/></svg>`,
  keyboard: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"><rect x="2" y="4.5" width="16" height="11" rx="2"/><line x1="5.2" y1="8" x2="6.4" y2="8"/><line x1="9.4" y1="8" x2="10.6" y2="8"/><line x1="13.6" y1="8" x2="14.8" y2="8"/><line x1="6" y1="12.2" x2="14" y2="12.2"/></svg>`,
  camera: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.8h3l1.3-2h6.4l1.3 2h3v9.2h-15z"/><circle cx="10" cy="11.2" r="2.7"/></svg>`,
  image: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="3.5" width="14.4" height="13" rx="2"/><circle cx="7" cy="7.6" r="1.2"/><polyline points="3.5 14.5 8.2 10.2 11.8 13.2 14.2 11 16.8 14.5"/></svg>`,
  copy: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="9.5" height="9.5" rx="1.8"/><path d="M4.5 13H3.8a1.3 1.3 0 0 1-1.3-1.3V3.8a1.3 1.3 0 0 1 1.3-1.3h7.9a1.3 1.3 0 0 1 1.3 1.3v.7"/></svg>`,
  sun: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="10" cy="10" r="3.4"/><line x1="10" y1="2.4" x2="10" y2="4.2"/><line x1="10" y1="15.8" x2="10" y2="17.6"/><line x1="2.4" y1="10" x2="4.2" y2="10"/><line x1="15.8" y1="10" x2="17.6" y2="10"/><line x1="4.6" y1="4.6" x2="5.9" y2="5.9"/><line x1="14.1" y1="14.1" x2="15.4" y2="15.4"/><line x1="15.4" y1="4.6" x2="14.1" y2="5.9"/><line x1="5.9" y1="14.1" x2="4.6" y2="15.4"/></svg>`,
  moon: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M16.2 12.2A6.5 6.5 0 0 1 7.8 3.8a6.7 6.7 0 1 0 8.4 8.4z"/></svg>`,
  tag: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10.6V4.8A1.3 1.3 0 0 1 4.8 3.5h5.8l6.1 6.1a1.4 1.4 0 0 1 0 2l-5.1 5.1a1.4 1.4 0 0 1-2 0z"/><circle cx="7.4" cy="7.4" r="1.1" fill="currentColor" stroke="none"/></svg>`,
  edit: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M13.6 3.5l2.9 2.9-9.1 9.1-3.6.7.7-3.6z"/></svg>`,
  plus: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="10" y1="4.2" x2="10" y2="15.8"/><line x1="4.2" y1="10" x2="15.8" y2="10"/></svg>`,
  trash: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 5.8 16 5.8"/><path d="M7.5 5.8V4.2A1.2 1.2 0 0 1 8.7 3h2.6a1.2 1.2 0 0 1 1.2 1.2v1.6"/><path d="M5.5 5.8l.8 10.2a1.4 1.4 0 0 0 1.4 1.3h4.6a1.4 1.4 0 0 0 1.4-1.3l.8-10.2"/></svg>`,
  download: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5v9"/><polyline points="6.5 9.5 10 13 13.5 9.5"/><path d="M3.8 15.8h12.4"/></svg>`,
  upload: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 12.8v-9"/><polyline points="6.5 6.8 10 3.3 13.5 6.8"/><path d="M3.8 15.8h12.4"/></svg>`,
  refresh: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M16.2 10a6.2 6.2 0 1 1-1.6-4.2"/><polyline points="16.4 3.4 16.4 7.2 12.6 7.2"/></svg>`,
  spark: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.8l1.7 4.7 4.7 1.7-4.7 1.7-1.7 4.7-1.7-4.7-4.7-1.7 4.7-1.7z"/></svg>`,
  check: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="4.2 10.4 8.2 14.3 15.8 6.2"/></svg>`,
  qr: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="5.2" height="5.2" rx="0.8"/><rect x="11.8" y="3" width="5.2" height="5.2" rx="0.8"/><rect x="3" y="11.8" width="5.2" height="5.2" rx="0.8"/><path d="M11.8 11.8h2.2v2.2h-2.2zM15.2 11.8h1.8M11.8 15.8h5.2"/></svg>`,
  help: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="7.2"/><path d="M7.9 7.8a2.2 2.2 0 1 1 3.5 1.8c-.8.5-1.4 1-1.4 2"/><circle cx="10" cy="14.2" r="0.8" fill="currentColor" stroke="none"/></svg>`,
  cardYellow: `<span class="card-glyph yellow" aria-label="黄牌"></span>`,
  cardRed: `<span class="card-glyph red" aria-label="红牌"></span>`,
  feint: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="11 3 5.5 10.5 10.5 10.5 9 17 14.5 9.5 9.5 9.5"/></svg>`,
  keeper: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.8L16.2 5.2v4.8c0 4.1-2.7 6.5-6.2 7.6-3.5-1.1-6.2-3.5-6.2-7.6V5.2z"/></svg>`,
  foul: `<svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor"><rect x="5" y="3" width="10" height="14" rx="2"/></svg>`,
  target: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="10" cy="10" r="6.8"/><circle cx="10" cy="10" r="2.8"/></svg>`,
  trophy: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h8v4.2a4 4 0 0 1-8 0V3.5z"/><path d="M6 5H3.5v1.6A2.6 2.6 0 0 0 6 9.2"/><path d="M14 5h2.5v1.6A2.6 2.6 0 0 1 14 9.2"/><line x1="10" y1="11.7" x2="10" y2="15.5"/><path d="M6.8 16.5h6.4"/></svg>`,
  save: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3.5h9.5l3 3v10a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z"/><rect x="6.5" y="3.5" width="5.5" height="4" rx="0.5"/><rect x="6" y="11" width="8" height="5.5" rx="0.8"/></svg>`,
};

function escText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Tailored short-sleeve football jersey crest SVG.
 */
export function renderJerseyCrestSVG(kit: TeamKit, badgeText: string, size = 38): string {
  const label = escText(badgeText.slice(0, 4));
  const fontSize = label.length >= 4 ? 7.2 : label.length === 3 ? 8.2 : 9.4;
  return `
    <svg class="jersey-svg" width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
      <path d="M11.5 5.5 L14.5 4.5 Q18 7.6 21.5 4.5 L24.5 5.5 L32 10.5 L28.8 16.5 L25.2 14.6 L25.2 30.5 Q25.2 31.8 23.8 31.8 L12.2 31.8 Q10.8 31.8 10.8 30.5 L10.8 14.6 L7.2 16.5 L4 10.5 Z"
        fill="${kit.primary}" stroke="${kit.secondary}" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M14.3 4.8 Q18 8.3 21.7 4.8" fill="none" stroke="${kit.secondary}" stroke-width="1.8" stroke-linecap="round"/>
      <line x1="6.3" y1="14.9" x2="9.7" y2="13.1" stroke="${kit.secondary}" stroke-width="1.6"/>
      <line x1="29.7" y1="14.9" x2="26.3" y2="13.1" stroke="${kit.secondary}" stroke-width="1.6"/>
      <text x="18" y="21.5" text-anchor="middle" dominant-baseline="central"
        fill="${kit.numberColor}" font-size="${fontSize}" font-weight="800"
        style="font-family:inherit;letter-spacing:-0.02em">${label}</text>
    </svg>
  `;
}

/**
 * Clean miniature tactical pitch SVG plotting formation positions.
 */
export function renderTacticalBoardSVG(
  formation: FormationDef,
  kit: TeamKit,
  mirrorAway = false
): string {
  const dots = formation.slots
    .map((slot) => {
      const normX = mirrorAway ? 1 - slot.x : slot.x;
      const cx = (10 + normX * 160).toFixed(1);
      const cy = (8 + slot.y * 84).toFixed(1);
      const fill = slot.role === 'GK' ? kit.gkColor : kit.primary;
      const stroke = slot.role === 'GK' ? '#ffffff' : kit.secondary;
      return `<circle cx="${cx}" cy="${cy}" r="4.4" fill="${fill}" stroke="${stroke}" stroke-width="1.4"/>`;
    })
    .join('');

  return `
    <svg class="tactic-board-svg" viewBox="0 0 180 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <rect x="2" y="2" width="176" height="96" rx="10" fill="var(--pitch-mini-bg)" stroke="var(--pitch-mini-line)" stroke-width="1.2"/>
      <line x1="90" y1="2" x2="90" y2="98" stroke="var(--pitch-mini-line)" stroke-width="1"/>
      <circle cx="90" cy="50" r="14" fill="none" stroke="var(--pitch-mini-line)" stroke-width="1"/>
      <rect x="2" y="24" width="22" height="52" fill="none" stroke="var(--pitch-mini-line)" stroke-width="1"/>
      <rect x="156" y="24" width="22" height="52" fill="none" stroke="var(--pitch-mini-line)" stroke-width="1"/>
      ${dots}
    </svg>
  `;
}

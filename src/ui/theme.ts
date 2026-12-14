import { storageGet, storageSet } from '../data/storage';

export type ThemeSeed = 'pitch' | 'track' | 'sky' | 'dusk';
export type ThemeMode = 'light' | 'dark';

export interface ThemePref {
  seed: ThemeSeed;
  mode: ThemeMode;
}

export interface ThemeSeedMeta {
  id: ThemeSeed;
  label: string;
  swatch: string;
  lightThemeColor: string;
  darkThemeColor: string;
}

export const THEME_SEEDS: ThemeSeedMeta[] = [
  {
    id: 'pitch',
    label: '草绿',
    swatch: '#2e6a3b',
    lightThemeColor: '#f6fbf2',
    darkThemeColor: '#101510',
  },
  {
    id: 'track',
    label: '红土',
    swatch: '#9c4130',
    lightThemeColor: '#fff8f6',
    darkThemeColor: '#1a1110',
  },
  {
    id: 'sky',
    label: '晴空',
    swatch: '#2a6197',
    lightThemeColor: '#f6f9ff',
    darkThemeColor: '#101419',
  },
  {
    id: 'dusk',
    label: '暮紫',
    swatch: '#65528f',
    lightThemeColor: '#fcf8ff',
    darkThemeColor: '#141218',
  },
];

const THEME_STORAGE_KEY = 'campus_fifa_m3_theme_v1';

export function loadThemePref(): ThemePref {
  try {
    const raw = storageGet(THEME_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ThemePref>;
      const validSeed = THEME_SEEDS.some((s) => s.id === parsed.seed)
        ? (parsed.seed as ThemeSeed)
        : 'pitch';
      const validMode: ThemeMode = parsed.mode === 'dark' ? 'dark' : 'light';
      return { seed: validSeed, mode: validMode };
    }
  } catch {
    // ignore storage errors
  }
  return { seed: 'pitch', mode: 'light' };
}

export function applyThemePref(pref: ThemePref) {
  storageSet(THEME_STORAGE_KEY, JSON.stringify(pref));

  const html = document.documentElement;
  html.dataset.theme = pref.seed;
  html.dataset.mode = pref.mode;

  const meta = THEME_SEEDS.find((s) => s.id === pref.seed) ?? THEME_SEEDS[0];
  const color = pref.mode === 'dark' ? meta.darkThemeColor : meta.lightThemeColor;
  let tag = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!tag) {
    tag = document.createElement('meta');
    tag.name = 'theme-color';
    document.head.appendChild(tag);
  }
  tag.content = color;
}

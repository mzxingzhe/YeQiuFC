/**
 * Unified resilient persistence layer for YeQiu FC:
 * 1. Synchronous in-memory cache (never throws even under strict file:// or private browsing).
 * 2. localStorage primary store + IndexedDB async mirror (resists partial browser cache clears).
 * 3. Native Android bridge (window.YeQiuNative) backing into app private filesDir/yeqiu_storage.json
 *    so APK saves survive WebView resets & allow native system file export.
 * 4. Full-profile JSON backup & restore + portable text code transfer across devices/versions.
 */

export interface YeQiuNativeBridge {
  loadAll?: () => string;
  setItem?: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
  exportFile?: (filename: string, content: string) => boolean;
}

declare global {
  interface Window {
    YeQiuNative?: YeQiuNativeBridge;
  }
}

export const ALL_SAVE_KEYS = [
  'campus_fifa_custom_teams_v1',
  'yeqiu_fc_competitions_v1',
  'campus_fifa_referee_v1',
  'campus_fifa_m3_theme_v1',
  'campus_fifa_touch_mode_v1',
  'campus_fifa_touch_scale_v1',
  'campus_fifa_force_sprint_v1',
  'campus_fifa_perf_mode_v1',
  'campus_fifa_lan_nick_v1',
  'yeqiu_fc_lobby_prefs_v1',
] as const;

export const OPTIONAL_API_KEYS = [
  'campus_fifa_llm_api_url',
  'campus_fifa_llm_api_key',
  'campus_fifa_llm_model',
] as const;

const META_LAST_SAVED_KEY = 'yeqiu_fc_last_saved_at';
const IDB_NAME = 'yeqiu_fc_store_v1';
const IDB_STORE = 'kv';

const memCache = new Map<string, string>();
let localStorageAvailable = false;
let nativeBridgeAvailable = false;
let initialized = false;

function getNative(): YeQiuNativeBridge | null {
  if (typeof window !== 'undefined' && window.YeQiuNative) {
    return window.YeQiuNative;
  }
  return null;
}

function testLocalStorage(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const probe = '__yeqiu_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

function openIDB(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPut(key: string, value: string) {
  openIDB().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
    } catch {
      // ignore
    }
  });
}

function idbDelete(key: string) {
  openIDB().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
    } catch {
      // ignore
    }
  });
}

/**
 * Synchronously hydrates memCache from localStorage + Android Native persistent file.
 * Also kicks off async IndexedDB hydration fallback if localStorage was wiped.
 */
export function initStorage(onAsyncHydrated?: () => void) {
  if (initialized) return;
  initialized = true;
  localStorageAvailable = testLocalStorage();

  // 1. Load existing localStorage values
  if (localStorageAvailable) {
    for (const k of [...ALL_SAVE_KEYS, ...OPTIONAL_API_KEYS, META_LAST_SAVED_KEY]) {
      try {
        const v = window.localStorage.getItem(k);
        if (v !== null) memCache.set(k, v);
      } catch {
        // ignore
      }
    }
  }

  // 2. Hydrate from Android Native persistent JSON store (survives WebView cache wipes!)
  const native = getNative();
  if (native?.loadAll) {
    nativeBridgeAvailable = true;
    try {
      const raw = native.loadAll();
      if (raw && raw.trim()) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && !memCache.has(k)) {
            memCache.set(k, v);
            if (localStorageAvailable) {
              try {
                window.localStorage.setItem(k, v);
              } catch {
                // ignore
              }
            }
          }
        }
        // Push any localStorage-only keys back to native file for first-time migration
        if (native.setItem) {
          for (const [k, v] of memCache.entries()) {
            if (!(k in parsed)) {
              try {
                native.setItem(k, v);
              } catch {
                // ignore
              }
            }
          }
        }
      }
    } catch {
      // ignore malformed native store
    }
  }

  // 3. Async fallback hydration from IndexedDB if localStorage was cleared
  openIDB().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const allKeys = [...ALL_SAVE_KEYS, ...OPTIONAL_API_KEYS, META_LAST_SAVED_KEY];
      let restoredAny = false;
      let pending = allKeys.length;
      for (const k of allKeys) {
        const req = store.get(k);
        req.onsuccess = () => {
          const val = req.result;
          if (typeof val === 'string' && !memCache.has(k)) {
            memCache.set(k, val);
            restoredAny = true;
            if (localStorageAvailable) {
              try {
                window.localStorage.setItem(k, val);
              } catch {
                // ignore
              }
            }
            try {
              native?.setItem?.(k, val);
            } catch {
              // ignore
            }
          }
          pending--;
          if (pending === 0 && restoredAny && onAsyncHydrated) {
            onAsyncHydrated();
          }
        };
        req.onerror = () => {
          pending--;
        };
      }
    } catch {
      // ignore
    }
  });
}

export function storageGet(key: string): string | null {
  if (!initialized) initStorage();
  if (memCache.has(key)) return memCache.get(key)!;
  if (localStorageAvailable) {
    try {
      const v = window.localStorage.getItem(key);
      if (v !== null) {
        memCache.set(key, v);
        return v;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function storageSet(key: string, value: string): boolean {
  if (!initialized) initStorage();
  memCache.set(key, value);
  const nowStr = String(Date.now());
  if (key !== META_LAST_SAVED_KEY) {
    memCache.set(META_LAST_SAVED_KEY, nowStr);
  }

  let ok = false;
  if (localStorageAvailable) {
    try {
      window.localStorage.setItem(key, value);
      if (key !== META_LAST_SAVED_KEY) {
        window.localStorage.setItem(META_LAST_SAVED_KEY, nowStr);
      }
      ok = true;
    } catch {
      // quota or security error
    }
  }

  const native = getNative();
  if (native?.setItem) {
    try {
      native.setItem(key, value);
      if (key !== META_LAST_SAVED_KEY) {
        native.setItem(META_LAST_SAVED_KEY, nowStr);
      }
      ok = true;
    } catch {
      // ignore
    }
  }

  idbPut(key, value);
  if (key !== META_LAST_SAVED_KEY) idbPut(META_LAST_SAVED_KEY, nowStr);
  return ok;
}

export function storageRemove(key: string) {
  if (!initialized) initStorage();
  memCache.delete(key);
  if (localStorageAvailable) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
  try {
    getNative()?.removeItem?.(key);
  } catch {
    // ignore
  }
  idbDelete(key);
}

export function getStorageStatus() {
  if (!initialized) initStorage();
  const lastSavedRaw = storageGet(META_LAST_SAVED_KEY);
  const lastSavedAt = lastSavedRaw ? Number(lastSavedRaw) || null : null;
  const isFileProtocol = typeof location !== 'undefined' && location.protocol === 'file:';
  return {
    localStorageAvailable,
    nativeBridgeAvailable,
    isFileProtocol,
    lastSavedAt,
  };
}

export interface FullSaveBundle {
  format: 'yeqiu_fc_save';
  version: 1;
  exportedAt: string;
  data: Record<string, string>;
}

export function buildFullSaveBundle(includeApiConfig = false): FullSaveBundle {
  if (!initialized) initStorage();
  const keys: readonly string[] = includeApiConfig
    ? [...ALL_SAVE_KEYS, ...OPTIONAL_API_KEYS]
    : [...ALL_SAVE_KEYS];
  const data: Record<string, string> = {};
  for (const k of keys) {
    const v = storageGet(k);
    if (v !== null) data[k] = v;
  }
  return {
    format: 'yeqiu_fc_save',
    version: 1,
    exportedAt: new Date().toISOString(),
    data,
  };
}

export function encodeSaveCode(bundle: FullSaveBundle): string {
  const json = JSON.stringify(bundle);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return `YQ1:${btoa(bin)}`;
}

export function parseSaveInput(rawInput: string): FullSaveBundle {
  const trimmed = rawInput.trim();
  let jsonStr = trimmed;
  if (trimmed.startsWith('YQ1:')) {
    const b64 = trimmed.slice(4).replace(/\s+/g, '');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    jsonStr = new TextDecoder().decode(bytes);
  }
  const parsed = JSON.parse(jsonStr) as Partial<FullSaveBundle>;
  if (!parsed || parsed.format !== 'yeqiu_fc_save' || !parsed.data || typeof parsed.data !== 'object') {
    throw new Error('存档格式不正确，请选择由野球FC导出的存档文件或 YQ1 存档码。');
  }
  return parsed as FullSaveBundle;
}

export function restoreFullSaveBundle(bundle: FullSaveBundle): { restoredKeys: number } {
  const allowed = new Set<string>([...ALL_SAVE_KEYS, ...OPTIONAL_API_KEYS]);
  let restoredKeys = 0;
  for (const [k, v] of Object.entries(bundle.data)) {
    if (allowed.has(k) && typeof v === 'string') {
      storageSet(k, v);
      restoredKeys++;
    }
  }
  return { restoredKeys };
}

/**
 * Cross-platform JSON/text file export:
 * Uses native Android system document picker inside APK, and standard Blob download on Web/Desktop.
 */
export function exportJsonFile(filename: string, content: string): boolean {
  const native = getNative();
  if (native?.exportFile) {
    try {
      return Boolean(native.exportFile(filename, content));
    } catch {
      // fall back to web download
    }
  }
  try {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

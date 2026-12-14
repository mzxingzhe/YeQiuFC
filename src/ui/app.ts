import { sfx } from '../audio/sfx';
import { getFormationById, getFormationsByMode, PITCH_SPECS } from '../data/formations';
import {
  buildFullSaveBundle,
  encodeSaveCode,
  exportJsonFile,
  getStorageStatus,
  initStorage,
  parseSaveInput,
  restoreFullSaveBundle,
  storageGet,
  storageSet,
} from '../data/storage';
import {
  buildTeamPackBundle,
  clearTransientTeams,
  getAllTeams,
  getTeamById,
  importTeamPack,
  invalidateCustomTeamsCache,
  loadCustomTeams,
  registerTransientTeams,
  TEAMS,
} from '../data/teams';
import {
  addCommentary,
  computePlayerRating,
  createMatchState,
  cycleSetPieceTaker,
  getMatchMinute,
  getMatchMVP,
  getSelectableSetPieceTakers,
  removeController,
  selectSetPieceTaker,
  setTeamFormationInMatch,
  setTeamTacticsInMatch,
  startSecondHalf,
  stepMatch,
  triggerQuickRunCommand,
} from '../game/engine';
import {
  CompetitionFixture,
  createCompetition,
  loadCompetitions,
  recordPlayedMatchResult,
  upsertCompetition,
} from '../game/competition';
import {
  PickupPositionChoice,
  PickupRevealEntry,
  PickupSetupOptions,
  createPickupMatchBundle,
} from '../game/pickup';
import { InputManager } from '../game/input';
import { resolveMatchKits } from '../game/kitClash';
import { computeCameraView, renderMatch } from '../game/renderer';
import {
  detectDefaultTouchMode,
  loadTouchScalePref,
  TouchControlOverlay,
  TouchScalePref,
} from '../game/touchControls';
import {
  BLUNDER_STYLE_META,
  ControlSide,
  Difficulty,
  FOUL_STYLE_META,
  GK_STAT_GROUPS,
  MatchConfig,
  MatchState,
  OUTFIELD_STAT_GROUPS,
  OFF_BALL_RUN_META,
  OffBallRunPlan,
  PLAY_STYLE_META,
  PREFERRED_FOOT_LABELS,
  PRESET_REFEREES,
  PRESS_MODE_META,
  PitchMode,
  PlayerProfile,
  PressMode,
  QUICK_RUN_COMMAND_META,
  QuickRunCommand,
  RefereeBias,
  RefereeConfig,
  TEAM_MENTALITY_META,
  TEAM_TACTIC_META,
  TIER_META,
  TRAIT_LABELS,
  TeamData,
  TeamMentality,
  TeamTactic,
  getRatingTier,
} from '../game/types';
import { LanRoomSettings, LanSession } from '../net/lanSession';
import { CompetitionView, StartCompetitionMatchPayload } from './competitionView';
import { ICONS, renderJerseyCrestSVG, renderTacticalBoardSVG } from './icons';
import { LanLobbyModal } from './lanModal';
import { TeamBuilderView } from './teamBuilder';
import { applyThemePref, loadThemePref, THEME_SEEDS, ThemePref, ThemeSeed } from './theme';

const APP_VERSION = 'b.1.0';
const REF_STORAGE_KEY = 'campus_fifa_referee_v1';
const TOUCH_PREF_KEY = 'campus_fifa_touch_mode_v1';
const FORCE_SPRINT_KEY = 'campus_fifa_force_sprint_v1';
const PERF_MODE_KEY = 'campus_fifa_perf_mode_v1';
const LOBBY_PREFS_KEY = 'yeqiu_fc_lobby_prefs_v1';

interface SavedLobbyPrefs {
  mode: PitchMode;
  homeTeamId: string;
  awayTeamId: string;
  homeFormationId: string;
  awayFormationId: string;
  controlSide: ControlSide;
  halfDurationSec: number;
  difficulty: Difficulty;
}

function loadLobbyPrefs(): Partial<SavedLobbyPrefs> {
  try {
    const raw = storageGet(LOBBY_PREFS_KEY);
    if (raw) return JSON.parse(raw) as Partial<SavedLobbyPrefs>;
  } catch {
    // ignore
  }
  return {};
}

function saveLobbyPrefs(prefs: SavedLobbyPrefs) {
  storageSet(LOBBY_PREFS_KEY, JSON.stringify(prefs));
}

function loadForceSprintPref(): boolean {
  return storageGet(FORCE_SPRINT_KEY) === '1';
}

function saveForceSprintPref(v: boolean) {
  storageSet(FORCE_SPRINT_KEY, v ? '1' : '0');
}

function loadTouchModePref(): boolean {
  const raw = storageGet(TOUCH_PREF_KEY);
  if (raw === '1') return true;
  if (raw === '0') return false;
  return detectDefaultTouchMode();
}

function saveTouchModePref(v: boolean) {
  storageSet(TOUCH_PREF_KEY, v ? '1' : '0');
}

function loadPerfModePref(): boolean {
  const raw = storageGet(PERF_MODE_KEY);
  if (raw === '1') return true;
  if (raw === '0') return false;
  // Auto-enable smooth performance mode on touch/mobile/Android WebView; keep full crisp DPR on desktop
  return detectDefaultTouchMode();
}

function savePerfModePref(v: boolean) {
  storageSet(PERF_MODE_KEY, v ? '1' : '0');
}

function loadSavedReferee(): RefereeConfig {
  try {
    const raw = storageGet(REF_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<RefereeConfig>;
      if (p && p.name) {
        return {
          id: p.id || 'custom',
          name: String(p.name).slice(0, 12),
          title: String(p.title || '自定义').slice(0, 14),
          foulStrictness: Math.max(1, Math.min(10, Number(p.foulStrictness) || 5)),
          cardStrictness: Math.max(1, Math.min(10, Number(p.cardStrictness) || 5)),
          accuracy: Math.max(1, Math.min(10, Number(p.accuracy) || 8)),
          bias: p.bias === 'home' || p.bias === 'away' ? p.bias : 'neutral',
        };
      }
    }
  } catch {
    // ignore
  }
  return { ...PRESET_REFEREES[0] };
}

function saveReferee(ref: RefereeConfig) {
  storageSet(REF_STORAGE_KEY, JSON.stringify(ref));
}

function statBarColor(val: number): string {
  if (val >= 26) return 'var(--tier-carry-fg)';
  if (val >= 16) return 'var(--tier-skilled-fg)';
  if (val >= 8) return 'var(--tier-amateur-fg)';
  return 'var(--md-error)';
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface AppState {
  screen: 'lobby' | 'match' | 'builder' | 'competition';
  mode: PitchMode;
  homeTeamId: string;
  awayTeamId: string;
  homeFormationId: string;
  awayFormationId: string;
  inspectSide: 'home' | 'away';
  inspectedPlayerId: string | null;
  controlSide: ControlSide;
  halfDurationSec: number;
  difficulty: Difficulty;
  referee: RefereeConfig;
  showRefModal: boolean;
  showLanModal: boolean;
  showControlsModal: boolean;
  showSaveModal: boolean;
  showPickupModal: boolean;
  showPackModal: boolean;
  showAllNames: boolean;
  touchMode: boolean;
  perfMode: boolean;
  touchScale: TouchScalePref;
  forceSprint: boolean;
  summaryTab: 'overview' | 'timeline' | 'ratings' | 'reveal';
  summaryRatingSide: 'home' | 'away';
}

export class CampusFifaApp {
  private root: HTMLElement;
  private input = new InputManager();
  private touchOverlay = new TouchControlOverlay();
  private lanSession: LanSession | null = null;
  private lanModal: LanLobbyModal;
  private rafId: number | null = null;
  private lastFrameTime = 0;
  private matchState: MatchState | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private viewportW = 1280;
  private viewportH = 720;
  private hudTickCounter = 0;
  // Cached in-match HUD DOM refs & dirty-check keys to avoid per-frame querySelector & innerHTML rebuilds
  private hudScoreEl: HTMLElement | null = null;
  private hudClockEl: HTMLElement | null = null;
  private hudNetPillEl: HTMLElement | null = null;
  private hudCardEl: HTMLElement | null = null;
  private hudCommEl: HTMLElement | null = null;
  private hudSpBarEl: HTMLElement | null = null;
  private hudStaminaFillEl: HTMLElement | null = null;
  private hudStaminaNumEl: HTMLElement | null = null;
  private lastHudScoreKey = '';
  private lastHudClockKey = '';
  private lastHudNetKey = '';
  private lastHudCardKey = '';
  private lastHudStaminaInt = -1;
  private lastHudCommKey = '';
  private theme: ThemePref = loadThemePref();
  private activeCompCtx: {
    compId: string;
    fixtureId: string;
    recordedFixture: CompetitionFixture | null;
  } | null = null;
  private lastCompId: string | undefined = undefined;
  private saveNotice = '';
  private saveNoticeType: 'info' | 'ok' | 'err' = 'info';
  private saveCodeInput = '';
  private includeApiInSave = false;
  private packNotice = '';
  private packNoticeType: 'info' | 'ok' | 'err' = 'info';
  private packTextInput = '';
  private packImportMode: 'append' | 'replace' = 'append';
  private packAutoCreateLeague = false;
  private lastSetPieceUiKey = '';
  private showTacticsDrawer = false;
  private tacticsEditSide: 'home' | 'away' = 'home';
  private lastTacticsUiKey = '';
  private pickupOpts: PickupSetupOptions = {
    playerName: '我',
    playerNumber: 10,
    position: 'ST',
    ovrLevel: 18,
    heightCm: 176,
    mode: '8v8',
    halfDurationSec: 120,
    difficulty: 'varsity',
  };
  private pickupRevealMap: Record<string, PickupRevealEntry> | null = null;

  private app: AppState = {
    screen: 'lobby',
    mode: '11v11',
    homeTeamId: 'computer-sci',
    awayTeamId: 'econ-mgmt',
    homeFormationId: '11-4231',
    awayFormationId: '11-433',
    inspectSide: 'home',
    inspectedPlayerId: null,
    controlSide: 'home',
    halfDurationSec: 120,
    difficulty: 'varsity',
    referee: loadSavedReferee(),
    showRefModal: false,
    showLanModal: false,
    showControlsModal: false,
    showSaveModal: false,
    showPickupModal: false,
    showPackModal: false,
    showAllNames: true,
    touchMode: loadTouchModePref(),
    perfMode: loadPerfModePref(),
    touchScale: loadTouchScalePref(),
    forceSprint: loadForceSprintPref(),
    summaryTab: 'overview',
    summaryRatingSide: 'home',
  };

  constructor(root: HTMLElement) {
    this.root = root;
    initStorage(() => {
      // If IndexedDB restored data asynchronously after a localStorage wipe, reload UI cleanly
      this.reloadAllFromStorage();
      if (this.app.screen === 'lobby') this.renderLobby();
    });
    this.reloadAllFromStorage();

    this.lanModal = new LanLobbyModal({
      getSession: () => this.lanSession,
      createHostSession: (nick) => this.createLanHostSession(nick),
      createGuestSession: () => this.createLanGuestSession(),
      destroySession: () => this.destroyLanSession(),
      getRoomSettings: () => this.buildLanRoomSettings(),
      onStartLanMatch: () => {
        sfx.unlock();
        this.app.showLanModal = false;
        this.startMatch();
      },
      onCloseModal: () => {
        this.app.showLanModal = false;
        this.renderLobby();
      },
    });
    this.input.attach();
    this.renderLobby();
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('beforeunload', this.handleBeforeUnload);
  }

  private reloadAllFromStorage() {
    invalidateCustomTeamsCache();
    this.theme = loadThemePref();
    applyThemePref(this.theme);

    const saved = loadLobbyPrefs();
    const allTeams = getAllTeams();
    const mode: PitchMode = saved.mode === '8v8' ? '8v8' : '11v11';
    const homeTeam =
      (saved.homeTeamId && allTeams.find((t) => t.id === saved.homeTeamId)) || getTeamById('computer-sci');
    const awayTeam =
      (saved.awayTeamId && allTeams.find((t) => t.id === saved.awayTeamId)) || getTeamById('econ-mgmt');

    this.app.mode = mode;
    this.app.homeTeamId = homeTeam.id;
    this.app.awayTeamId = awayTeam.id;
    this.app.homeFormationId = getFormationById(
      saved.homeFormationId || (mode === '11v11' ? homeTeam.defaultFormation11 : homeTeam.defaultFormation8),
      mode
    ).id;
    this.app.awayFormationId = getFormationById(
      saved.awayFormationId || (mode === '11v11' ? awayTeam.defaultFormation11 : awayTeam.defaultFormation8),
      mode
    ).id;
    if (saved.controlSide === 'home' || saved.controlSide === 'away' || saved.controlSide === 'spectate') {
      this.app.controlSide = saved.controlSide;
    }
    if (saved.halfDurationSec && [90, 120, 180, 240].includes(saved.halfDurationSec)) {
      this.app.halfDurationSec = saved.halfDurationSec;
    }
    if (saved.difficulty === 'campus' || saved.difficulty === 'varsity' || saved.difficulty === 'district') {
      this.app.difficulty = saved.difficulty;
    }
    this.app.referee = loadSavedReferee();
    this.app.touchMode = loadTouchModePref();
    this.app.touchScale = loadTouchScalePref();
    this.app.forceSprint = loadForceSprintPref();
  }

  private persistLobbyPrefs() {
    saveLobbyPrefs({
      mode: this.app.mode,
      homeTeamId: this.app.homeTeamId,
      awayTeamId: this.app.awayTeamId,
      homeFormationId: this.app.homeFormationId,
      awayFormationId: this.app.awayFormationId,
      controlSide: this.app.controlSide,
      halfDurationSec: this.app.halfDurationSec,
      difficulty: this.app.difficulty,
    });
  }

  private setTheme(next: Partial<ThemePref>) {
    this.theme = { ...this.theme, ...next };
    applyThemePref(this.theme);
    if (this.app.screen === 'lobby') {
      this.renderLobby();
    }
  }

  private buildLanRoomSettings(): LanRoomSettings {
    const homeTeam = getTeamById(this.app.homeTeamId);
    const awayTeam = getTeamById(this.app.awayTeamId);
    return {
      mode: this.app.mode,
      homeTeamId: homeTeam.id,
      awayTeamId: awayTeam.id,
      homeTeamName: homeTeam.shortName,
      awayTeamName: awayTeam.shortName,
      homeFormationId: getFormationById(this.app.homeFormationId, this.app.mode).id,
      awayFormationId: getFormationById(this.app.awayFormationId, this.app.mode).id,
      halfDurationSec: this.app.halfDurationSec,
      difficulty: this.app.difficulty,
      referee: { ...this.app.referee },
    };
  }

  private syncHostRoomSettings() {
    if (this.lanSession && this.lanSession.role === 'host') {
      this.lanSession.updateHostSettings(this.buildLanRoomSettings());
    }
  }

  private createLanHostSession(nick: string): LanSession {
    this.destroyLanSession();
    const sess = new LanSession('host', this.buildLanRoomSettings(), {
      onRoomChanged: () => {
        if (this.app.screen === 'lobby') this.renderLobby();
      },
      onMatchStart: () => {},
      onReturnLobby: () => {},
      onGuestDisconnected: (member) => {
        if (this.matchState && this.app.screen === 'match') {
          removeController(this.matchState, member.id);
          addCommentary(
            this.matchState,
            `${member.name} 已离线，由电脑接管继续比赛。`,
            'info'
          );
          this.lanSession?.maybeBroadcastSnapshot(this.matchState, performance.now(), true);
        } else {
          this.lanModal.setNotice(`${member.name} 已离开房间。`, 'info');
        }
      },
      onHostDisconnected: () => {},
      onNotice: (msg) => this.lanModal.setNotice(msg, 'ok'),
    });
    sess.initAsHost(nick, this.app.controlSide === 'away' ? 'away' : 'home');
    this.lanSession = sess;
    return sess;
  }

  private createLanGuestSession(): LanSession {
    this.destroyLanSession();
    const sess = new LanSession('guest', this.buildLanRoomSettings(), {
      onRoomChanged: () => {
        if (this.app.screen === 'lobby') this.renderLobby();
      },
      onMatchStart: (config, homeTeam, awayTeam) => {
        sfx.unlock();
        this.lanModal.stopScanner();
        this.app.showLanModal = false;
        this.startMatch({ config, homeTeam, awayTeam });
      },
      onReturnLobby: () => {
        this.app.showLanModal = true;
        this.lanModal.syncModeWithSession();
        this.lanModal.setNotice('房主已返回大厅，等待重新开球。', 'info');
        this.renderLobby();
      },
      onGuestDisconnected: () => {},
      onHostDisconnected: () => {
        this.destroyLanSession();
        this.lanModal.setNotice('与房主的连接已断开。', 'err');
        this.app.showLanModal = true;
        this.renderLobby();
      },
      onNotice: (msg) => this.lanModal.setNotice(msg, 'ok'),
    });
    this.lanSession = sess;
    return sess;
  }

  private destroyLanSession() {
    this.lanModal.stopScanner();
    if (this.lanSession) {
      const s = this.lanSession;
      this.lanSession = null;
      s.close();
    }
    clearTransientTeams();
    this.lanModal.syncModeWithSession();
  }

  private handleBeforeUnload = (e: BeforeUnloadEvent) => {
    if (this.app.screen === 'match') {
      e.preventDefault();
      e.returnValue = '';
    }
  };

  private handleResize = () => {
    if (this.canvas && this.app.screen === 'match') {
      this.resizeCanvas();
    }
  };

  private toggleFullscreenLandscape() {
    const docEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const doc = document as Document & {
      webkitExitFullscreen?: () => Promise<void> | void;
      webkitFullscreenElement?: Element | null;
    };
    const inFs = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
    if (inFs) {
      document.exitFullscreen?.().catch(() => {});
      doc.webkitExitFullscreen?.();
      return;
    }
    const req = docEl.requestFullscreen?.() ?? docEl.webkitRequestFullscreen?.();
    Promise.resolve(req)
      .then(() => {
        const orient = screen.orientation as ScreenOrientation & {
          lock?: (o: string) => Promise<void>;
        };
        orient?.lock?.('landscape').catch(() => {});
      })
      .catch(() => {});
  }

  private setTouchMode(enabled: boolean) {
    this.app.touchMode = enabled;
    saveTouchModePref(enabled);
    this.touchOverlay.setEnabled(enabled);
    if (this.app.screen === 'match') {
      this.input.mouseEnabled = !enabled;
      const mc = this.root.querySelector('.match-container');
      mc?.classList.toggle('touch-mode', enabled);
      const btn = this.root.querySelector<HTMLButtonElement>('#btn-touch-toggle');
      if (btn) btn.innerHTML = enabled ? `${ICONS.touch}<span>触屏</span>` : `${ICONS.keyboard}<span>键鼠</span>`;
      this.updateOverlay();
    }
  }

  private setTouchScale(pref: TouchScalePref) {
    this.app.touchScale = pref;
    this.touchOverlay.setScalePref(pref);
  }

  private setForceSprint(on: boolean) {
    this.app.forceSprint = on;
    saveForceSprintPref(on);
    this.touchOverlay.setForceSprint(on);
    if (this.app.screen === 'match') {
      const btn = this.root.querySelector<HTMLButtonElement>('#btn-force-sprint');
      if (btn) {
        btn.classList.toggle('active-toggle', on);
        btn.innerHTML = `${ICONS.feint}<span>${on ? '强跑 开' : '强跑'}</span>`;
      }
    }
  }

  private setPerfMode(on: boolean) {
    this.app.perfMode = on;
    savePerfModePref(on);
    if (this.app.screen === 'match') {
      const mc = this.root.querySelector('.match-container');
      mc?.classList.toggle('perf-mode', on);
      const btn = this.root.querySelector<HTMLButtonElement>('#btn-perf-mode');
      if (btn) {
        btn.classList.toggle('active-toggle', on);
        btn.innerHTML = `${ICONS.spark}<span>${on ? '流畅' : '高清'}</span>`;
      }
      this.resizeCanvas();
    }
  }

  private resizeCanvas() {
    if (!this.canvas) return;
    const maxDpr = this.app.perfMode ? 1.15 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.viewportW = w;
    this.viewportH = h;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  private switchMode(mode: PitchMode) {
    this.app.mode = mode;
    const homeTeam = getTeamById(this.app.homeTeamId);
    const awayTeam = getTeamById(this.app.awayTeamId);
    this.app.homeFormationId =
      mode === '11v11' ? homeTeam.defaultFormation11 : homeTeam.defaultFormation8;
    this.app.awayFormationId =
      mode === '11v11' ? awayTeam.defaultFormation11 : awayTeam.defaultFormation8;
    this.persistLobbyPrefs();
    this.syncHostRoomSettings();
    this.renderLobby();
  }

  private selectTeam(side: 'home' | 'away', teamId: string) {
    const team = getTeamById(teamId);
    if (side === 'home') {
      this.app.homeTeamId = teamId;
      this.app.homeFormationId =
        this.app.mode === '11v11' ? team.defaultFormation11 : team.defaultFormation8;
      this.app.inspectSide = 'home';
    } else {
      this.app.awayTeamId = teamId;
      this.app.awayFormationId =
        this.app.mode === '11v11' ? team.defaultFormation11 : team.defaultFormation8;
      this.app.inspectSide = 'away';
    }
    this.persistLobbyPrefs();
    this.syncHostRoomSettings();
    this.renderLobby();
  }

  private randomizeMatchup() {
    const all = getAllTeams();
    const idx1 = Math.floor(Math.random() * all.length);
    let idx2 = Math.floor(Math.random() * all.length);
    if (idx2 === idx1) idx2 = (idx1 + 1) % all.length;
    this.selectTeam('home', all[idx1].id);
    this.selectTeam('away', all[idx2].id);
  }

  private openBuilder(initialTeamId?: string, returnToCompId?: string) {
    this.stopLoop();
    this.app.screen = 'builder';
    const builder = new TeamBuilderView(
      this.root,
      (savedTeamId) => {
        if (returnToCompId) {
          this.openCompetition(returnToCompId);
        } else if (savedTeamId) {
          this.selectTeam('home', savedTeamId);
        } else {
          this.renderLobby();
        }
      },
      initialTeamId
    );
    builder.render();
  }

  private openCompetition(compId?: string) {
    this.stopLoop();
    this.destroyLanSession();
    this.activeCompCtx = null;
    this.app.screen = 'competition';
    const view = new CompetitionView(
      this.root,
      () => this.renderLobby(),
      (payload) => this.startCompetitionMatch(payload),
      () => this.openBuilder(undefined, compId ?? this.lastCompId ?? 'preset_campus_10_league'),
      compId ?? this.lastCompId
    );
    view.render();
  }

  private startCompetitionMatch(payload: StartCompetitionMatchPayload) {
    const { comp, fixture, homeFormationId, awayFormationId } = payload;
    this.lastCompId = comp.id;
    this.activeCompCtx = {
      compId: comp.id,
      fixtureId: fixture.id,
      recordedFixture: null,
    };
    const controlSide: ControlSide =
      comp.userTeamId === fixture.homeTeamId
        ? 'home'
        : comp.userTeamId === fixture.awayTeamId
        ? 'away'
        : 'spectate';
    const config: MatchConfig = {
      mode: comp.mode,
      homeTeamId: fixture.homeTeamId,
      awayTeamId: fixture.awayTeamId,
      homeFormationId,
      awayFormationId,
      controlSide,
      localCtrlId: 'local',
      halfDurationSec: comp.halfDurationSec,
      difficulty: comp.difficulty,
      referee: { ...this.app.referee },
    };
    sfx.unlock();
    this.startMatch(undefined, config);
  }

  private renderTeamHeroHTML(
    team: TeamData,
    formationId: string,
    side: 'home' | 'away',
    effectiveKit?: TeamData['kit'],
    isAwaySwap = false
  ): string {
    const formations = getFormationsByMode(this.app.mode);
    const activeForm = getFormationById(formationId, this.app.mode);
    const selectId = side === 'home' ? 'sel-home-form' : 'sel-away-form';
    const kit = effectiveKit ?? team.kit;
    const options = formations
      .map((f) => `<option value="${f.id}" ${f.id === activeForm.id ? 'selected' : ''}>${f.name}</option>`)
      .join('');

    return `
      <div class="team-hero">
        <div class="team-hero-top">
          ${renderJerseyCrestSVG(kit, team.badgeText, 40)}
          <div class="team-hero-meta">
            <div class="team-hero-name" style="display:flex;align-items:center;gap:6px">
              <span style="overflow:hidden;text-overflow:ellipsis">${esc(team.name)}</span>
              ${isAwaySwap ? '<span class="custom-tag">客场服</span>' : ''}
            </div>
            <div class="team-hero-sub">${esc(team.campusTag)} · ${esc(team.styleTag)}</div>
          </div>
        </div>
        <div class="team-hero-bottom">
          ${renderTacticalBoardSVG(activeForm, kit, side === 'away')}
          <div class="hero-formation-col">
            <select class="m3-select" id="${selectId}" style="width:100%;padding:6px 10px;font-size:12.5px">
              ${options}
            </select>
            <div class="hero-ovr-row">
              <span>均分 <strong>${team.avgOvr}</strong></span>
              <span>最高 <strong>${team.maxOvr}</strong></span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderTeamListHTML(side: 'home' | 'away'): string {
    const all = getAllTeams();
    const selectedId = side === 'home' ? this.app.homeTeamId : this.app.awayTeamId;
    return all
      .map((t) => {
        const isSelected = t.id === selectedId;
        const cls = isSelected ? (side === 'home' ? 'selected-home' : 'selected-away') : '';
        const total = Math.max(1, t.players.length);
        const wRookie = (t.tierCounts.rookie / total) * 100;
        const wAmateur = (t.tierCounts.amateur / total) * 100;
        const wSkilled = (t.tierCounts.skilled / total) * 100;
        const wCarry = (t.tierCounts.carry / total) * 100;

        return `
          <div class="team-item ${cls}" data-pick-side="${side}" data-team-id="${t.id}">
            ${renderJerseyCrestSVG(t.kit, t.badgeText, 34)}
            <div class="team-info">
              <div class="team-name-row">
                <span class="team-name">
                  ${esc(t.name)}
                  ${t.isCustom ? '<span class="custom-tag">自建</span>' : ''}
                </span>
                <span class="team-ovr-pill">${t.avgOvr} / ${t.maxOvr}</span>
              </div>
              <div class="team-sub">${esc(t.styleTag)}</div>
              <div class="tier-bar" title="阵容分布：新手 / 业余 / 校队 / 核心">
                <div style="width:${wRookie}%;background:#94a3b8"></div>
                <div style="width:${wAmateur}%;background:#38bdf8"></div>
                <div style="width:${wSkilled}%;background:#22c55e"></div>
                <div style="width:${wCarry}%;background:#eab308"></div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  private renderSquadInspectorHTML(team: TeamData): string {
    const is8 = this.app.mode === '8v8';
    const rows = team.players
      .map((p) => {
        const tier = getRatingTier(p.ovr);
        const meta = TIER_META[tier];
        const bench = is8 && !p.inEightSide;
        const traitsHtml = p.traits
          .map((tr) => {
            const info = TRAIT_LABELS[tr];
            return `<span class="trait-pill ${info.negative ? 'trait-neg' : 'trait-pos'}">${info.label}</span>`;
          })
          .join('');
        const psChip =
          p.playStyle && p.playStyle !== 'balanced'
            ? `<span class="style-chip">${PLAY_STYLE_META[p.playStyle].label}</span>`
            : '';
        const foot = PREFERRED_FOOT_LABELS[p.preferredFoot ?? 'right'];
        const d = p.detailed;
        const summaryHtml =
          p.role === 'GK'
            ? `扑 ${d.gkReflexes} · 站 ${d.gkPositioning} · 手 ${d.gkHandling}<br/><span class="muted-note">${p.heightCm}cm · ${foot}</span>`
            : `速 ${d.speed} · 盘 ${d.dribbling} · 传 ${d.passAccuracy} · 射 ${d.shotAccuracy}<br/><span class="muted-note">${p.heightCm}cm · ${foot} · 防 ${d.defending} · 空 ${d.heading}</span>`;
        return `
          <tr class="squad-row-clickable ${bench ? 'squad-row-bench' : ''}" data-inspect-player="${p.id}">
            <td><strong>${p.number}</strong></td>
            <td><span class="rc-pos">${p.position}</span></td>
            <td>
              <div style="font-weight:700;display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                ${esc(p.name)} ${psChip} ${bench ? '<span class="muted-note">替补</span>' : ''}
              </div>
              <div>${traitsHtml || `<span class="muted-note">${meta.shortLabel}</span>`}</div>
            </td>
            <td>
              <span class="ovr-badge tier-${tier}">${p.ovr}</span>
            </td>
            <td class="summary-cell">${summaryHtml}</td>
          </tr>
        `;
      })
      .join('');

    return `
      <div class="team-desc-card">
        <div class="team-desc-top">
          <div class="team-desc-title">${esc(team.name)} · ${esc(team.campusTag)}</div>
          <div class="tier-counts-row">
            <span class="tier-mini-chip carry">核心 ${team.tierCounts.carry}</span>
            <span class="tier-mini-chip skilled">校队 ${team.tierCounts.skilled}</span>
            <span class="tier-mini-chip amateur">业余 ${team.tierCounts.amateur}</span>
            <span class="tier-mini-chip rookie">新手 ${team.tierCounts.rookie}</span>
          </div>
        </div>
        <div class="team-desc-text">${esc(team.description)}</div>
      </div>
      <div class="squad-table-wrap">
        <table class="squad-table">
          <thead>
            <tr>
              <th>号</th>
              <th>位</th>
              <th>球员（点击看详细能力）</th>
              <th>总评</th>
              <th>核心项</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  private renderPlayerDetailModalHTML(team: TeamData): string {
    if (!this.app.inspectedPlayerId) return '';
    const p: PlayerProfile | undefined = team.players.find((x) => x.id === this.app.inspectedPlayerId);
    if (!p) return '';
    const tier = getRatingTier(p.ovr);
    const meta = TIER_META[tier];
    const groups = p.role === 'GK' ? GK_STAT_GROUPS : OUTFIELD_STAT_GROUPS;
    const foot = PREFERRED_FOOT_LABELS[p.preferredFoot ?? 'right'];
    const ps = PLAY_STYLE_META[p.playStyle ?? 'balanced'];
    const bl = BLUNDER_STYLE_META[p.signatureBlunder ?? 'random'];
    const fl = FOUL_STYLE_META[p.foulStyle ?? 'jersey_pull'];
    const d = p.detailed;

    const warnTags: string[] = [];
    if (p.role !== 'GK' && d.passAccuracy < 8) warnTags.push('传球精度低于 8，无法踢出高空球');
    if (p.role !== 'GK' && d.passPower <= 8) warnTags.push('传球力道偏低，长传距离受限');
    if (p.role !== 'GK' && d.dribbling <= 7) warnTags.push('带球偏弱，连续带球易趟大出界');
    if (p.role === 'GK' && d.gkHandling <= 10) warnTags.push('手型偏低，大力射门易脱手');
    if (p.role === 'GK' && d.gkKickAccuracy < 8) warnTags.push('开球精度低于 8，高空大脚受限');

    return `
      <div class="modal-backdrop" id="player-detail-backdrop">
        <div class="modal-card lan-modal-card">
          <div class="modal-header">
            <div>
              <div style="font-size:18px;font-weight:800;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span>#${p.number} ${esc(p.name)}</span>
                <span class="rc-pos">${p.position}</span>
                <span class="style-chip">${ps.label}</span>
                <span class="ovr-badge tier-${tier}">${p.ovr} / 30 · ${meta.shortLabel}</span>
              </div>
              <div class="muted-note" style="margin-top:4px">
                ${esc(team.name)} · ${p.heightCm} cm · ${foot} · 常见失误：${bl.label} · 犯规习惯：${fl.label}（${p.foulTendency ?? 4}/10）
              </div>
            </div>
            <button type="button" class="m3-icon-btn sm" id="btn-close-pdetail" title="关闭">${ICONS.close}</button>
          </div>

          ${
            warnTags.length > 0
              ? `<div class="status-banner err">${warnTags.join('；')}</div>`
              : ''
          }
          ${p.bio ? `<div class="note-box">${esc(p.bio)}</div>` : ''}

          <div class="detail-groups-wrap">
            ${groups
              .map(
                (grp) => `
              <div class="stat-group-card">
                <div class="stat-group-title">${grp.title}</div>
                <div class="detail-stat-grid">
                  ${grp.items
                    .map((item) => {
                      const val = d[item.key];
                      const pct = Math.round((val / 30) * 100);
                      const col = statBarColor(val);
                      return `
                      <div class="detail-stat-item" title="${item.tip}">
                        <div class="detail-stat-top">
                          <span>${item.label}</span>
                          <strong style="color:${col}">${val}</strong>
                        </div>
                        <div class="detail-stat-track">
                          <div class="detail-stat-fill" style="width:${pct}%;background:${col}"></div>
                        </div>
                      </div>
                    `;
                    })
                    .join('')}
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  private renderControlsListHTML(touchMode: boolean): string {
    if (touchMode) {
      return `
        <div class="controls-grid">
          <div class="control-row"><span>左侧摇杆</span><kbd>移动与瞄准方向</kbd></div>
          <div class="control-row"><span>点按球场</span><kbd>手动定向传球 / 切人</kbd></div>
          <div class="control-row"><span>传球 / 抢断</span><kbd>短传蓄力 / 上抢</kbd></div>
          <div class="control-row"><span>射门 / 切人</span><kbd>射门蓄力 / 换防</kbd></div>
          <div class="control-row"><span>高球 / 滑铲</span><kbd>挑传传中 / 滑铲</kbd></div>
          <div class="control-row"><span>过人 / 犯规</span><kbd>变向过人 / 战术犯规</kbd></div>
          <div class="control-row"><span>冲刺</span><kbd>按住加速（外环体力）</kbd></div>
          <div class="control-row"><span>强制疾跑</span><kbd>点顶栏「强跑」锁定持续疾跑</kbd></div>
          <div class="control-row"><span>出击</span><kbd>按住呼唤门将出击</kbd></div>
          <div class="control-row"><span>界外球/定位球换人</span><kbd>点顶栏主罚队员或「换人」</kbd></div>
          <div class="control-row"><span>实时阵型与跑位</span><kbd>点顶栏「战术」或左上快捷指令</kbd></div>
        </div>
      `;
    }
    return `
      <div class="controls-grid">
        <div class="control-row"><span>移动</span><kbd>W A S D / 方向键</kbd></div>
        <div class="control-row"><span>冲刺 / 强制疾跑</span><kbd>Shift / 按 E 键锁定</kbd></div>
        <div class="control-row"><span>地面短传 / 切人</span><kbd>鼠标左键（可蓄力）</kbd></div>
        <div class="control-row"><span>高空球 / 大力手抛</span><kbd>空格 + 鼠标左键</kbd></div>
        <div class="control-row"><span>射门 / 上抢</span><kbd>鼠标右键（可蓄力）</kbd></div>
        <div class="control-row"><span>变向过人 / 滑铲</span><kbd>Q / 鼠标中键</kbd></div>
        <div class="control-row"><span>门将出击</span><kbd>按住 F</kbd></div>
        <div class="control-row"><span>战术犯规</span><kbd>C</kbd></div>
        <div class="control-row"><span>定位球/界外球换主罚</span><kbd>Tab / 点上方球员</kbd></div>
        <div class="control-row"><span>队友跑位呼叫</span><kbd>1 前插 / 2 接应 / 3 套边</kbd></div>
        <div class="control-row"><span>实时阵型与战术</span><kbd>T（或暂停中调整）</kbd></div>
        <div class="control-row"><span>暂停比赛</span><kbd>P / Esc</kbd></div>
      </div>
    `;
  }

  private renderSaveModalHTML(): string {
    if (!this.app.showSaveModal) return '';
    const status = getStorageStatus();
    const customCount = loadCustomTeams().length;
    const compCount = loadCompetitions().length;
    const lastSavedText = status.lastSavedAt
      ? new Date(status.lastSavedAt).toLocaleString('zh-CN', { hour12: false })
      : '尚无写入记录';
    const envBadge = status.nativeBridgeAvailable
      ? '安卓原生文件持久化已开启'
      : status.localStorageAvailable
      ? status.isFileProtocol
        ? '本地网页双备份（更换文件夹/更新文件前建议导出存档）'
        : '浏览器双备份正常（localStorage + IndexedDB）'
      : '当前环境限制本地写入，请通过导出存档保存进度';

    return `
      <div class="modal-backdrop" id="save-modal-backdrop">
        <div class="modal-card" style="width:min(580px,94vw)">
          <div class="modal-header">
            <div class="modal-title">${ICONS.save} 存档管理与迁移</div>
            <button type="button" class="m3-icon-btn sm" id="btn-close-save">${ICONS.close}</button>
          </div>

          <div class="status-banner ${status.nativeBridgeAvailable || status.localStorageAvailable ? 'ok' : 'err'}">
            ${envBadge}
          </div>

          <div class="lan-box">
            <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:13px">
              <span>自建球队：<strong>${customCount} 支</strong></span>
              <span>赛事存档：<strong>${compCount} 个</strong></span>
              <span class="muted-note">最近保存：${lastSavedText}</span>
            </div>
            <label style="display:inline-flex;align-items:center;gap:7px;font-size:12px;color:var(--md-on-surface-variant);cursor:pointer">
              <input type="checkbox" id="chk-save-api" ${this.includeApiInSave ? 'checked' : ''} />
              导出时附带文本模型接口配置（含 API Key）
            </label>
            <div class="lan-btn-row">
              <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" id="btn-save-export-file">
                ${ICONS.download} 导出存档文件 (.json)
              </button>
              <label class="m3-btn m3-btn-tonal m3-btn-sm" style="cursor:pointer">
                ${ICONS.upload} 导入存档文件
                <input type="file" accept=".json,application/json" id="file-save-import" style="display:none" />
              </label>
              <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-save-copy-code">
                ${ICONS.copy} 复制存档码
              </button>
            </div>
          </div>

          <div class="lan-box">
            <div style="font-size:12.5px;font-weight:700;color:var(--md-primary)">粘贴存档码或 JSON 恢复（支持手机与电脑互传）</div>
            <textarea class="m3-textarea lan-code-area" id="ta-save-code" placeholder="粘贴以 YQ1: 开头的存档码或完整存档 JSON">${esc(this.saveCodeInput)}</textarea>
            <div class="lan-btn-row">
              <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-save-restore-code">
                ${ICONS.check} 从文本框恢复存档
              </button>
            </div>
          </div>

          ${
            this.saveNotice
              ? `<div class="status-banner ${this.saveNoticeType}">${esc(this.saveNotice)}</div>`
              : ''
          }
        </div>
      </div>
    `;
  }

  private renderControlsModalHTML(): string {
    if (!this.app.showControlsModal) return '';
    return `
      <div class="modal-backdrop" id="controls-backdrop">
        <div class="modal-card">
          <div class="modal-header">
            <div class="modal-title">${this.app.touchMode ? ICONS.touch : ICONS.keyboard} 操作说明</div>
            <button type="button" class="m3-icon-btn sm" id="btn-close-controls" title="关闭">${ICONS.close}</button>
          </div>
          ${this.renderControlsListHTML(this.app.touchMode)}
          <div class="note-box">
            1–30 能力值分四档：新手（1–4）易传偏与带丢，业余（5–15）普遍偏科，校队（16–25）基本功扎实，核心（26–30）具备明显个人优势。
          </div>
          <div class="modal-actions">
            <button type="button" class="m3-btn m3-btn-filled" id="btn-controls-ok">知道了</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderLobby() {
    this.stopLoop();
    this.app.screen = 'lobby';
    const homeTeam = getTeamById(this.app.homeTeamId);
    const awayTeam = getTeamById(this.app.awayTeamId);
    const resolvedLobbyKits = resolveMatchKits(homeTeam.kit, awayTeam.kit);
    const inspectedTeam = this.app.inspectSide === 'home' ? homeTeam : awayTeam;

    this.root.innerHTML = `
      <div class="lobby-wrap">
        <header class="m3-topbar">
          <div class="brand-lockup">
            <div class="brand-icon">${ICONS.brandMark}</div>
            <div class="brand-text">
              <h1>野球FC <span class="brand-ver">${APP_VERSION}</span></h1>
              <span>${this.app.mode === '11v11' ? '十一人制标准场 · 105×68m' : '八人制校园场 · 68×46m'}</span>
            </div>
          </div>

          <div class="topbar-center">
            <div class="m3-segmented" role="group" aria-label="赛制切换">
              <button type="button" class="m3-seg-btn ${this.app.mode === '11v11' ? 'active' : ''}" data-mode="11v11">
                ${this.app.mode === '11v11' ? ICONS.check : ''} 十一人制
              </button>
              <button type="button" class="m3-seg-btn ${this.app.mode === '8v8' ? 'active' : ''}" data-mode="8v8">
                ${this.app.mode === '8v8' ? ICONS.check : ''} 八人制
              </button>
            </div>
          </div>

          <div class="topbar-actions">
            <div class="theme-picker" aria-label="主题色">
              ${THEME_SEEDS.map(
                (s) =>
                  `<button type="button" class="theme-dot ${this.theme.seed === s.id ? 'active' : ''}" data-theme-seed="${s.id}" style="background:${s.swatch}" title="主题色：${s.label}"></button>`
              ).join('')}
            </div>
            <button type="button" class="m3-icon-btn" id="btn-theme-mode" title="${this.theme.mode === 'dark' ? '切换浅色' : '切换深色'}">
              ${this.theme.mode === 'dark' ? ICONS.sun : ICONS.moon}
            </button>
            <button type="button" class="m3-icon-btn" id="btn-open-save" title="存档管理与备份">${ICONS.save}</button>
            <button type="button" class="m3-icon-btn" id="btn-random" title="随机对阵">${ICONS.shuffle}</button>
            <button type="button" class="m3-btn m3-btn-tonal" id="btn-open-pickup" title="只能操控自己一名队员，其余队友和对手全部黑箱随机匹配">
              ${ICONS.whistle} 野球模式
            </button>
            <button type="button" class="m3-btn m3-btn-tonal" id="btn-open-comp">
              ${ICONS.trophy} 联赛 / 杯赛
            </button>
            <button type="button" class="m3-btn m3-btn-outlined" id="btn-open-lan">
              ${ICONS.signal} ${this.lanSession ? `联机 (${this.lanSession.peerCount}人)` : '联机'}
            </button>
            <button type="button" class="m3-btn m3-btn-outlined" id="btn-open-builder">
              ${ICONS.edit} 编辑球队
            </button>
            <button type="button" class="m3-btn m3-btn-outlined" id="btn-open-pack" title="批量导入或导出多支球队整合包 JSON">
              ${ICONS.upload} 队伍整合包
            </button>
            <button type="button" class="m3-btn m3-btn-filled" id="btn-kickoff">
              ${ICONS.play} ${this.lanSession?.role === 'host' ? `联机开球 (${this.lanSession.peerCount}人)` : '开始比赛'}
            </button>
          </div>
        </header>

        ${
          this.lanSession && (this.lanSession.role === 'host' || this.lanSession.isConnected)
            ? `
          <div class="lan-strip">
            <div class="lan-strip-info">
              <span class="net-pill">${ICONS.signal} ${this.lanSession.role === 'host' ? '房主' : '已连入'} · ${this.lanSession.peerCount}人</span>
              <span>${this.lanSession.members.map((m) => `${esc(m.name)}（${m.team === 'home' ? '主' : '客'}）`).join(' / ')}</span>
            </div>
            <div class="lan-btn-row">
              <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-lan-banner-open">打开房间</button>
              <button type="button" class="m3-btn m3-btn-danger m3-btn-sm" id="btn-lan-banner-leave">断开</button>
            </div>
          </div>
        `
            : ''
        }

        <main class="lobby-grid">
          <section class="m3-panel">
            <div class="panel-head">
              <h2><span class="side-pill home">主队</span> 球队列表</h2>
              <span class="muted-note">${getAllTeams().length} 支</span>
            </div>
            ${this.renderTeamHeroHTML(homeTeam, this.app.homeFormationId, 'home', resolvedLobbyKits.homeKit, false)}
            <div class="team-list">${this.renderTeamListHTML('home')}</div>
          </section>

          <section class="m3-panel">
            <div class="panel-head">
              <h2>阵容详情</h2>
              <div class="m3-segmented">
                <button type="button" class="m3-seg-btn ${this.app.inspectSide === 'home' ? 'active' : ''}" data-inspect="home" style="padding:5px 12px;font-size:12px">
                  主 · ${esc(homeTeam.shortName)}
                </button>
                <button type="button" class="m3-seg-btn ${this.app.inspectSide === 'away' ? 'active' : ''}" data-inspect="away" style="padding:5px 12px;font-size:12px">
                  客 · ${esc(awayTeam.shortName)}
                </button>
              </div>
            </div>
            ${this.renderSquadInspectorHTML(inspectedTeam)}
          </section>

          <section class="m3-panel">
            <div class="panel-head">
              <h2><span class="side-pill away">客队</span> 球队列表</h2>
              <span class="muted-note">${getAllTeams().length} 支</span>
            </div>
            ${this.renderTeamHeroHTML(awayTeam, this.app.awayFormationId, 'away', resolvedLobbyKits.awayKit, resolvedLobbyKits.awaySwapped)}
            <div class="team-list">${this.renderTeamListHTML('away')}</div>
          </section>
        </main>

        <footer class="settings-bar">
          <div class="settings-controls">
            <label class="setting-group">
              <strong>操控</strong>
              <select class="m3-select" id="sel-control" style="padding:6px 10px">
                <option value="home" ${this.app.controlSide === 'home' ? 'selected' : ''}>主队（${esc(homeTeam.shortName)}）</option>
                <option value="away" ${this.app.controlSide === 'away' ? 'selected' : ''}>客队（${esc(awayTeam.shortName)}）</option>
                <option value="spectate" ${this.app.controlSide === 'spectate' ? 'selected' : ''}>电脑观战</option>
              </select>
            </label>

            <label class="setting-group">
              <strong>时长</strong>
              <select class="m3-select" id="sel-duration" style="padding:6px 10px">
                <option value="90" ${this.app.halfDurationSec === 90 ? 'selected' : ''}>3 分钟</option>
                <option value="120" ${this.app.halfDurationSec === 120 ? 'selected' : ''}>4 分钟</option>
                <option value="180" ${this.app.halfDurationSec === 180 ? 'selected' : ''}>6 分钟</option>
                <option value="240" ${this.app.halfDurationSec === 240 ? 'selected' : ''}>8 分钟</option>
              </select>
            </label>

            <label class="setting-group">
              <strong>强度</strong>
              <select class="m3-select" id="sel-diff" style="padding:6px 10px">
                <option value="campus" ${this.app.difficulty === 'campus' ? 'selected' : ''}>校园</option>
                <option value="varsity" ${this.app.difficulty === 'varsity' ? 'selected' : ''}>校队</option>
                <option value="district" ${this.app.difficulty === 'district' ? 'selected' : ''}>区队</option>
              </select>
            </label>

            <div class="setting-group">
              <strong>裁判</strong>
              <select class="m3-select" id="sel-ref-preset" style="padding:6px 10px">
                ${PRESET_REFEREES.map(
                  (r) =>
                    `<option value="${r.id}" ${this.app.referee.id === r.id ? 'selected' : ''}>${r.name} · ${r.title}</option>`
                ).join('')}
                ${
                  this.app.referee.id === 'custom'
                    ? `<option value="custom" selected>${esc(this.app.referee.name)} · 自定义</option>`
                    : ''
                }
              </select>
              <button type="button" class="m3-icon-btn sm" id="btn-custom-ref" title="自定义裁判">${ICONS.sliders}</button>
            </div>
          </div>

          <div class="settings-controls">
            <button type="button" class="m3-btn ${this.app.forceSprint ? 'm3-btn-filled' : 'm3-btn-outlined'} m3-btn-sm" id="btn-lobby-force-sprint" title="开启后移动即强制持续疾跑，且不受低体力停跑限制">
              ${ICONS.feint} 强制疾跑：${this.app.forceSprint ? '开' : '关'}
            </button>
            <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-lobby-touch">
              ${this.app.touchMode ? `${ICONS.touch} 触屏模式` : `${ICONS.keyboard} 键鼠模式`}
            </button>
            ${
              this.app.touchMode
                ? `
              <label class="setting-group">
                <strong>摇杆按键</strong>
                <select class="m3-select" id="sel-lobby-touch-scale" style="padding:6px 10px">
                  <option value="auto" ${this.app.touchScale === 'auto' ? 'selected' : ''}>自适应</option>
                  <option value="large" ${this.app.touchScale === 'large' ? 'selected' : ''}>偏大</option>
                  <option value="xlarge" ${this.app.touchScale === 'xlarge' ? 'selected' : ''}>超大</option>
                </select>
              </label>
            `
                : ''
            }
            <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-open-controls">
              ${ICONS.help} 操作说明
            </button>
          </div>
        </footer>
      </div>
      ${this.renderRefModalHTML()}
      ${this.renderPlayerDetailModalHTML(inspectedTeam)}
      ${this.renderControlsModalHTML()}
      ${this.renderSaveModalHTML()}
      ${this.renderPickupModalHTML()}
      ${this.renderPackModalHTML()}
      ${this.app.showLanModal ? this.lanModal.renderHTML() : ''}
    `;

    // Theme controls
    this.root.querySelectorAll<HTMLButtonElement>('[data-theme-seed]').forEach((btn) => {
      btn.onclick = () => this.setTheme({ seed: btn.dataset.themeSeed as ThemeSeed });
    });
    const modeBtn = this.root.querySelector<HTMLButtonElement>('#btn-theme-mode');
    if (modeBtn) {
      modeBtn.onclick = () => this.setTheme({ mode: this.theme.mode === 'dark' ? 'light' : 'dark' });
    }

    // Lobby events
    this.root.querySelectorAll<HTMLElement>('[data-mode]').forEach((el) => {
      el.onclick = () => this.switchMode(el.dataset.mode as PitchMode);
    });

    this.root.querySelectorAll<HTMLElement>('[data-pick-side]').forEach((el) => {
      el.onclick = () => {
        this.selectTeam(el.dataset.pickSide as 'home' | 'away', el.dataset.teamId!);
      };
    });

    this.root.querySelectorAll<HTMLElement>('[data-inspect]').forEach((el) => {
      el.onclick = () => {
        this.app.inspectSide = el.dataset.inspect as 'home' | 'away';
        this.app.inspectedPlayerId = null;
        this.renderLobby();
      };
    });

    this.root.querySelectorAll<HTMLElement>('[data-inspect-player]').forEach((row) => {
      row.onclick = () => {
        this.app.inspectedPlayerId = row.dataset.inspectPlayer ?? null;
        this.renderLobby();
      };
    });

    const closePDetail = this.root.querySelector<HTMLButtonElement>('#btn-close-pdetail');
    if (closePDetail) {
      closePDetail.onclick = () => {
        this.app.inspectedPlayerId = null;
        this.renderLobby();
      };
    }
    const pDetailBackdrop = this.root.querySelector<HTMLElement>('#player-detail-backdrop');
    if (pDetailBackdrop) {
      pDetailBackdrop.onclick = (e) => {
        if (e.target === pDetailBackdrop) {
          this.app.inspectedPlayerId = null;
          this.renderLobby();
        }
      };
    }

    const openControls = this.root.querySelector<HTMLButtonElement>('#btn-open-controls');
    if (openControls) {
      openControls.onclick = () => {
        this.app.showControlsModal = true;
        this.renderLobby();
      };
    }
    const closeControls = () => {
      this.app.showControlsModal = false;
      this.renderLobby();
    };
    const btnCloseCtrl = this.root.querySelector<HTMLButtonElement>('#btn-close-controls');
    if (btnCloseCtrl) btnCloseCtrl.onclick = closeControls;
    const btnCtrlOk = this.root.querySelector<HTMLButtonElement>('#btn-controls-ok');
    if (btnCtrlOk) btnCtrlOk.onclick = closeControls;
    const ctrlBackdrop = this.root.querySelector<HTMLElement>('#controls-backdrop');
    if (ctrlBackdrop) {
      ctrlBackdrop.onclick = (e) => {
        if (e.target === ctrlBackdrop) closeControls();
      };
    }

    const homeFormSel = this.root.querySelector<HTMLSelectElement>('#sel-home-form');
    if (homeFormSel) {
      homeFormSel.onchange = () => {
        this.app.homeFormationId = homeFormSel.value;
        this.persistLobbyPrefs();
        this.syncHostRoomSettings();
        this.renderLobby();
      };
    }

    const awayFormSel = this.root.querySelector<HTMLSelectElement>('#sel-away-form');
    if (awayFormSel) {
      awayFormSel.onchange = () => {
        this.app.awayFormationId = awayFormSel.value;
        this.persistLobbyPrefs();
        this.syncHostRoomSettings();
        this.renderLobby();
      };
    }

    const ctrlSel = this.root.querySelector<HTMLSelectElement>('#sel-control');
    if (ctrlSel) {
      ctrlSel.onchange = () => {
        this.app.controlSide = ctrlSel.value as ControlSide;
        this.persistLobbyPrefs();
      };
    }

    const durSel = this.root.querySelector<HTMLSelectElement>('#sel-duration');
    if (durSel) {
      durSel.onchange = () => {
        this.app.halfDurationSec = Number(durSel.value);
        this.persistLobbyPrefs();
        this.syncHostRoomSettings();
      };
    }

    const diffSel = this.root.querySelector<HTMLSelectElement>('#sel-diff');
    if (diffSel) {
      diffSel.onchange = () => {
        this.app.difficulty = diffSel.value as Difficulty;
        this.persistLobbyPrefs();
        this.syncHostRoomSettings();
      };
    }

    const refSel = this.root.querySelector<HTMLSelectElement>('#sel-ref-preset');
    if (refSel) {
      refSel.onchange = () => {
        const found = PRESET_REFEREES.find((r) => r.id === refSel.value);
        if (found) {
          this.app.referee = { ...found };
          saveReferee(this.app.referee);
          this.syncHostRoomSettings();
          this.renderLobby();
        }
      };
    }

    this.root.querySelector<HTMLButtonElement>('#btn-lobby-force-sprint')!.onclick = () => {
      this.setForceSprint(!this.app.forceSprint);
      this.renderLobby();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-lobby-touch')!.onclick = () => {
      this.setTouchMode(!this.app.touchMode);
      this.renderLobby();
    };

    const lobbyScaleSel = this.root.querySelector<HTMLSelectElement>('#sel-lobby-touch-scale');
    if (lobbyScaleSel) {
      lobbyScaleSel.onchange = () => {
        this.setTouchScale(lobbyScaleSel.value as TouchScalePref);
      };
    }

    this.root.querySelector<HTMLButtonElement>('#btn-custom-ref')!.onclick = () => {
      this.app.showRefModal = true;
      this.renderLobby();
    };

    if (this.app.showRefModal) {
      this.bindRefModalEvents();
    }
    if (this.app.showLanModal) {
      this.lanModal.bindEvents(this.root, () => this.renderLobby());
    }

    const openLan = () => {
      this.lanModal.syncModeWithSession();
      this.app.showLanModal = true;
      this.renderLobby();
    };
    if (this.app.showSaveModal) {
      const closeSave = () => {
        this.app.showSaveModal = false;
        this.renderLobby();
      };
      const btnCloseSave = this.root.querySelector<HTMLButtonElement>('#btn-close-save');
      if (btnCloseSave) btnCloseSave.onclick = closeSave;
      const saveBd = this.root.querySelector<HTMLElement>('#save-modal-backdrop');
      if (saveBd) {
        saveBd.onclick = (e) => {
          if (e.target === saveBd) closeSave();
        };
      }
      const chkApi = this.root.querySelector<HTMLInputElement>('#chk-save-api');
      if (chkApi) {
        chkApi.onchange = () => {
          this.includeApiInSave = chkApi.checked;
        };
      }
      const btnExport = this.root.querySelector<HTMLButtonElement>('#btn-save-export-file');
      if (btnExport) {
        btnExport.onclick = () => {
          const bundle = buildFullSaveBundle(this.includeApiInSave);
          const dateTag = new Date().toISOString().slice(0, 10);
          const ok = exportJsonFile(`yeqiu-fc-save-${dateTag}.json`, JSON.stringify(bundle, null, 2));
          this.saveNotice = ok ? '完整存档文件已导出。' : '导出失败，可尝试改用「复制存档码」。';
          this.saveNoticeType = ok ? 'ok' : 'err';
          this.renderLobby();
        };
      }
      const btnCopyCode = this.root.querySelector<HTMLButtonElement>('#btn-save-copy-code');
      if (btnCopyCode) {
        btnCopyCode.onclick = async () => {
          const code = encodeSaveCode(buildFullSaveBundle(this.includeApiInSave));
          let copied = false;
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(code);
              copied = true;
            }
          } catch {
            // fallback
          }
          if (!copied) {
            this.saveCodeInput = code;
          }
          this.saveNotice = copied
            ? '已复制 YQ1 存档码，可发到其他设备粘贴恢复。'
            : '已填入下方文本框，请全选复制保存。';
          this.saveNoticeType = 'ok';
          this.renderLobby();
        };
      }
      const fileInp = this.root.querySelector<HTMLInputElement>('#file-save-import');
      if (fileInp) {
        fileInp.onchange = async () => {
          const f = fileInp.files?.[0];
          if (!f) return;
          try {
            const text = await f.text();
            const bundle = parseSaveInput(text);
            const { restoredKeys } = restoreFullSaveBundle(bundle);
            this.reloadAllFromStorage();
            this.saveNotice = `存档恢复成功（共载入 ${restoredKeys} 项数据）。`;
            this.saveNoticeType = 'ok';
          } catch (err) {
            this.saveNotice = err instanceof Error ? err.message : String(err);
            this.saveNoticeType = 'err';
          }
          this.renderLobby();
        };
      }
      const taCode = this.root.querySelector<HTMLTextAreaElement>('#ta-save-code');
      if (taCode) {
        taCode.oninput = () => {
          this.saveCodeInput = taCode.value;
        };
      }
      const btnRestoreCode = this.root.querySelector<HTMLButtonElement>('#btn-save-restore-code');
      if (btnRestoreCode) {
        btnRestoreCode.onclick = () => {
          if (!this.saveCodeInput.trim()) {
            this.saveNotice = '请先粘贴存档码或 JSON 内容。';
            this.saveNoticeType = 'err';
            this.renderLobby();
            return;
          }
          try {
            const bundle = parseSaveInput(this.saveCodeInput);
            const { restoredKeys } = restoreFullSaveBundle(bundle);
            this.reloadAllFromStorage();
            this.saveCodeInput = '';
            this.saveNotice = `存档恢复成功（共载入 ${restoredKeys} 项数据）。`;
            this.saveNoticeType = 'ok';
          } catch (err) {
            this.saveNotice = err instanceof Error ? err.message : String(err);
            this.saveNoticeType = 'err';
          }
          this.renderLobby();
        };
      }
    }

    this.root.querySelector<HTMLButtonElement>('#btn-open-save')!.onclick = () => {
      this.saveNotice = '';
      this.app.showSaveModal = true;
      this.renderLobby();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-open-pickup')!.onclick = () => {
      this.app.showPickupModal = true;
      this.renderLobby();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-open-comp')!.onclick = () => {
      this.openCompetition();
    };
    this.root.querySelector<HTMLButtonElement>('#btn-open-lan')!.onclick = openLan;
    const bannerOpen = this.root.querySelector<HTMLButtonElement>('#btn-lan-banner-open');
    if (bannerOpen) bannerOpen.onclick = openLan;
    const bannerLeave = this.root.querySelector<HTMLButtonElement>('#btn-lan-banner-leave');
    if (bannerLeave) {
      bannerLeave.onclick = () => {
        this.destroyLanSession();
        this.renderLobby();
      };
    }

    this.root.querySelector<HTMLButtonElement>('#btn-open-builder')!.onclick = () => {
      const inspected = this.app.inspectSide === 'home' ? homeTeam : awayTeam;
      this.openBuilder(inspected.isCustom ? inspected.id : undefined);
    };

    this.root.querySelector<HTMLButtonElement>('#btn-open-pack')!.onclick = () => {
      this.packNotice = '';
      this.app.showPackModal = true;
      this.renderLobby();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-random')!.onclick = () =>
      this.randomizeMatchup();

    this.root.querySelector<HTMLButtonElement>('#btn-kickoff')!.onclick = () => {
      sfx.unlock();
      this.pickupRevealMap = null;
      clearTransientTeams();
      this.startMatch();
    };

    this.bindPickupModalEvents();
    this.bindPackModalEvents();
  }

  private renderPackModalHTML(): string {
    if (!this.app.showPackModal) return '';
    const customCount = loadCustomTeams().length;
    return `
      <div class="modal-backdrop" id="pack-modal-backdrop">
        <div class="modal-card" style="width:min(580px,94vw)">
          <div class="modal-header">
            <div class="modal-title">${ICONS.upload} 队伍整合包 · 批量导入与导出</div>
            <button type="button" class="m3-icon-btn sm" id="btn-close-pack">${ICONS.close}</button>
          </div>
          <div class="note-box" style="font-size:12.5px;line-height:1.6">
            支持一键导入包含多支球队的 <code>.json</code> 整合包（兼容标准整合包、球队数组、单队 JSON 或存档导出文件），快速扩充中学/高校/动漫/足坛自定义校队库！
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <span class="field-label" style="margin:0">导入方式：</span>
            <div class="m3-segmented">
              <button type="button" class="m3-seg-btn ${this.packImportMode === 'append' ? 'active' : ''}" data-pack-mode="append" style="padding:5px 12px;font-size:12px">追加到现有球队</button>
              <button type="button" class="m3-seg-btn ${this.packImportMode === 'replace' ? 'active' : ''}" data-pack-mode="replace" style="padding:5px 12px;font-size:12px">替换全部自建队</button>
            </div>
          </div>

          <label style="display:inline-flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer">
            <input type="checkbox" id="chk-pack-auto-league" ${this.packAutoCreateLeague ? 'checked' : ''} />
            导入 ≥ 4 支球队时，自动为该整合包创建联赛并进入赛事中心
          </label>

          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" id="btn-pack-pick-file">
              ${ICONS.upload} 选择整合包 .json 文件导入
            </button>
            <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-pack-export-custom" ${customCount === 0 ? 'disabled' : ''}>
              ${ICONS.download} 导出自建队整合包 (${customCount}队)
            </button>
            <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-pack-export-template">
              ${ICONS.download} 导出预设24校模板包
            </button>
          </div>

          <label class="field-label">或直接粘贴整合包 JSON 文本
            <textarea class="m3-textarea" id="txt-pack-json" rows="4" placeholder='{"format":"campus_fifa_team_pack_v1","packName":"我的整合包","teams":[...]}'>${esc(this.packTextInput)}</textarea>
          </label>

          ${this.packNotice ? `<div class="status-banner ${this.packNoticeType}">${esc(this.packNotice)}</div>` : ''}

          <div class="modal-actions">
            <button type="button" class="m3-btn m3-btn-outlined" id="btn-cancel-pack">关闭</button>
            <button type="button" class="m3-btn m3-btn-filled" id="btn-pack-import-text">${ICONS.check} 解析粘贴文本并导入</button>
          </div>
        </div>
      </div>
    `;
  }

  private handlePackImportResult(rawText: string) {
    try {
      const res = importTeamPack(rawText, this.packImportMode);
      const first = res.importedTeams[0];
      if (first) {
        this.app.homeTeamId = first.id;
        if (res.importedTeams[1]) this.app.awayTeamId = res.importedTeams[1].id;
        this.persistLobbyPrefs();
      }
      this.packTextInput = '';
      if (this.packAutoCreateLeague && res.importedTeams.length >= 4) {
        const divCount = res.importedTeams.length >= 12 ? 2 : 1;
        const created = createCompetition({
          name: `${res.packName}联赛`,
          type: 'league',
          mode: this.app.mode,
          doubleRound: false,
          difficulty: this.app.difficulty,
          halfDurationSec: this.app.halfDurationSec,
          teamIds: res.importedTeams.map((t) => t.id),
          divisionCount: divCount,
          promoteCount: divCount >= 2 ? 2 : 0,
          seedByRating: true,
          userTeamId: res.importedTeams[0].id,
        });
        upsertCompetition(created);
        this.app.showPackModal = false;
        this.openCompetition(created.id);
        return;
      }
      this.packNotice = `成功导入整合包「${res.packName}」，共导入 ${res.importedTeams.length} 支球队（当前自建队库共 ${res.totalCustom} 支）。`;
      this.packNoticeType = 'ok';
      this.renderLobby();
    } catch (err) {
      this.packNotice = `导入失败：${err instanceof Error ? err.message : String(err)}`;
      this.packNoticeType = 'err';
      this.renderLobby();
    }
  }

  private bindPackModalEvents() {
    if (!this.app.showPackModal) return;
    const close = () => {
      this.app.showPackModal = false;
      this.renderLobby();
    };
    this.root.querySelector<HTMLButtonElement>('#btn-close-pack')!.onclick = close;
    this.root.querySelector<HTMLButtonElement>('#btn-cancel-pack')!.onclick = close;
    const bd = this.root.querySelector<HTMLElement>('#pack-modal-backdrop');
    if (bd) {
      bd.onclick = (e) => {
        if (e.target === bd) close();
      };
    }
    this.root.querySelectorAll<HTMLButtonElement>('[data-pack-mode]').forEach((btn) => {
      btn.onclick = () => {
        this.packImportMode = btn.dataset.packMode as 'append' | 'replace';
        this.renderLobby();
      };
    });
    const chkAuto = this.root.querySelector<HTMLInputElement>('#chk-pack-auto-league');
    if (chkAuto) {
      chkAuto.onchange = () => {
        this.packAutoCreateLeague = chkAuto.checked;
      };
    }
    const txt = this.root.querySelector<HTMLTextAreaElement>('#txt-pack-json')!;
    txt.oninput = () => {
      this.packTextInput = txt.value;
    };

    this.root.querySelector<HTMLButtonElement>('#btn-pack-pick-file')!.onclick = () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json,application/json';
      inp.onchange = async () => {
        const file = inp.files?.[0];
        if (!file) return;
        const text = await file.text();
        this.handlePackImportResult(text);
      };
      inp.click();
    };

    this.root.querySelector<HTMLButtonElement>('#btn-pack-import-text')!.onclick = () => {
      this.handlePackImportResult(this.packTextInput);
    };

    const expCustom = this.root.querySelector<HTMLButtonElement>('#btn-pack-export-custom');
    if (expCustom) {
      expCustom.onclick = () => {
        const list = loadCustomTeams();
        if (list.length === 0) return;
        const bundle = buildTeamPackBundle(list, '我的野球FC自建队整合包');
        const ok = exportJsonFile(
          `yeqiu-custom-pack-${list.length}teams.json`,
          JSON.stringify(bundle, null, 2)
        );
        this.packNotice = ok ? `已导出自建队整合包（共 ${list.length} 支球队）。` : '导出失败，请重试。';
        this.packNoticeType = ok ? 'ok' : 'err';
        this.renderLobby();
      };
    }

    this.root.querySelector<HTMLButtonElement>('#btn-pack-export-template')!.onclick = () => {
      const bundle = buildTeamPackBundle(TEAMS, '预设24校高中联赛模板整合包');
      const ok = exportJsonFile('yeqiu-preset-24schools-pack.json', JSON.stringify(bundle, null, 2));
      this.packNotice = ok ? '已导出预设 24 校模板整合包（可自由修改后重新导入）。' : '导出失败，请重试。';
      this.packNoticeType = ok ? 'ok' : 'err';
      this.renderLobby();
    };
  }

  private renderPickupModalHTML(): string {
    if (!this.app.showPickupModal) return '';
    const o = this.pickupOpts;
    const tier = getRatingTier(o.ovrLevel);
    const tierMeta = TIER_META[tier];
    const posOptions: Array<[PickupPositionChoice, string]> = [
      ['ST', '前锋 ST'],
      ['LW', '边锋 LW'],
      ['CAM', '前腰 CAM'],
      ['CM', '中场 CM'],
      ['CB', '中卫 CB'],
    ];
    return `
      <div class="modal-backdrop" id="pickup-modal-backdrop">
        <div class="modal-card" style="width:min(540px,94vw)">
          <div class="modal-header">
            <div class="modal-title">${ICONS.whistle} 野球模式 · 单人黑箱盲盒</div>
            <button type="button" class="m3-icon-btn sm" id="btn-close-pickup">${ICONS.close}</button>
          </div>
          <div class="note-box" style="font-size:12.5px;line-height:1.6">
            <strong>玩法规则：</strong>整场你<strong>只能操控自己一名队员</strong>（禁止切人）。其余队友和对手均从全市 24 支高中校队中随机盲抽，场上<strong>完全黑箱隐藏</strong>真实姓名、能力值与大腿光环；己方队友持球时按 <strong>左键</strong>（或触屏传球键）可向球友喊<strong>「要球!」</strong>，终场哨响后揭晓全场球友真实身份！
          </div>
          <div class="form-grid-3">
            <label class="field-label">你的名字
              <input class="m3-input" id="inp-pk-name" value="${esc(o.playerName)}" maxlength="10" />
            </label>
            <label class="field-label">球衣号码
              <input class="m3-input" id="inp-pk-num" type="number" min="1" max="99" value="${o.playerNumber}" />
            </label>
            <label class="field-label">身高 (cm)
              <input class="m3-input" id="inp-pk-height" type="number" min="140" max="210" value="${o.heightCm}" />
            </label>
          </div>
          <div>
            <div class="field-label" style="margin-bottom:6px">上场位置</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${posOptions
                .map(
                  ([pos, lbl]) =>
                    `<button type="button" class="m3-chip-btn ${o.position === pos ? 'selected' : ''}" data-pk-pos="${pos}">${lbl}</button>`
                )
                .join('')}
            </div>
          </div>
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <span class="field-label">你的个人实力</span>
              <span class="m3-chip" id="pk-ovr-badge" style="background:${tierMeta.bg};color:${tierMeta.color};font-weight:700">能力 ${o.ovrLevel} · ${tierMeta.shortLabel}</span>
            </div>
            <input type="range" id="rng-pk-ovr" min="2" max="30" value="${o.ovrLevel}" style="width:100%" />
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
              <button type="button" class="m3-chip-btn" data-pk-ovr="4">纯新手 (4)</button>
              <button type="button" class="m3-chip-btn" data-pk-ovr="12">业余球友 (12)</button>
              <button type="button" class="m3-chip-btn" data-pk-ovr="20">校队主力 (20)</button>
              <button type="button" class="m3-chip-btn" data-pk-ovr="27">区市大腿 (27)</button>
            </div>
          </div>
          <div class="form-grid-3">
            <label class="field-label">野球赛制
              <select class="m3-select" id="sel-pk-mode">
                <option value="8v8" ${o.mode === '8v8' ? 'selected' : ''}>八人制（推荐）</option>
                <option value="11v11" ${o.mode === '11v11' ? 'selected' : ''}>十一人制</option>
              </select>
            </label>
            <label class="field-label">单场时长
              <select class="m3-select" id="sel-pk-dur">
                <option value="90" ${o.halfDurationSec === 90 ? 'selected' : ''}>3 分钟</option>
                <option value="120" ${o.halfDurationSec === 120 ? 'selected' : ''}>4 分钟</option>
                <option value="180" ${o.halfDurationSec === 180 ? 'selected' : ''}>6 分钟</option>
              </select>
            </label>
            <label class="field-label">节奏强度
              <select class="m3-select" id="sel-pk-diff">
                <option value="campus" ${o.difficulty === 'campus' ? 'selected' : ''}>校园</option>
                <option value="varsity" ${o.difficulty === 'varsity' ? 'selected' : ''}>校队</option>
                <option value="district" ${o.difficulty === 'district' ? 'selected' : ''}>区队</option>
              </select>
            </label>
          </div>
          <div class="modal-actions">
            <button type="button" class="m3-btn m3-btn-outlined" id="btn-cancel-pickup">取消</button>
            <button type="button" class="m3-btn m3-btn-filled" id="btn-start-pickup">${ICONS.play} 盲抽组队 · 立即上场</button>
          </div>
        </div>
      </div>
    `;
  }

  private bindPickupModalEvents() {
    if (!this.app.showPickupModal) return;
    const close = () => {
      this.app.showPickupModal = false;
      this.renderLobby();
    };
    this.root.querySelector<HTMLButtonElement>('#btn-close-pickup')!.onclick = close;
    this.root.querySelector<HTMLButtonElement>('#btn-cancel-pickup')!.onclick = close;
    const bd = this.root.querySelector<HTMLElement>('#pickup-modal-backdrop');
    if (bd) {
      bd.onclick = (e) => {
        if (e.target === bd) close();
      };
    }
    this.root.querySelector<HTMLInputElement>('#inp-pk-name')!.oninput = (e) => {
      this.pickupOpts.playerName = (e.currentTarget as HTMLInputElement).value;
    };
    this.root.querySelector<HTMLInputElement>('#inp-pk-num')!.oninput = (e) => {
      this.pickupOpts.playerNumber = Number((e.currentTarget as HTMLInputElement).value) || 10;
    };
    this.root.querySelector<HTMLInputElement>('#inp-pk-height')!.oninput = (e) => {
      this.pickupOpts.heightCm = Number((e.currentTarget as HTMLInputElement).value) || 176;
    };
    this.root.querySelectorAll<HTMLButtonElement>('[data-pk-pos]').forEach((b) => {
      b.onclick = () => {
        this.pickupOpts.position = b.dataset.pkPos as PickupPositionChoice;
        this.renderLobby();
      };
    });
    const rng = this.root.querySelector<HTMLInputElement>('#rng-pk-ovr')!;
    rng.oninput = () => {
      this.pickupOpts.ovrLevel = Number(rng.value);
      const badge = this.root.querySelector<HTMLElement>('#pk-ovr-badge');
      if (badge) {
        const meta = TIER_META[getRatingTier(this.pickupOpts.ovrLevel)];
        badge.textContent = `能力 ${this.pickupOpts.ovrLevel} · ${meta.shortLabel}`;
        badge.style.background = meta.bg;
        badge.style.color = meta.color;
      }
    };
    this.root.querySelectorAll<HTMLButtonElement>('[data-pk-ovr]').forEach((b) => {
      b.onclick = () => {
        this.pickupOpts.ovrLevel = Number(b.dataset.pkOvr);
        this.renderLobby();
      };
    });
    this.root.querySelector<HTMLSelectElement>('#sel-pk-mode')!.onchange = (e) => {
      this.pickupOpts.mode = (e.currentTarget as HTMLSelectElement).value as PitchMode;
    };
    this.root.querySelector<HTMLSelectElement>('#sel-pk-dur')!.onchange = (e) => {
      this.pickupOpts.halfDurationSec = Number((e.currentTarget as HTMLSelectElement).value);
    };
    this.root.querySelector<HTMLSelectElement>('#sel-pk-diff')!.onchange = (e) => {
      this.pickupOpts.difficulty = (e.currentTarget as HTMLSelectElement).value as Difficulty;
    };
    this.root.querySelector<HTMLButtonElement>('#btn-start-pickup')!.onclick = () => {
      sfx.unlock();
      this.app.showPickupModal = false;
      this.startPickupMatch();
    };
  }

  private startPickupMatch() {
    this.activeCompCtx = null;
    const bundle = createPickupMatchBundle({
      ...this.pickupOpts,
      referee: { ...this.app.referee },
    });
    this.pickupRevealMap = bundle.revealMap;
    this.startMatch(undefined, bundle.config);
  }

  private renderRefModalHTML(): string {
    if (!this.app.showRefModal) return '';
    const ref = this.app.referee;
    return `
      <div class="modal-backdrop" id="ref-modal-backdrop">
        <div class="modal-card" style="width:min(480px,92vw)">
          <div class="modal-header">
            <div class="modal-title">${ICONS.whistle} 主裁判设置</div>
            <button type="button" class="m3-icon-btn sm" id="btn-ref-close" title="关闭">${ICONS.close}</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            ${PRESET_REFEREES.map(
              (pr) =>
                `<button type="button" class="m3-chip-btn ${ref.id === pr.id ? 'selected' : ''}" data-ref-quick="${pr.id}">${pr.name}</button>`
            ).join('')}
          </div>
          <label class="field-label">
            称呼
            <input class="m3-input" id="inp-ref-name" value="${esc(ref.name)}" maxlength="12" />
          </label>
          <div class="sliders-grid">
            <div class="slider-item">
              <div class="slider-top"><span>吹哨尺度</span><strong>${ref.foulStrictness} / 10</strong></div>
              <input type="range" min="1" max="10" value="${ref.foulStrictness}" id="inp-ref-foul" />
            </div>
            <div class="slider-item">
              <div class="slider-top"><span>出牌尺度</span><strong>${ref.cardStrictness} / 10</strong></div>
              <input type="range" min="1" max="10" value="${ref.cardStrictness}" id="inp-ref-card" />
            </div>
            <div class="slider-item">
              <div class="slider-top"><span>判罚准度</span><strong>${ref.accuracy} / 10</strong></div>
              <input type="range" min="1" max="10" value="${ref.accuracy}" id="inp-ref-acc" />
            </div>
            <div class="slider-item">
              <div class="slider-top"><span>判罚偏向</span></div>
              <select class="m3-select" id="sel-ref-bias" style="width:100%;padding:6px 10px">
                <option value="neutral" ${ref.bias === 'neutral' ? 'selected' : ''}>中立</option>
                <option value="home" ${ref.bias === 'home' ? 'selected' : ''}>偏向主队</option>
                <option value="away" ${ref.bias === 'away' ? 'selected' : ''}>偏向客队</option>
              </select>
            </div>
          </div>
          <div class="note-box">
            吹哨与出牌尺度影响对抗与滑铲的判罚频率；判罚准度较低时可能出现漏判越位或犯规。
          </div>
          <div class="modal-actions">
            <button type="button" class="m3-btn m3-btn-filled" id="btn-ref-done">${ICONS.check} 保存</button>
          </div>
        </div>
      </div>
    `;
  }

  private bindRefModalEvents() {
    const ref = this.app.referee;
    const closeRef = () => {
      saveReferee(this.app.referee);
      this.app.showRefModal = false;
      this.syncHostRoomSettings();
      this.renderLobby();
    };
    const closeBtn = this.root.querySelector<HTMLButtonElement>('#btn-ref-close');
    if (closeBtn) closeBtn.onclick = closeRef;
    const backdrop = this.root.querySelector<HTMLElement>('#ref-modal-backdrop');
    if (backdrop) {
      backdrop.onclick = (e) => {
        if (e.target === backdrop) closeRef();
      };
    }

    this.root.querySelectorAll<HTMLButtonElement>('[data-ref-quick]').forEach((btn) => {
      btn.onclick = () => {
        const found = PRESET_REFEREES.find((r) => r.id === btn.dataset.refQuick);
        if (found) {
          this.app.referee = { ...found };
          saveReferee(this.app.referee);
          this.renderLobby();
        }
      };
    });
    const markCustom = () => {
      ref.id = 'custom';
      ref.title = '自定义';
      saveReferee(ref);
    };
    this.root.querySelector<HTMLInputElement>('#inp-ref-name')!.onchange = (e) => {
      ref.name = (e.currentTarget as HTMLInputElement).value.trim() || '主裁判';
      markCustom();
    };
    this.root.querySelector<HTMLInputElement>('#inp-ref-foul')!.oninput = (e) => {
      ref.foulStrictness = Number((e.currentTarget as HTMLInputElement).value);
      markCustom();
      this.renderLobby();
    };
    this.root.querySelector<HTMLInputElement>('#inp-ref-card')!.oninput = (e) => {
      ref.cardStrictness = Number((e.currentTarget as HTMLInputElement).value);
      markCustom();
      this.renderLobby();
    };
    this.root.querySelector<HTMLInputElement>('#inp-ref-acc')!.oninput = (e) => {
      ref.accuracy = Number((e.currentTarget as HTMLInputElement).value);
      markCustom();
      this.renderLobby();
    };
    this.root.querySelector<HTMLSelectElement>('#sel-ref-bias')!.onchange = (e) => {
      ref.bias = (e.currentTarget as HTMLSelectElement).value as RefereeBias;
      markCustom();
    };
    this.root.querySelector<HTMLButtonElement>('#btn-ref-done')!.onclick = closeRef;
  }

  private startMatch(
    remoteSpec?: { config: MatchConfig; homeTeam: TeamData; awayTeam: TeamData },
    overrideConfig?: MatchConfig
  ) {
    let config: MatchConfig;
    let homeTeam: TeamData;
    let awayTeam: TeamData;

    if (remoteSpec && this.lanSession?.role === 'guest') {
      this.activeCompCtx = null;
      registerTransientTeams([remoteSpec.homeTeam, remoteSpec.awayTeam]);
      homeTeam = remoteSpec.homeTeam;
      awayTeam = remoteSpec.awayTeam;
      config = {
        ...remoteSpec.config,
        localCtrlId: this.lanSession.localId,
      };
    } else if (overrideConfig) {
      clearTransientTeams();
      config = overrideConfig;
      homeTeam = getTeamById(config.homeTeamId);
      awayTeam = getTeamById(config.awayTeamId);
    } else {
      this.activeCompCtx = null;
      clearTransientTeams();
      const isLanHost = this.lanSession?.role === 'host';
      config = {
        mode: this.app.mode,
        homeTeamId: this.app.homeTeamId,
        awayTeamId: this.app.awayTeamId,
        homeFormationId: getFormationById(this.app.homeFormationId, this.app.mode).id,
        awayFormationId: getFormationById(this.app.awayFormationId, this.app.mode).id,
        controlSide: this.app.controlSide,
        humans: isLanHost ? this.lanSession!.buildHumanSlots() : undefined,
        localCtrlId: isLanHost ? this.lanSession!.localId : 'local',
        halfDurationSec: this.app.halfDurationSec,
        difficulty: this.app.difficulty,
        referee: { ...this.app.referee },
      };
      homeTeam = getTeamById(config.homeTeamId);
      awayTeam = getTeamById(config.awayTeamId);
      if (isLanHost) {
        this.lanSession!.broadcastMatchStart(config, homeTeam, awayTeam);
      }
    }

    this.matchState = createMatchState(config);
    this.app.screen = 'match';
    this.app.summaryTab = 'overview';
    this.app.summaryRatingSide = config.controlSide === 'away' ? 'away' : 'home';

    const resolvedKits = resolveMatchKits(homeTeam.kit, awayTeam.kit);
    const modeLabel = config.mode === '11v11' ? '11v11' : '8v8';
    const lanBadge = this.lanSession
      ? `<div class="net-pill" id="hud-net-pill">${ICONS.signal} ${
          this.lanSession.role === 'host'
            ? `房主 · ${this.lanSession.peerCount}人`
            : `客机 · ${this.lanSession.hostRttMs || '--'}ms`
        }</div>`
      : '';

    this.root.innerHTML = `
      <div class="match-container ${this.app.touchMode ? 'touch-mode' : ''} ${this.app.perfMode ? 'perf-mode' : ''}">
        <canvas id="pitch-canvas"></canvas>

        <div class="hud-scoreboard">
          <div class="sb-team">
            <span class="sb-swatch" style="background:${resolvedKits.homeKit.primary}"></span>
            <span>${esc(homeTeam.shortName)}</span>
          </div>
          <div class="sb-score" id="hud-score">0 - 0</div>
          <div class="sb-team">
            <span>${esc(awayTeam.shortName)}</span>
            <span class="sb-swatch" style="background:${resolvedKits.awayKit.primary}"></span>
          </div>
          <div class="sb-clock" id="hud-clock">00'<span>上半场 · ${modeLabel}</span></div>
        </div>
        ${lanBadge ? `<div class="hud-net-wrap">${lanBadge}</div>` : ''}

        <div class="portrait-tip" id="portrait-tip">
          <span>横屏视野更完整</span>
          <button type="button" id="btn-portrait-fs">横屏全屏</button>
          <button type="button" id="btn-portrait-close">${ICONS.close}</button>
        </div>

        <div class="hud-actions">
          <button type="button" class="hud-icon-btn ${this.showTacticsDrawer ? 'active-toggle' : ''}" id="btn-tactics" title="阵型与实时战术（快捷键 T）">
            ${ICONS.sliders}<span>战术</span>
          </button>
          <button type="button" class="hud-icon-btn ${this.app.forceSprint ? 'active-toggle' : ''}" id="btn-force-sprint" title="强制疾跑（快捷键 E）">
            ${ICONS.feint}<span>${this.app.forceSprint ? '强跑 开' : '强跑'}</span>
          </button>
          <button type="button" class="hud-icon-btn ${this.app.perfMode ? 'active-toggle' : ''}" id="btn-perf-mode" title="切换流畅模式/高清画质（手机推荐流畅）">
            ${ICONS.spark}<span>${this.app.perfMode ? '流畅' : '高清'}</span>
          </button>
          <button type="button" class="hud-icon-btn" id="btn-touch-toggle" title="切换触屏/键鼠">
            ${this.app.touchMode ? `${ICONS.touch}<span>触屏</span>` : `${ICONS.keyboard}<span>键鼠</span>`}
          </button>
          <button type="button" class="hud-icon-btn square" id="btn-fullscreen" title="全屏">${ICONS.fullscreen}</button>
          <button type="button" class="hud-icon-btn square" id="btn-mute" title="音效">${sfx.muted ? ICONS.volumeOff : ICONS.volumeOn}</button>
          <button type="button" class="hud-icon-btn" id="btn-names" title="球员姓名">${ICONS.tag}<span>${this.app.showAllNames ? '开' : '关'}</span></button>
          <button type="button" class="hud-icon-btn square" id="btn-pause" title="暂停">${ICONS.pause}</button>
          <button type="button" class="hud-icon-btn square" id="btn-exit" title="返回大厅">${ICONS.back}</button>
        </div>

        <div class="hud-player-card" id="hud-player-card"></div>

        <div class="hud-setpiece-bar" id="hud-setpiece-bar" style="display:none"></div>

        <div class="hud-tactics-strip" id="hud-tactics-strip"></div>
        <div class="hud-tactics-drawer" id="hud-tactics-drawer" style="display:none"></div>

        <div class="hud-right-panel">
          <div class="hud-commentary" id="hud-commentary"></div>
          <div class="hud-keys">
            ${
              config.pickup?.enabled
                ? `<kbd>野球黑箱单控</kbd> 仅操控自己 · 队友持球时 <kbd>左键</kbd>要球 / <kbd>空格+左键</kbd>要高球<br/>
                   <kbd>WASD</kbd>跑位 <kbd>Shift/E</kbd>冲刺 <kbd>左键</kbd>传球 <kbd>右键</kbd>射门/上抢 <kbd>Q</kbd>过人/滑铲 <kbd>1/2/3</kbd>呼喊跑位`
                : `<kbd>WASD</kbd>移动 <kbd>Shift/E</kbd>冲刺/强跑 <kbd>左键</kbd>短传/切人 <kbd>空格+左键</kbd>高球<br/>
                   <kbd>右键</kbd>射门/上抢 <kbd>Q</kbd>过人/滑铲 <kbd>F</kbd>出击 <kbd>C</kbd>犯规 <kbd>1/2/3</kbd>跑位 <kbd>T</kbd>战术 <kbd>Tab</kbd>换主罚`
            }
          </div>
        </div>

        <div id="hud-overlay"></div>
      </div>
    `;

    this.canvas = this.root.querySelector<HTMLCanvasElement>('#pitch-canvas');
    this.ctx = this.canvas ? this.canvas.getContext('2d', { alpha: false }) : null;
    this.hudScoreEl = this.root.querySelector('#hud-score');
    this.hudClockEl = this.root.querySelector('#hud-clock');
    this.hudNetPillEl = this.root.querySelector('#hud-net-pill');
    this.hudCardEl = this.root.querySelector('#hud-player-card');
    this.hudCommEl = this.root.querySelector('#hud-commentary');
    this.hudSpBarEl = this.root.querySelector('#hud-setpiece-bar');
    this.hudStaminaFillEl = null;
    this.hudStaminaNumEl = null;
    this.lastHudScoreKey = '';
    this.lastHudClockKey = '';
    this.lastHudNetKey = '';
    this.lastHudCardKey = '';
    this.lastHudStaminaInt = -1;
    this.lastHudCommKey = '';
    this.input.bindCanvas(this.canvas);
    this.input.mouseEnabled = !this.app.touchMode;
    this.resizeCanvas();

    const mc = this.root.querySelector<HTMLElement>('.match-container');
    if (mc && this.canvas) {
      this.touchOverlay.setScalePref(this.app.touchScale);
      this.touchOverlay.setForceSprint(this.app.forceSprint);
      this.touchOverlay.mount(mc, this.canvas, this.app.touchMode);
    }

    this.root.querySelector<HTMLButtonElement>('#btn-tactics')!.onclick = () => {
      if (this.lanSession?.role === 'guest') return;
      this.showTacticsDrawer = !this.showTacticsDrawer;
      this.lastTacticsUiKey = '';
      this.updateTacticsUI();
    };
    this.root.querySelector<HTMLButtonElement>('#btn-force-sprint')!.onclick = () => {
      this.setForceSprint(!this.app.forceSprint);
    };
    this.root.querySelector<HTMLButtonElement>('#btn-perf-mode')!.onclick = () => {
      this.setPerfMode(!this.app.perfMode);
    };
    this.root.querySelector<HTMLButtonElement>('#btn-touch-toggle')!.onclick = () => {
      this.setTouchMode(!this.app.touchMode);
    };
    this.root.querySelector<HTMLButtonElement>('#btn-fullscreen')!.onclick = () => {
      this.toggleFullscreenLandscape();
    };
    const pFsBtn = this.root.querySelector<HTMLButtonElement>('#btn-portrait-fs');
    if (pFsBtn) pFsBtn.onclick = () => this.toggleFullscreenLandscape();
    const pCloseBtn = this.root.querySelector<HTMLButtonElement>('#btn-portrait-close');
    if (pCloseBtn) {
      pCloseBtn.onclick = () => {
        this.root.querySelector('#portrait-tip')?.classList.add('dismissed');
      };
    }

    this.root.querySelector<HTMLButtonElement>('#btn-mute')!.onclick = (e) => {
      sfx.muted = !sfx.muted;
      (e.currentTarget as HTMLButtonElement).innerHTML = sfx.muted ? ICONS.volumeOff : ICONS.volumeOn;
    };
    this.root.querySelector<HTMLButtonElement>('#btn-names')!.onclick = (e) => {
      this.app.showAllNames = !this.app.showAllNames;
      (e.currentTarget as HTMLButtonElement).innerHTML = `${ICONS.tag}<span>${this.app.showAllNames ? '开' : '关'}</span>`;
    };
    this.root.querySelector<HTMLButtonElement>('#btn-pause')!.onclick = () => {
      if (this.matchState) {
        if (this.lanSession?.role === 'guest') {
          this.matchState.paused = !this.matchState.paused;
          this.updateOverlay();
          return;
        }
        this.matchState.paused = !this.matchState.paused;
        this.lanSession?.maybeBroadcastSnapshot(this.matchState, performance.now(), true);
        this.updateOverlay();
      }
    };
    this.root.querySelector<HTMLButtonElement>('#btn-exit')!.onclick = () => {
      if (this.activeCompCtx) {
        this.openCompetition(this.activeCompCtx.compId);
        return;
      }
      if (this.matchState?.config.pickup?.enabled) {
        this.pickupRevealMap = null;
        clearTransientTeams();
      }
      if (this.lanSession?.role === 'host') {
        this.lanSession.broadcastReturnLobby();
      } else if (this.lanSession?.role === 'guest') {
        this.destroyLanSession();
      }
      this.renderLobby();
    };

    this.showTacticsDrawer = false;
    this.tacticsEditSide =
      this.matchState?.config.controlSide === 'away' ? 'away' : 'home';
    this.lastSetPieceUiKey = '';
    this.lastTacticsUiKey = '';
    this.updateHUD();
    this.updateTacticsUI();
    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private getEditableTacticsTeam(state: MatchState): 'home' | 'away' {
    const localCtrl = state.controllers.find((c) => c.id === state.localCtrlId);
    if (localCtrl) return localCtrl.team;
    return this.tacticsEditSide;
  }

  private renderLiveTacticsEditorHTML(state: MatchState, side: 'home' | 'away', compact: boolean): string {
    const tac = state.tactics[side];
    const forms = getFormationsByMode(state.config.mode);
    const homeTeam = getTeamById(state.config.homeTeamId);
    const awayTeam = getTeamById(state.config.awayTeamId);
    const isSpectate = !state.controllers.some((c) => c.id === state.localCtrlId);

    return `
      <div class="live-tactics-body ${compact ? 'compact' : ''}">
        ${
          isSpectate
            ? `
          <div class="lt-side-switch">
            <button type="button" class="m3-chip-btn ${side === 'home' ? 'selected' : ''}" data-lt-side="home">主队 · ${esc(homeTeam.shortName)}</button>
            <button type="button" class="m3-chip-btn ${side === 'away' ? 'selected' : ''}" data-lt-side="away">客队 · ${esc(awayTeam.shortName)}</button>
          </div>
        `
            : ''
        }
        <div class="lt-row">
          <span class="lt-label">实时阵型</span>
          <div class="lt-chips">
            ${forms
              .map(
                (f) =>
                  `<button type="button" class="lt-chip ${tac.formationId === f.id ? 'active' : ''}" data-lt-form="${f.id}">${f.name.split(' ')[0]}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="lt-row">
          <span class="lt-label">球队打法</span>
          <div class="lt-chips">
            ${(Object.keys(TEAM_TACTIC_META) as TeamTactic[])
              .map(
                (k) =>
                  `<button type="button" class="lt-chip ${tac.style === k ? 'active' : ''}" data-lt-style="${k}" title="${TEAM_TACTIC_META[k].desc}">${TEAM_TACTIC_META[k].label}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="lt-row">
          <span class="lt-label">攻防心态</span>
          <div class="lt-chips">
            ${(Object.keys(TEAM_MENTALITY_META) as TeamMentality[])
              .map(
                (k) =>
                  `<button type="button" class="lt-chip ${tac.mentality === k ? 'active' : ''}" data-lt-ment="${k}" title="${TEAM_MENTALITY_META[k].desc}">${TEAM_MENTALITY_META[k].shortLabel}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="lt-row">
          <span class="lt-label">队友跑位</span>
          <div class="lt-chips">
            ${(Object.keys(OFF_BALL_RUN_META) as OffBallRunPlan[])
              .map(
                (k) =>
                  `<button type="button" class="lt-chip ${tac.offBallRun === k ? 'active' : ''}" data-lt-run="${k}" title="${OFF_BALL_RUN_META[k].desc}">${OFF_BALL_RUN_META[k].label}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="lt-row">
          <span class="lt-label">防守逼抢</span>
          <div class="lt-chips">
            ${(Object.keys(PRESS_MODE_META) as PressMode[])
              .map(
                (k) =>
                  `<button type="button" class="lt-chip ${tac.pressMode === k ? 'active' : ''}" data-lt-press="${k}" title="${PRESS_MODE_META[k].desc}">${PRESS_MODE_META[k].label}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="lt-row">
          <span class="lt-label">即时呼叫</span>
          <div class="lt-chips">
            ${(Object.keys(QUICK_RUN_COMMAND_META) as QuickRunCommand[])
              .map(
                (k) =>
                  `<button type="button" class="lt-chip cmd ${tac.activeCommand === k ? 'active' : ''}" data-lt-cmd="${k}" title="${QUICK_RUN_COMMAND_META[k].desc}">[${QUICK_RUN_COMMAND_META[k].key}] ${QUICK_RUN_COMMAND_META[k].label}</button>`
              )
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  private bindLiveTacticsEvents(container: HTMLElement, state: MatchState, side: 'home' | 'away', onChanged: () => void) {
    container.querySelectorAll<HTMLButtonElement>('[data-lt-side]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        this.tacticsEditSide = btn.dataset.ltSide as 'home' | 'away';
        onChanged();
      };
    });
    container.querySelectorAll<HTMLButtonElement>('[data-lt-form]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        setTeamFormationInMatch(state, side, btn.dataset.ltForm!);
        this.lanSession?.maybeBroadcastSnapshot(state, performance.now(), true);
        onChanged();
      };
    });
    container.querySelectorAll<HTMLButtonElement>('[data-lt-style]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        setTeamTacticsInMatch(state, side, { style: btn.dataset.ltStyle as TeamTactic });
        this.lanSession?.maybeBroadcastSnapshot(state, performance.now(), true);
        onChanged();
      };
    });
    container.querySelectorAll<HTMLButtonElement>('[data-lt-ment]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        setTeamTacticsInMatch(state, side, { mentality: btn.dataset.ltMent as TeamMentality });
        this.lanSession?.maybeBroadcastSnapshot(state, performance.now(), true);
        onChanged();
      };
    });
    container.querySelectorAll<HTMLButtonElement>('[data-lt-run]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        setTeamTacticsInMatch(state, side, { offBallRun: btn.dataset.ltRun as OffBallRunPlan });
        this.lanSession?.maybeBroadcastSnapshot(state, performance.now(), true);
        onChanged();
      };
    });
    container.querySelectorAll<HTMLButtonElement>('[data-lt-press]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        setTeamTacticsInMatch(state, side, { pressMode: btn.dataset.ltPress as PressMode });
        this.lanSession?.maybeBroadcastSnapshot(state, performance.now(), true);
        onChanged();
      };
    });
    container.querySelectorAll<HTMLButtonElement>('[data-lt-cmd]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        triggerQuickRunCommand(state, side, btn.dataset.ltCmd as QuickRunCommand);
        this.lanSession?.maybeBroadcastSnapshot(state, performance.now(), true);
        onChanged();
      };
    });
  }

  private updateTacticsUI() {
    const state = this.matchState;
    if (!state) return;
    const isGuest = this.lanSession?.role === 'guest';
    const isPickup = Boolean(state.config.pickup?.enabled);
    const side = this.getEditableTacticsTeam(state);
    const tac = state.tactics[side];
    const formShort = getFormationById(tac.formationId, state.config.mode).name.split(' ')[0];
    const uiKey = `${isGuest}:${isPickup}:${this.showTacticsDrawer}:${side}:${tac.formationId}:${tac.style}:${tac.mentality}:${tac.offBallRun}:${tac.pressMode}:${tac.activeCommand ?? ''}`;
    if (uiKey === this.lastTacticsUiKey) return;
    this.lastTacticsUiKey = uiKey;

    const btn = this.root.querySelector<HTMLButtonElement>('#btn-tactics');
    if (btn) {
      btn.classList.toggle('active-toggle', this.showTacticsDrawer && !isPickup);
      btn.style.display = isGuest || isPickup ? 'none' : '';
    }

    const strip = this.root.querySelector<HTMLElement>('#hud-tactics-strip');
    if (strip) {
      if (isGuest) {
        strip.style.display = 'none';
      } else if (isPickup) {
        strip.style.display = 'flex';
        strip.innerHTML = `
          <span class="ts-pill ts-summary" style="cursor:default"><strong>野球单控</strong><span>黑箱球友 · 左键要球</span></span>
          <button type="button" class="ts-pill ${tac.activeCommand === 'make_run' ? 'active' : ''}" data-quick-cmd="make_run" title="快捷键 1：招呼球友前插">1 前插</button>
          <button type="button" class="ts-pill ${tac.activeCommand === 'come_short' ? 'active' : ''}" data-quick-cmd="come_short" title="快捷键 2：招呼球友接应">2 接应</button>
          <button type="button" class="ts-pill ${tac.activeCommand === 'wing_overlap' ? 'active' : ''}" data-quick-cmd="wing_overlap" title="快捷键 3：招呼两翼拉开">3 拉边</button>
        `;
        strip.querySelectorAll<HTMLButtonElement>('[data-quick-cmd]').forEach((b) => {
          b.onclick = (e) => {
            e.stopPropagation();
            triggerQuickRunCommand(state, side, b.dataset.quickCmd as QuickRunCommand);
            this.lastTacticsUiKey = '';
            this.updateTacticsUI();
          };
        });
      } else {
        strip.style.display = 'flex';
        strip.innerHTML = `
          <button type="button" class="ts-pill ts-summary" id="btn-ts-open" title="点击展开阵型与战术面板（快捷键 T）">
            <strong>${formShort}</strong>
            <span>${TEAM_MENTALITY_META[tac.mentality].shortLabel} · ${OFF_BALL_RUN_META[tac.offBallRun].shortLabel}</span>
          </button>
          <button type="button" class="ts-pill ${tac.activeCommand === 'make_run' ? 'active' : ''}" data-quick-cmd="make_run" title="快捷键 1：呼叫队友前插身后">1 前插</button>
          <button type="button" class="ts-pill ${tac.activeCommand === 'come_short' ? 'active' : ''}" data-quick-cmd="come_short" title="快捷键 2：呼叫队友回撤接应">2 接应</button>
          <button type="button" class="ts-pill ${tac.activeCommand === 'wing_overlap' ? 'active' : ''}" data-quick-cmd="wing_overlap" title="快捷键 3：呼叫两翼拉边套边">3 套边</button>
        `;
        strip.querySelector<HTMLButtonElement>('#btn-ts-open')!.onclick = (e) => {
          e.stopPropagation();
          this.showTacticsDrawer = !this.showTacticsDrawer;
          this.lastTacticsUiKey = '';
          this.updateTacticsUI();
        };
        strip.querySelectorAll<HTMLButtonElement>('[data-quick-cmd]').forEach((b) => {
          b.onclick = (e) => {
            e.stopPropagation();
            triggerQuickRunCommand(state, side, b.dataset.quickCmd as QuickRunCommand);
            this.lastTacticsUiKey = '';
            this.updateTacticsUI();
          };
        });
      }
    }

    const drawer = this.root.querySelector<HTMLElement>('#hud-tactics-drawer');
    if (drawer) {
      if (!this.showTacticsDrawer || isGuest || isPickup) {
        drawer.style.display = 'none';
        drawer.innerHTML = '';
      } else {
        const teamName = getTeamById(
          side === 'home' ? state.config.homeTeamId : state.config.awayTeamId
        ).shortName;
        drawer.style.display = 'block';
        drawer.innerHTML = `
          <div class="lt-head">
            <span>${ICONS.sliders} 实时阵型与战术 · ${esc(teamName)}</span>
            <button type="button" class="lt-close" id="btn-lt-close" title="收起（T）">${ICONS.close}</button>
          </div>
          ${this.renderLiveTacticsEditorHTML(state, side, true)}
        `;
        drawer.querySelector<HTMLButtonElement>('#btn-lt-close')!.onclick = (e) => {
          e.stopPropagation();
          this.showTacticsDrawer = false;
          this.lastTacticsUiKey = '';
          this.updateTacticsUI();
        };
        this.bindLiveTacticsEvents(drawer, state, side, () => {
          this.lastTacticsUiKey = '';
          this.updateTacticsUI();
          this.updateHUD();
        });
      }
    }
  }

  private stopLoop() {
    this.input.bindCanvas(null);
    this.input.mouseEnabled = true;
    this.touchOverlay.unmount();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private loop = (now: number) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (this.matchState && this.ctx && this.canvas) {
      const prevPhase = this.matchState.phase;
      const prevPaused = this.matchState.paused;
      const prevCard = this.matchState.cardFlash;
      const prevScore = this.matchState.homeScore + this.matchState.awayScore;

      const cw = this.viewportW || window.innerWidth;
      const ch = this.viewportH || window.innerHeight;
      this.touchOverlay.syncState(this.matchState, dt);
      const snap = this.input.poll();

      if (snap.toggleForceSprintPressed) {
        this.setForceSprint(!this.app.forceSprint);
      }
      if (snap.cycleTakerPressed && this.lanSession?.role !== 'guest') {
        cycleSetPieceTaker(this.matchState, 1);
      }
      if (
        snap.toggleTacticsPressed &&
        this.lanSession?.role !== 'guest' &&
        !this.matchState.config.pickup?.enabled &&
        !this.matchState.paused
      ) {
        this.showTacticsDrawer = !this.showTacticsDrawer;
        this.lastTacticsUiKey = '';
        this.updateTacticsUI();
      }
      if (snap.quickRunCmd && this.lanSession?.role !== 'guest' && !this.matchState.paused && this.matchState.phase === 'playing') {
        const editSide = this.getEditableTacticsTeam(this.matchState);
        triggerQuickRunCommand(this.matchState, editSide, snap.quickRunCmd);
        this.lastTacticsUiKey = '';
        this.updateTacticsUI();
      }
      if (this.app.forceSprint) {
        snap.sprint = true;
        snap.forceSprint = true;
      }

      const cam = computeCameraView(cw, ch, this.matchState);
      const screenToWorld = (sx: number, sy: number) => ({
        x: cam.camX + (sx - cw / 2) / cam.ppm,
        y: cam.camY + (sy - ch / 2) / cam.ppm,
      });
      snap.mouseWorldX = cam.camX + (snap.mouseScreenX - cw / 2) / cam.ppm;
      snap.mouseWorldY = cam.camY + (snap.mouseScreenY - ch / 2) / cam.ppm;

      this.touchOverlay.mergeInto(snap, screenToWorld);

      if (this.lanSession?.role === 'guest') {
        this.lanSession.sendGuestInput(snap, now);
        this.lanSession.stepGuestClient(this.matchState, dt);
      } else if (this.lanSession?.role === 'host') {
        const allInputs = this.lanSession.consumeHostInputMap(snap);
        stepMatch(this.matchState, allInputs, dt);
        const critical =
          prevPhase !== this.matchState.phase ||
          prevPaused !== this.matchState.paused ||
          prevCard !== this.matchState.cardFlash ||
          prevScore !== this.matchState.homeScore + this.matchState.awayScore;
        this.lanSession.maybeBroadcastSnapshot(this.matchState, now, critical);
      } else {
        stepMatch(this.matchState, snap, dt);
      }

      renderMatch(this.ctx, cw, ch, this.matchState, {
        showAllNames: this.app.showAllNames,
        mouseWorldX: snap.mouseWorldX,
        mouseWorldY: snap.mouseWorldY,
        mouseActive: snap.mouseActive,
        highBallMod: snap.highBallMod,
        isTouchMode: this.app.touchMode,
        perfMode: this.app.perfMode,
        aimMoveX: snap.moveX,
        aimMoveY: snap.moveY,
        tapFeedback: this.touchOverlay.tapFeedback,
      });

      this.hudTickCounter++;
      if (this.hudTickCounter % 8 === 0) {
        this.updateHUD();
        this.updateTacticsUI();
      }
      if (
        prevPhase !== this.matchState.phase ||
        prevPaused !== this.matchState.paused ||
        prevCard !== this.matchState.cardFlash
      ) {
        this.updateHUD();
        this.updateOverlay();
      }
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private updateHUD() {
    const state = this.matchState;
    if (!state) return;

    const scoreKey = `${state.homeScore} - ${state.awayScore}`;
    if (this.hudScoreEl && scoreKey !== this.lastHudScoreKey) {
      this.lastHudScoreKey = scoreKey;
      this.hudScoreEl.textContent = scoreKey;
    }

    const min = String(getMatchMinute(state)).padStart(2, '0');
    const halfText = state.half === 1 ? '上半场' : '下半场';
    const clockKey = `${min}|${state.half}|${state.config.mode}`;
    if (this.hudClockEl && clockKey !== this.lastHudClockKey) {
      this.lastHudClockKey = clockKey;
      this.hudClockEl.innerHTML = `${min}'<span>${halfText} · ${state.config.mode}</span>`;
    }

    if (this.hudNetPillEl && this.lanSession) {
      const netKey =
        this.lanSession.role === 'host'
          ? `h:${this.lanSession.peerCount}`
          : `g:${Math.round((this.lanSession.hostRttMs || 0) / 5)}`;
      if (netKey !== this.lastHudNetKey) {
        this.lastHudNetKey = netKey;
        this.hudNetPillEl.innerHTML =
          this.lanSession.role === 'host'
            ? `${ICONS.signal} 房主 · ${this.lanSession.peerCount}人`
            : `${ICONS.signal} 客机 · ${this.lanSession.hostRttMs || '--'}ms`;
      }
    }

    const activePlayer =
      state.players.find((p) => p.id === state.controlledPlayerId) ??
      state.players.find((p) => p.id === state.ball.ownerId) ??
      state.players[0];

    if (this.hudCardEl && activePlayer) {
      const staminaInt = Math.round(activePlayer.stamina);
      const cardKey = `${activePlayer.id}|${activePlayer.yellowCards}|${activePlayer.slotLabel}|${activePlayer.team}`;
      const staminaColor =
        staminaInt > 50 ? '#4ade80' : staminaInt > 25 ? '#fbbf24' : '#f87171';

      if (cardKey !== this.lastHudCardKey) {
        this.lastHudCardKey = cardKey;
        this.lastHudStaminaInt = staminaInt;
        const prof = activePlayer.profile;
        const tier = getRatingTier(prof.ovr);
        const meta = TIER_META[tier];
        const d = prof.detailed;
        const foot = PREFERRED_FOOT_LABELS[prof.preferredFoot ?? 'right'];
        const homeT = getTeamById(state.config.homeTeamId);
        const awayT = getTeamById(state.config.awayTeamId);
        const matchKits = resolveMatchKits(homeT.kit, awayT.kit);
        const team = activePlayer.team === 'home' ? homeT : awayT;
        const activeKit = activePlayer.team === 'home' ? matchKits.homeKit : matchKits.awayKit;
        const jerseyKit =
          prof.role === 'GK'
            ? { ...activeKit, primary: activeKit.gkColor, secondary: '#ffffff', numberColor: '#0f172a' }
            : activeKit;

        const miniPairs: Array<[string, number]> =
          prof.role === 'GK'
            ? [
                ['扑', d.gkReflexes],
                ['站', d.gkPositioning],
                ['手', d.gkHandling],
                ['空', d.gkAerial],
                ['击', d.gkRushing],
                ['开', d.gkKickAccuracy],
              ]
            : [
                ['速', d.speed],
                ['盘', d.dribbling],
                ['传', d.passAccuracy],
                ['射', d.shotAccuracy],
                ['防', d.defending],
                ['空', d.heading],
              ];
        const miniStatsHtml = miniPairs
          .map(([lbl, val]) => `<span class="pc-stat-chip"><em>${lbl}</em><strong>${val}</strong></span>`)
          .join('');
        this.hudCardEl.innerHTML = `
          <div class="pc-top">
            <div class="pc-identity">
              ${renderJerseyCrestSVG(jerseyKit, String(prof.number), 32)}
              <div style="min-width:0">
                <div class="pc-name">
                  <span>${esc(prof.name)}</span>
                  <span class="pc-pos-tag">${activePlayer.slotLabel}</span>
                  ${activePlayer.yellowCards > 0 ? ICONS.cardYellow : ''}
                </div>
                <div class="pc-sub">${esc(team.shortName)} · ${prof.heightCm}cm · ${foot}</div>
              </div>
            </div>
            <div class="pc-ovr" style="background:${meta.bg};color:${meta.color}">${prof.ovr}</div>
          </div>
          <div class="pc-stamina-row">
            <div class="pc-stamina-track">
              <div class="pc-stamina-fill" style="width:${staminaInt}%;background:${staminaColor}"></div>
            </div>
            <span class="pc-stamina-num">${staminaInt}</span>
          </div>
          <div class="pc-mini-stats">${miniStatsHtml}</div>
        `;
        this.hudStaminaFillEl = this.hudCardEl.querySelector('.pc-stamina-fill');
        this.hudStaminaNumEl = this.hudCardEl.querySelector('.pc-stamina-num');
      } else if (staminaInt !== this.lastHudStaminaInt) {
        this.lastHudStaminaInt = staminaInt;
        if (this.hudStaminaFillEl) {
          this.hudStaminaFillEl.style.width = `${staminaInt}%`;
          this.hudStaminaFillEl.style.background = staminaColor;
        }
        if (this.hudStaminaNumEl) {
          this.hudStaminaNumEl.textContent = String(staminaInt);
        }
      }
    }

    if (this.hudCommEl) {
      const latest = state.commentary.slice(0, 2);
      const commKey = `${state.commentary.length}|${latest[0]?.text ?? ''}|${latest[1]?.text ?? ''}`;
      if (commKey !== this.lastHudCommKey) {
        this.lastHudCommKey = commKey;
        this.hudCommEl.innerHTML = latest
          .map((c) => `<div class="comm-line ${c.type}"><strong>${c.minute}'</strong> ${esc(c.text)}</div>`)
          .join('');
      }
    }

    // Set-piece taker selector bar (Direct Free Kick / Indirect Free Kick / Corner)
    const spBar = this.hudSpBarEl;
    if (spBar) {
      const canChoose =
        state.phase === 'playing' &&
        !state.paused &&
        this.lanSession?.role !== 'guest' &&
        state.setPieceLock !== null;
      const candidates = canChoose ? getSelectableSetPieceTakers(state) : [];
      const spKey =
        candidates.length >= 2 && state.setPieceLock
          ? `${state.setPieceLock.type}:${state.setPieceLock.takerId}:${candidates.length}`
          : '';

      if (spKey !== this.lastSetPieceUiKey) {
        this.lastSetPieceUiKey = spKey;
        if (!spKey || !state.setPieceLock) {
          spBar.style.display = 'none';
          spBar.innerHTML = '';
        } else {
          const spType =
            state.setPieceLock.type === 'free_kick'
              ? '直接任意球'
              : state.setPieceLock.type === 'corner'
              ? '角球'
              : state.setPieceLock.type === 'throw_in'
              ? '界外球(手抛)'
              : '间接任意球';
          const isThrowIn = state.setPieceLock.type === 'throw_in';
          const activeId = state.setPieceLock.takerId;
          // Show top 5 specialists + ensure active taker is always visible
          const shown = candidates.slice(0, 5);
          if (!shown.some((p) => p.id === activeId)) {
            const act = candidates.find((p) => p.id === activeId);
            if (act) shown[shown.length - 1] = act;
          }
          spBar.style.display = 'flex';
          spBar.innerHTML = `
            <span class="sp-title">${spType} · 选主罚</span>
            <div class="sp-chips">
              ${shown
                .map((p) => {
                  const d = p.profile.detailed;
                  const throwSkill = d.passAccuracy * 0.45 + d.composure * 0.3 + d.strength * 0.25;
                  const riskTag = isThrowIn && (p.profile.ovr < 5 || throwSkill < 10)
                    ? '<em class="sp-risk">易违例</em>'
                    : '';
                  const statText = isThrowIn
                    ? `力${d.strength}/传${d.passAccuracy}`
                    : `射${d.shotAccuracy}/弧${d.curve}`;
                  return `
                <button type="button" class="sp-chip ${p.id === activeId ? 'active' : ''}" data-sp-taker="${p.id}">
                  <strong>#${p.profile.number}</strong> ${esc(p.profile.name)}
                  <span>${statText}</span>${riskTag}
                </button>
              `;
                })
                .join('')}
              <button type="button" class="sp-chip sp-cycle" id="btn-sp-cycle" title="轮换全队其他队员（Tab）">换人</button>
            </div>
          `;
          spBar.querySelectorAll<HTMLButtonElement>('[data-sp-taker]').forEach((btn) => {
            btn.onclick = (e) => {
              e.stopPropagation();
              if (this.matchState) {
                selectSetPieceTaker(this.matchState, btn.dataset.spTaker!);
                this.updateHUD();
              }
            };
          });
          const cycBtn = spBar.querySelector<HTMLButtonElement>('#btn-sp-cycle');
          if (cycBtn) {
            cycBtn.onclick = (e) => {
              e.stopPropagation();
              if (this.matchState) {
                cycleSetPieceTaker(this.matchState, 1);
                this.updateHUD();
              }
            };
          }
        }
      }
    }
  }

  private renderStatsCompareHTML(state: MatchState): string {
    const h = state.stats.home;
    const a = state.stats.away;
    const totalPoss = h.possessionTime + a.possessionTime || 1;
    const hPoss = Math.round((h.possessionTime / totalPoss) * 100);
    const aPoss = 100 - hPoss;
    const hPassPct = h.passesAttempted ? Math.round((h.passesCompleted / h.passesAttempted) * 100) : 0;
    const aPassPct = a.passesAttempted ? Math.round((a.passesCompleted / a.passesAttempted) * 100) : 0;

    const rows: Array<{ label: string; hv: string; av: string; hNum: number; aNum: number }> = [
      { label: '控球率', hv: `${hPoss}%`, av: `${aPoss}%`, hNum: hPoss, aNum: aPoss },
      { label: '射门（射正）', hv: `${h.shots}（${h.shotsOnTarget}）`, av: `${a.shots}（${a.shotsOnTarget}）`, hNum: h.shots, aNum: a.shots },
      { label: '传球成功率', hv: `${hPassPct}%`, av: `${aPassPct}%`, hNum: hPassPct, aNum: aPassPct },
      { label: '抢断', hv: String(h.tacklesWon), av: String(a.tacklesWon), hNum: h.tacklesWon, aNum: a.tacklesWon },
      { label: '越位', hv: String(h.offsides), av: String(a.offsides), hNum: h.offsides, aNum: a.offsides },
      {
        label: '犯规 / 黄 / 红',
        hv: `${h.fouls} / ${ICONS.cardYellow}${h.yellowCards} / ${ICONS.cardRed}${h.redCards}`,
        av: `${a.fouls} / ${ICONS.cardYellow}${a.yellowCards} / ${ICONS.cardRed}${a.redCards}`,
        hNum: h.fouls,
        aNum: a.fouls,
      },
      { label: '点球', hv: String(h.penaltiesAwarded), av: String(a.penaltiesAwarded), hNum: h.penaltiesAwarded, aNum: a.penaltiesAwarded },
      { label: '高球失误', hv: String(h.aerialWhiffs), av: String(a.aerialWhiffs), hNum: h.aerialWhiffs, aNum: a.aerialWhiffs },
      { label: '失误次数', hv: String(h.blunders), av: String(a.blunders), hNum: h.blunders, aNum: a.blunders },
    ];

    return `
      <div class="stat-compare">
        ${rows
          .map(({ label, hv, av, hNum, aNum }) => {
            const sum = hNum + aNum;
            const hPct = sum > 0 ? Math.round((hNum / sum) * 100) : 50;
            const aPct = 100 - hPct;
            return `
          <div class="stat-row-visual">
            <div class="stat-row-nums">
              <strong>${hv}</strong>
              <span class="stat-label">${label}</span>
              <strong>${av}</strong>
            </div>
            <div class="stat-dual-bar">
              <div class="stat-dual-home" style="width:${hPct}%"></div>
              <div class="stat-dual-away" style="width:${aPct}%"></div>
            </div>
          </div>
        `;
          })
          .join('')}
      </div>
    `;
  }

  private renderTimelineHTML(state: MatchState): string {
    const events = state.events ?? [];
    if (events.length === 0) {
      return `<div class="note-box" style="text-align:center;padding:22px">本场比赛暂无关键事件记录</div>`;
    }
    const badgeOf = (type: string) => {
      if (type === 'goal') return `<span class="ev-tag ev-goal">进球</span>`;
      if (type === 'red') return `${ICONS.cardRed}<span class="ev-tag ev-red">红牌</span>`;
      if (type === 'yellow') return `${ICONS.cardYellow}<span class="ev-tag ev-yellow">黄牌</span>`;
      if (type === 'penalty') return `<span class="ev-tag ev-pen">点球</span>`;
      if (type === 'save') return `<span class="ev-tag ev-save">扑救</span>`;
      return `<span class="ev-tag ev-post">门柱</span>`;
    };
    return `
      <div class="timeline-list">
        ${events
          .map((ev) => {
            const content = `
              <div class="ev-bubble ${ev.team}">
                <div class="ev-top">${badgeOf(ev.type)} <strong>#${ev.playerNumber} ${esc(ev.playerName)}</strong></div>
                ${ev.detail ? `<div class="ev-detail">${esc(ev.detail)}</div>` : ''}
              </div>
            `;
            return `
              <div class="timeline-row">
                <div class="tl-side tl-home">${ev.team === 'home' ? content : ''}</div>
                <div class="tl-min">${ev.minute}'</div>
                <div class="tl-side tl-away">${ev.team === 'away' ? content : ''}</div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  private renderRatingsHTML(state: MatchState, side: 'home' | 'away', mvpId: string): string {
    const players = state.players
      .filter((p) => p.team === side)
      .map((p) => ({ p, rating: computePlayerRating(p, state) }))
      .sort((a, b) => b.rating - a.rating);

    const ratingCls = (r: number) =>
      r >= 8.0 ? 'rt-gold' : r >= 7.0 ? 'rt-good' : r >= 6.0 ? 'rt-mid' : 'rt-low';

    return `
      <div class="ratings-table-wrap">
        <table class="squad-table ratings-table">
          <thead>
            <tr>
              <th>号</th>
              <th>位</th>
              <th>球员</th>
              <th>进/助</th>
              <th>传球</th>
              <th>断/扑</th>
              <th>失误</th>
              <th>评分</th>
            </tr>
          </thead>
          <tbody>
            ${players
              .map(({ p, rating }) => {
                const isMvp = p.id === mvpId;
                return `
                <tr class="${isMvp ? 'mvp-row' : ''}">
                  <td><strong>${p.profile.number}</strong></td>
                  <td><span class="rc-pos">${p.slotLabel}</span></td>
                  <td>
                    <span style="font-weight:700">${esc(p.profile.name)}</span>
                    ${isMvp ? '<span class="custom-tag" style="margin-left:5px">最佳</span>' : ''}
                    ${p.yellowCards > 0 ? ICONS.cardYellow : ''}
                    ${p.sentOff ? ICONS.cardRed : ''}
                  </td>
                  <td>${p.goals} / ${p.assists}</td>
                  <td>${p.passesCompleted}</td>
                  <td>${p.role === 'GK' ? `扑 ${p.saves}` : p.tacklesWon}</td>
                  <td>${p.blunders}</td>
                  <td><span class="rating-pill ${ratingCls(rating)}">${rating.toFixed(1)}</span></td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  private updateOverlay() {
    const state = this.matchState;
    const overlay = this.root.querySelector('#hud-overlay');
    if (!state || !overlay) return;

    const homeTeam = getTeamById(state.config.homeTeamId);
    const awayTeam = getTeamById(state.config.awayTeamId);

    if (state.cardFlash && state.phase !== 'halftime' && state.phase !== 'fulltime' && !state.paused) {
      const cf = state.cardFlash;
      const tName = cf.team === 'home' ? homeTeam.shortName : awayTeam.shortName;
      const isRed = cf.card === 'red' || cf.card === 'second_yellow';
      const title =
        cf.card === 'red'
          ? `${ICONS.cardRed} 红牌罚下`
          : cf.card === 'second_yellow'
          ? `${ICONS.cardYellow}${ICONS.cardRed} 两黄变一红`
          : cf.card === 'yellow'
          ? `${ICONS.cardYellow} 黄牌警告`
          : cf.isPenalty
          ? '判罚点球'
          : '犯规';
      overlay.innerHTML = `
        <div class="event-banner ${isRed ? 'red' : 'yellow'}">
          <h2>${title}</h2>
          <p>${esc(tName)} #${cf.playerNumber} ${esc(cf.playerName)} · ${cf.foulLabel}${cf.isPenalty ? ' · 点球' : ''}</p>
        </div>
      `;
      return;
    }

    if (state.phase === 'out_of_play' && state.restartType === 'offside' && state.offsideFlash) {
      const fl = state.offsideFlash;
      const tName = fl.team === 'home' ? homeTeam.shortName : awayTeam.shortName;
      overlay.innerHTML = `
        <div class="event-banner red">
          <h2>越位</h2>
          <p>${esc(tName)} ${esc(fl.playerName)} 越位在先，对方间接任意球</p>
        </div>
      `;
      return;
    }

    if (state.phase === 'goal_celebration' && state.lastGoalInfo) {
      const g = state.lastGoalInfo;
      const tName = g.team === 'home' ? homeTeam.name : awayTeam.name;
      overlay.innerHTML = `
        <div class="event-banner goal">
          <h2>进球</h2>
          <p>${esc(tName)} · #${g.scorerNumber} ${esc(g.scorerName)}${g.isHeader ? '（头球）' : ''} · ${g.minute}'</p>
        </div>
      `;
      return;
    }

    if (state.phase === 'halftime') {
      const isGuest = this.lanSession?.role === 'guest';
      overlay.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card">
            <div class="modal-title">半场休息</div>
            <div class="modal-score-row">
              <span>${esc(homeTeam.shortName)}</span>
              <span>${state.homeScore} : ${state.awayScore}</span>
              <span>${esc(awayTeam.shortName)}</span>
            </div>
            ${this.renderStatsCompareHTML(state)}
            <div class="modal-actions">
              ${
                isGuest
                  ? `<span class="net-pill">等待房主开始下半场</span>
                     <button type="button" class="m3-btn m3-btn-outlined" id="btn-back-lobby">退出联机</button>`
                  : `<button type="button" class="m3-btn m3-btn-outlined" id="btn-back-lobby">返回大厅</button>
                     <button type="button" class="m3-btn m3-btn-filled" id="btn-second-half">${ICONS.play} 开始下半场</button>`
              }
            </div>
          </div>
        </div>
      `;
      const secBtn = overlay.querySelector<HTMLButtonElement>('#btn-second-half');
      if (secBtn) {
        secBtn.onclick = () => {
          startSecondHalf(state);
          this.lanSession?.maybeBroadcastSnapshot(state, performance.now(), true);
          this.updateOverlay();
        };
      }
      overlay.querySelector<HTMLButtonElement>('#btn-back-lobby')!.onclick = () => {
        if (this.activeCompCtx) {
          this.openCompetition(this.activeCompCtx.compId);
          return;
        }
        if (this.lanSession?.role === 'host') this.lanSession.broadcastReturnLobby();
        else if (this.lanSession?.role === 'guest') this.destroyLanSession();
        this.renderLobby();
      };
      return;
    }

    if (state.phase === 'fulltime') {
      let compPenBanner = '';
      if (this.activeCompCtx) {
        if (!this.activeCompCtx.recordedFixture) {
          const comp = loadCompetitions().find((c) => c.id === this.activeCompCtx!.compId);
          if (comp) {
            this.activeCompCtx.recordedFixture = recordPlayedMatchResult(
              comp,
              this.activeCompCtx.fixtureId,
              state
            );
          }
        }
        const rf = this.activeCompCtx.recordedFixture;
        if (rf && rf.penHome !== undefined && rf.penAway !== undefined) {
          const penWinner = rf.winnerId === homeTeam.id ? homeTeam.shortName : awayTeam.shortName;
          compPenBanner = ` · 点球 ${rf.penHome}:${rf.penAway}（${penWinner} 晋级）`;
        }
      }

      const isGuest = this.lanSession?.role === 'guest';
      const isCompMatch = Boolean(this.activeCompCtx);
      const isPickupMatch = Boolean(state.config.pickup?.enabled);
      const mvp = getMatchMVP(state);
      const mvpRating = computePlayerRating(mvp, state);
      const resolvedFullKits = resolveMatchKits(homeTeam.kit, awayTeam.kit);
      const mvpTeamObj = mvp.team === 'home' ? homeTeam : awayTeam;
      const mvpBaseKit = mvp.team === 'home' ? resolvedFullKits.homeKit : resolvedFullKits.awayKit;
      const mvpKit =
        mvp.role === 'GK'
          ? { ...mvpBaseKit, primary: mvpBaseKit.gkColor, secondary: '#ffffff', numberColor: '#0f172a' }
          : mvpBaseKit;
      const resultText =
        state.homeScore > state.awayScore
          ? `${homeTeam.shortName} 胜`
          : state.awayScore > state.homeScore
          ? `${awayTeam.shortName} 胜`
          : '平局';

      let tabBody = '';
      if (this.app.summaryTab === 'overview') {
        tabBody = `
          <div class="mvp-box">
            <div style="display:flex;align-items:center;gap:12px">
              ${renderJerseyCrestSVG(mvpKit, String(mvp.profile.number), 42)}
              <div>
                <div style="font-size:11.5px;font-weight:700;opacity:0.82">本场最佳 · ${esc(mvpTeamObj.shortName)} · ${mvp.slotLabel}</div>
                <div style="font-size:16.5px;font-weight:800;margin-top:2px">
                  #${mvp.profile.number} ${esc(mvp.profile.name)}
                </div>
                <div style="font-size:12px;opacity:0.88;margin-top:2px">
                  进球 ${mvp.goals} · 助攻 ${mvp.assists} · 传球 ${mvp.passesCompleted} · ${mvp.role === 'GK' ? `扑救 ${mvp.saves}` : `抢断 ${mvp.tacklesWon}`}
                </div>
              </div>
            </div>
            <div class="mvp-rating-badge">${mvpRating.toFixed(1)}<span>分</span></div>
          </div>
          ${this.renderStatsCompareHTML(state)}
        `;
      } else if (this.app.summaryTab === 'timeline') {
        tabBody = this.renderTimelineHTML(state);
      } else if (this.app.summaryTab === 'reveal' && isPickupMatch && this.pickupRevealMap) {
        const renderTeamReveal = (teamSide: 'home' | 'away', title: string) => {
          const rows = state.players
            .filter((p) => p.team === teamSide)
            .map((p) => {
              const info = this.pickupRevealMap![p.id];
              const meta = TIER_META[getRatingTier(p.profile.ovr)];
              return `
                <tr class="${info?.isMe ? 'comp-my-row' : ''}">
                  <td><strong>#${p.profile.number}</strong></td>
                  <td>
                    <strong>${esc(info?.realName ?? p.profile.name)}</strong>
                    ${info?.isMe ? '<span class="custom-tag">我</span>' : ''}
                    <div class="muted-note" style="font-size:11px">${esc(info?.sourceTeamName ?? '未知')} · ${p.slotLabel}</div>
                  </td>
                  <td><span class="m3-chip" style="background:${meta.bg};color:${meta.color};font-weight:700">${p.profile.ovr} · ${meta.shortLabel}</span></td>
                  <td style="font-size:12px">进${p.goals} 助${p.assists} ${p.role === 'GK' ? `扑${p.saves}` : `断${p.tacklesWon}`} 误${p.blunders}</td>
                </tr>
              `;
            })
            .join('');
          return `
            <div style="margin-bottom:12px">
              <div style="font-size:13px;font-weight:700;margin-bottom:6px">${title}</div>
              <table class="squad-table">
                <thead><tr><th>号</th><th>真实身份 & 原校队</th><th>真实实力</th><th>本场数据</th></tr></thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
          `;
        };
        tabBody = `
          <div class="note-box" style="margin-bottom:10px;font-size:12.5px">
            终场哨响，黑箱揭秘！看看刚才与你并肩作战的神秘球友和对手究竟是何方神圣：
          </div>
          ${renderTeamReveal('home', '我方 · 绿背心野球队')}
          ${renderTeamReveal('away', '对手 · 橙背心野球队')}
        `;
      } else {
        tabBody = `
          <div style="display:flex;justify-content:center">
            <div class="m3-segmented">
              <button type="button" class="m3-seg-btn ${this.app.summaryRatingSide === 'home' ? 'active' : ''}" data-rating-side="home" style="padding:5px 14px;font-size:12.5px">
                主队 · ${esc(homeTeam.shortName)}
              </button>
              <button type="button" class="m3-seg-btn ${this.app.summaryRatingSide === 'away' ? 'active' : ''}" data-rating-side="away" style="padding:5px 14px;font-size:12.5px">
                客队 · ${esc(awayTeam.shortName)}
              </button>
            </div>
          </div>
          ${this.renderRatingsHTML(state, this.app.summaryRatingSide, mvp.id)}
        `;
      }

      overlay.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card postmatch-card">
            <div class="postmatch-hero">
              <div class="pm-team">
                ${renderJerseyCrestSVG(resolvedFullKits.homeKit, homeTeam.badgeText, 40)}
                <div>
                  <div class="pm-team-name">${esc(homeTeam.shortName)}</div>
                  <div class="muted-note">主队</div>
                </div>
              </div>
              <div class="pm-score-center">
                <div class="pm-score">${state.homeScore} : ${state.awayScore}</div>
                <div class="pm-meta">${esc(resultText)} · ${state.config.mode}${esc(compPenBanner)}</div>
              </div>
              <div class="pm-team pm-team-away">
                <div style="text-align:right">
                  <div class="pm-team-name">${esc(awayTeam.shortName)}</div>
                  <div class="muted-note">客队</div>
                </div>
                ${renderJerseyCrestSVG(resolvedFullKits.awayKit, awayTeam.badgeText, 40)}
              </div>
            </div>

            <div style="display:flex;justify-content:center">
              <div class="m3-segmented">
                <button type="button" class="m3-seg-btn ${this.app.summaryTab === 'overview' ? 'active' : ''}" data-summary-tab="overview">比赛总览</button>
                ${
                  isPickupMatch && this.pickupRevealMap
                    ? `<button type="button" class="m3-seg-btn ${this.app.summaryTab === 'reveal' ? 'active' : ''}" data-summary-tab="reveal">黑箱揭秘</button>`
                    : ''
                }
                <button type="button" class="m3-seg-btn ${this.app.summaryTab === 'timeline' ? 'active' : ''}" data-summary-tab="timeline">事件时间轴 (${state.events.length})</button>
                <button type="button" class="m3-seg-btn ${this.app.summaryTab === 'ratings' ? 'active' : ''}" data-summary-tab="ratings">球员评分</button>
              </div>
            </div>

            <div class="postmatch-body">
              ${tabBody}
            </div>

            <div class="modal-actions">
              ${
                isCompMatch
                  ? `<button type="button" class="m3-btn m3-btn-filled" id="btn-back-comp">${ICONS.trophy} 返回赛事中心</button>`
                  : isGuest
                  ? `<span class="net-pill">等待房主操作</span>
                     <button type="button" class="m3-btn m3-btn-outlined" id="btn-back-lobby">退出联机</button>`
                  : `<button type="button" class="m3-btn m3-btn-outlined" id="btn-back-lobby">返回大厅</button>
                     <button type="button" class="m3-btn m3-btn-filled" id="btn-rematch">${ICONS.refresh} 再踢一局</button>`
              }
            </div>
          </div>
        </div>
      `;

      overlay.querySelectorAll<HTMLButtonElement>('[data-summary-tab]').forEach((btn) => {
        btn.onclick = () => {
          this.app.summaryTab = btn.dataset.summaryTab as 'overview' | 'timeline' | 'ratings' | 'reveal';
          this.updateOverlay();
        };
      });
      overlay.querySelectorAll<HTMLButtonElement>('[data-rating-side]').forEach((btn) => {
        btn.onclick = () => {
          this.app.summaryRatingSide = btn.dataset.ratingSide as 'home' | 'away';
          this.updateOverlay();
        };
      });

      const backCompBtn = overlay.querySelector<HTMLButtonElement>('#btn-back-comp');
      if (backCompBtn && this.activeCompCtx) {
        const cid = this.activeCompCtx.compId;
        backCompBtn.onclick = () => this.openCompetition(cid);
      }
      const remBtn = overlay.querySelector<HTMLButtonElement>('#btn-rematch');
      if (remBtn) {
        remBtn.onclick = () => {
          if (isPickupMatch) {
            this.startPickupMatch();
          } else {
            this.startMatch();
          }
        };
      }
      const backLobbyBtn = overlay.querySelector<HTMLButtonElement>('#btn-back-lobby');
      if (backLobbyBtn) {
        backLobbyBtn.onclick = () => {
          if (isPickupMatch) {
            this.pickupRevealMap = null;
            clearTransientTeams();
          }
          if (this.lanSession?.role === 'host') this.lanSession.broadcastReturnLobby();
          else if (this.lanSession?.role === 'guest') this.destroyLanSession();
          this.renderLobby();
        };
      }
      return;
    }

    if (state.paused) {
      const canEditTactics = this.lanSession?.role !== 'guest' && !state.config.pickup?.enabled;
      const editSide = this.getEditableTacticsTeam(state);
      overlay.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card" style="max-width:680px">
            <div class="modal-title">${ICONS.pause} 比赛暂停 · ${PITCH_SPECS[state.config.mode].venueName}</div>
            ${
              canEditTactics
                ? `
              <div class="pause-tactics-box" id="pause-tactics-box">
                <div style="font-size:13px;font-weight:700;margin-bottom:8px;display:flex;align-items:center;gap:6px">
                  ${ICONS.sliders} 场中阵型与战术调整（立即生效）
                </div>
                ${this.renderLiveTacticsEditorHTML(state, editSide, false)}
              </div>
            `
                : ''
            }
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:var(--r-md);background:var(--md-surface-lowest)">
              <div>
                <strong style="font-size:13px">强制疾跑</strong>
                <div class="muted-note">开启后移动即持续加速，低体力时也可强行冲刺</div>
              </div>
              <button type="button" class="m3-btn ${this.app.forceSprint ? 'm3-btn-filled' : 'm3-btn-outlined'} m3-btn-sm" id="btn-pause-force-sprint">
                ${this.app.forceSprint ? '已开启' : '未开启'}
              </button>
            </div>
            ${
              this.app.touchMode
                ? `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:var(--r-md);background:var(--md-surface-lowest)">
                <strong style="font-size:13px">摇杆与按键尺寸</strong>
                <div class="m3-segmented">
                  <button type="button" class="m3-seg-btn ${this.app.touchScale === 'auto' ? 'active' : ''}" data-pause-scale="auto" style="padding:5px 12px;font-size:12px">自适应</button>
                  <button type="button" class="m3-seg-btn ${this.app.touchScale === 'large' ? 'active' : ''}" data-pause-scale="large" style="padding:5px 12px;font-size:12px">偏大</button>
                  <button type="button" class="m3-seg-btn ${this.app.touchScale === 'xlarge' ? 'active' : ''}" data-pause-scale="xlarge" style="padding:5px 12px;font-size:12px">超大</button>
                </div>
              </div>
            `
                : ''
            }
            ${this.renderControlsListHTML(this.app.touchMode)}
            <div class="modal-actions">
              <button type="button" class="m3-btn m3-btn-outlined" id="btn-back-lobby">
                ${this.activeCompCtx ? '返回赛事' : this.lanSession?.role === 'guest' ? '退出联机' : '返回大厅'}
              </button>
              ${
                this.lanSession?.role === 'guest'
                  ? ''
                  : `<button type="button" class="m3-btn m3-btn-tonal" id="btn-restart">${ICONS.refresh} 重新开球</button>`
              }
              <button type="button" class="m3-btn m3-btn-filled" id="btn-resume">${ICONS.play} 继续比赛</button>
            </div>
          </div>
        </div>
      `;
      const pauseTacBox = overlay.querySelector<HTMLElement>('#pause-tactics-box');
      if (pauseTacBox && canEditTactics) {
        this.bindLiveTacticsEvents(pauseTacBox, state, editSide, () => {
          this.lastTacticsUiKey = '';
          this.updateTacticsUI();
          this.updateOverlay();
        });
      }
      const pauseForceBtn = overlay.querySelector<HTMLButtonElement>('#btn-pause-force-sprint');
      if (pauseForceBtn) {
        pauseForceBtn.onclick = () => {
          this.setForceSprint(!this.app.forceSprint);
          this.updateOverlay();
        };
      }
      overlay.querySelectorAll<HTMLButtonElement>('[data-pause-scale]').forEach((btn) => {
        btn.onclick = () => {
          this.setTouchScale(btn.dataset.pauseScale as TouchScalePref);
          this.updateOverlay();
        };
      });
      overlay.querySelector<HTMLButtonElement>('#btn-resume')!.onclick = () => {
        state.paused = false;
        this.lanSession?.maybeBroadcastSnapshot(state, performance.now(), true);
        this.updateOverlay();
      };
      const restartBtn = overlay.querySelector<HTMLButtonElement>('#btn-restart');
      if (restartBtn) {
        restartBtn.onclick = () => {
          if (state.config.pickup?.enabled) {
            this.startPickupMatch();
          } else if (this.activeCompCtx) {
            this.startMatch(undefined, state.config);
          } else {
            this.startMatch();
          }
        };
      }
      overlay.querySelector<HTMLButtonElement>('#btn-back-lobby')!.onclick = () => {
        if (state.config.pickup?.enabled) {
          this.pickupRevealMap = null;
          clearTransientTeams();
        }
        if (this.activeCompCtx) {
          this.openCompetition(this.activeCompCtx.compId);
          return;
        }
        if (this.lanSession?.role === 'host') this.lanSession.broadcastReturnLobby();
        else if (this.lanSession?.role === 'guest') this.destroyLanSession();
        this.renderLobby();
      };
      return;
    }

    overlay.innerHTML = '';
  }
}

import { sfx } from '../audio/sfx';
import { NEUTRAL_INPUT, syncLocalView } from '../game/engine';
import { InputSnapshot } from '../game/input';
import {
  Difficulty,
  HumanSlot,
  MatchConfig,
  MatchState,
  PitchMode,
  RefereeConfig,
  TeamData,
} from '../game/types';
import { RtcPeerLink } from './webrtc';

const MEMBER_COLORS = ['#facc15', '#22d3ee', '#f472b6', '#a3e635', '#fb923c', '#c084fc'];

export interface LanMember {
  id: string;
  name: string;
  team: 'home' | 'away';
  color: string;
  isHost: boolean;
  rttMs: number;
}

export interface LanRoomSettings {
  mode: PitchMode;
  homeTeamId: string;
  awayTeamId: string;
  homeTeamName: string;
  awayTeamName: string;
  homeFormationId: string;
  awayFormationId: string;
  halfDurationSec: number;
  difficulty: Difficulty;
  referee: RefereeConfig;
}

/** Compact per-player wire tuple to keep 25Hz WebRTC snapshots tiny (~2KB) */
interface WirePlayer {
  i: string; // id
  x: number;
  y: number;
  vx: number;
  vy: number;
  f: number; // facing
  st: number; // stamina
  sn: number; // stunTimer
  sp: 0 | 1; // isSprinting
  sl: 0 | 1; // isSliding
  hb: 0 | 1; // hasBall
  g: number; // goals
  a: number; // assists
  sh: number; // shots
  sv: number; // saves
  pc: number; // passesCompleted
  tw: number; // tacklesWon
  bl: number; // blunders
  fc: number; // foulsCommitted
  yc: number; // yellowCards
  so: 0 | 1; // sentOff
}

interface WireSnapshot {
  seq: number;
  ph: MatchState['phase'];
  hf: 1 | 2;
  el: number;
  rt: MatchState['restartType'];
  rm: 'home' | 'away';
  hs: number;
  as: number;
  pa: 0 | 1;
  rx: number;
  ry: number;
  gk: 'home' | 'away' | null;
  sk: number; // screenShake
  b: [number, number, number, number, number, number, string | null, 0 | 1]; // x,y,z,vx,vy,vz,ownerId,isHighPass
  ct: Array<[string, string | null, MatchState['chargeAction'], number]>; // ctrlId, playerId, chargeAction, chargePower
  pl: WirePlayer[];
  co: MatchState['callouts'];
  cm: MatchState['commentary'];
  lg: MatchState['lastGoalInfo'];
  of: MatchState['offsideFlash'];
  cf: MatchState['cardFlash'];
  pn: MatchState['penalty'];
  sp: MatchState['setPieceLock'];
  tc?: MatchState['tactics'];
  ss?: MatchState['stats']; // sent periodically or on phase change
  ev?: MatchState['events']; // sent periodically or on phase change
}

interface WireInput {
  mx: number;
  my: number;
  sp: 0 | 1; // sprint
  fs: 0 | 1; // forceSprint
  wx: number;
  wy: number;
  ma: 0 | 1; // mouseActive
  hb: 0 | 1; // highBallMod
  gk: 0 | 1; // gkRush
  ta: 0 | 1; // touchAssist
  ph: 0 | 1; // passHeld
  pj: 0 | 1; // passJustPressed
  pr: 0 | 1; // passReleased
  sh: 0 | 1; // shootHeld
  sj: 0 | 1; // shootJustPressed
  sr: 0 | 1; // shootReleased
  sk: 0 | 1; // skillPressed
  fl: 0 | 1; // foulPressed
  ps: 0 | 1; // pausePressed
}

type CtrlMsg =
  | { type: 'hello'; name: string }
  | { type: 'welcome'; yourId: string; members: LanMember[]; settings: LanRoomSettings }
  | { type: 'room_update'; members: LanMember[]; settings: LanRoomSettings }
  | { type: 'switch_team'; team: 'home' | 'away' }
  | { type: 'match_start'; config: MatchConfig; homeTeam: TeamData; awayTeam: TeamData }
  | { type: 'second_half' }
  | { type: 'return_lobby' }
  | { type: 'snap'; snap: WireSnapshot };

export interface LanSessionCallbacks {
  onRoomChanged: () => void;
  onMatchStart: (config: MatchConfig, homeTeam: TeamData, awayTeam: TeamData) => void;
  onReturnLobby: () => void;
  onGuestDisconnected: (member: LanMember) => void;
  onHostDisconnected: () => void;
  onNotice: (msg: string) => void;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function packInput(s: InputSnapshot): WireInput {
  return {
    mx: r2(s.moveX),
    my: r2(s.moveY),
    sp: s.sprint ? 1 : 0,
    fs: s.forceSprint ? 1 : 0,
    wx: r2(s.mouseWorldX),
    wy: r2(s.mouseWorldY),
    ma: s.mouseActive ? 1 : 0,
    hb: s.highBallMod ? 1 : 0,
    gk: s.gkRush ? 1 : 0,
    ta: s.touchAssist ? 1 : 0,
    ph: s.passHeld ? 1 : 0,
    pj: s.passJustPressed ? 1 : 0,
    pr: s.passReleased ? 1 : 0,
    sh: s.shootHeld ? 1 : 0,
    sj: s.shootJustPressed ? 1 : 0,
    sr: s.shootReleased ? 1 : 0,
    sk: s.skillPressed ? 1 : 0,
    fl: s.foulPressed ? 1 : 0,
    ps: s.pausePressed ? 1 : 0,
  };
}

function unpackInput(w: WireInput): InputSnapshot {
  return {
    moveX: w.mx,
    moveY: w.my,
    sprint: w.sp === 1,
    forceSprint: w.fs === 1,
    mouseScreenX: 0,
    mouseScreenY: 0,
    mouseWorldX: w.wx,
    mouseWorldY: w.wy,
    mouseActive: w.ma === 1,
    highBallMod: w.hb === 1,
    gkRush: w.gk === 1,
    touchAssist: w.ta === 1,
    passHeld: w.ph === 1,
    passJustPressed: w.pj === 1,
    passReleased: w.pr === 1,
    shootHeld: w.sh === 1,
    shootJustPressed: w.sj === 1,
    shootReleased: w.sr === 1,
    skillPressed: w.sk === 1,
    foulPressed: w.fl === 1,
    pausePressed: w.ps === 1,
  };
}

function packSnapshot(state: MatchState, seq: number, includeStats: boolean): WireSnapshot {
  return {
    seq,
    ph: state.phase,
    hf: state.half,
    el: r2(state.elapsedHalfSec),
    rt: state.restartType,
    rm: state.restartTeam,
    hs: state.homeScore,
    as: state.awayScore,
    pa: state.paused ? 1 : 0,
    rx: r2(state.refX),
    ry: r2(state.refY),
    gk: state.gkRushTeam,
    sk: r2(state.screenShake),
    b: [
      r2(state.ball.x),
      r2(state.ball.y),
      r2(state.ball.z),
      r2(state.ball.vx),
      r2(state.ball.vy),
      r2(state.ball.vz),
      state.ball.ownerId,
      state.ball.isHighPass ? 1 : 0,
    ],
    ct: state.controllers.map((c) => [c.id, c.controlledPlayerId, c.chargeAction, r2(c.chargePower)]),
    pl: state.players.map((p) => ({
      i: p.id,
      x: r2(p.x),
      y: r2(p.y),
      vx: r2(p.vx),
      vy: r2(p.vy),
      f: r2(p.facing),
      st: Math.round(p.stamina),
      sn: r2(p.stunTimer),
      sp: p.isSprinting ? 1 : 0,
      sl: p.isSliding ? 1 : 0,
      hb: p.hasBall ? 1 : 0,
      g: p.goals,
      a: p.assists,
      sh: p.shots,
      sv: p.saves,
      pc: p.passesCompleted,
      tw: p.tacklesWon,
      bl: p.blunders,
      fc: p.foulsCommitted,
      yc: p.yellowCards,
      so: p.sentOff ? 1 : 0,
    })),
    co: state.callouts.slice(0, 8),
    cm: state.commentary.slice(0, 6),
    lg: state.lastGoalInfo,
    of: state.offsideFlash,
    cf: state.cardFlash,
    pn: state.penalty,
    sp: state.setPieceLock,
    tc: includeStats ? state.tactics : undefined,
    ss: includeStats ? state.stats : undefined,
    ev: includeStats ? state.events : undefined,
  };
}

interface GuestInterpTarget {
  players: Map<string, { x: number; y: number; vx: number; vy: number; f: number }>;
  ballX: number;
  ballY: number;
  ballZ: number;
  ballVx: number;
  ballVy: number;
  ballVz: number;
}

/**
 * Star-topology serverless WebRTC LAN session manager.
 * - Host simulates the authoritative match engine for up to 6 humans (1v1, 2v2, 3v1, co-op vs AI).
 * - Guests send inputs at 30Hz (plus immediate edge pulses) and smoothly interpolate 25Hz snapshots.
 */
export class LanSession {
  public role: 'host' | 'guest';
  public localId = 'host';
  public members: LanMember[] = [];
  public settings: LanRoomSettings;
  public useStun = false;
  public hostRttMs = 0;

  private cb: LanSessionCallbacks;
  // Host peer links
  private guestLinks = new Map<string, RtcPeerLink>();
  private pendingInvite: { id: string; link: RtcPeerLink; offerCode: string } | null = null;
  private nextGuestSeq = 1;

  // Guest link to host
  private hostLink: RtcPeerLink | null = null;
  private guestConnected = false;

  // Host input accumulation (preserves edge pulses between render frames!)
  private guestLatestInputs = new Map<string, InputSnapshot>();
  private guestPendingPulses = new Map<
    string,
    {
      pj: boolean;
      pr: boolean;
      sj: boolean;
      sr: boolean;
      sk: boolean;
      fl: boolean;
      ps: boolean;
      pulseSnap?: InputSnapshot;
    }
  >();

  // Snapshot sync cadence & guest interpolation
  private snapSeq = 0;
  private lastSnapSentAt = 0;
  private lastInputSentAt = 0;
  private lastAppliedSeq = 0;
  private interpTarget: GuestInterpTarget | null = null;

  constructor(role: 'host' | 'guest', settings: LanRoomSettings, cb: LanSessionCallbacks) {
    this.role = role;
    this.settings = settings;
    this.cb = cb;
  }

  public get isConnected(): boolean {
    if (this.role === 'host') return this.guestLinks.size > 0;
    return this.guestConnected;
  }

  public get peerCount(): number {
    return this.members.length;
  }

  // ==================== HOST API ====================

  public initAsHost(hostName: string, hostTeam: 'home' | 'away' = 'home') {
    this.role = 'host';
    this.localId = 'host';
    this.members = [
      {
        id: 'host',
        name: hostName.trim().slice(0, 10) || '房主',
        team: hostTeam,
        color: MEMBER_COLORS[0],
        isHost: true,
        rttMs: 0,
      },
    ];
  }

  public updateHostSettings(settings: LanRoomSettings) {
    if (this.role !== 'host') return;
    this.settings = settings;
    this.broadcastRoom();
  }

  public setMemberTeam(memberId: string, team: 'home' | 'away') {
    if (this.role === 'host') {
      const m = this.members.find((x) => x.id === memberId);
      if (m) {
        m.team = team;
        this.broadcastRoom();
        this.cb.onRoomChanged();
      }
    } else if (memberId === this.localId && this.hostLink?.isOpen) {
      this.sendCtrlTo(this.hostLink, { type: 'switch_team', team });
    }
  }

  public setHostName(name: string) {
    const m = this.members.find((x) => x.id === 'host');
    if (m) {
      m.name = name.trim().slice(0, 10) || '房主';
      this.broadcastRoom();
    }
  }

  /** Host generates a fresh compact Offer code for 1 new friend */
  public async createInviteOffer(useStun: boolean): Promise<string> {
    if (this.members.length >= 6) {
      throw new Error('房间已满（最多 6 名真人玩家同场）');
    }
    this.cancelPendingInvite();
    this.useStun = useStun;

    const guestId = `g${this.nextGuestSeq++}`;
    const link = new RtcPeerLink(guestId, useStun, {
      onOpen: () => {
        if (this.pendingInvite?.id === guestId) {
          this.pendingInvite = null;
        }
        this.guestLinks.set(guestId, link);
        this.addGuestMember(guestId, `好友${guestId.slice(1)}`);
      },
      onClose: () => {
        if (this.pendingInvite?.id === guestId) {
          this.pendingInvite = null;
        }
        this.guestLinks.delete(guestId);
        this.guestLatestInputs.delete(guestId);
        this.guestPendingPulses.delete(guestId);
        const idx = this.members.findIndex((m) => m.id === guestId);
        if (idx >= 0) {
          const removed = this.members.splice(idx, 1)[0];
          this.broadcastRoom();
          this.cb.onGuestDisconnected(removed);
          this.cb.onRoomChanged();
        }
      },
      onCtrlMessage: (raw) => this.handleHostCtrlMessage(guestId, link, raw),
      onGameMessage: (raw) => this.handleHostGameMessage(guestId, raw),
      onRtt: (rtt) => {
        const m = this.members.find((x) => x.id === guestId);
        if (m) m.rttMs = rtt;
      },
    });

    const offerCode = await link.createOfferCode(useStun);
    this.pendingInvite = { id: guestId, link, offerCode };
    return offerCode;
  }

  public getPendingOfferCode(): string | null {
    return this.pendingInvite?.offerCode ?? null;
  }

  public async acceptGuestAnswer(answerCode: string): Promise<void> {
    if (!this.pendingInvite) {
      throw new Error('请先点击「生成邀请码」再输入好友回复码');
    }
    await this.pendingInvite.link.acceptAnswerCode(answerCode);
  }

  public cancelPendingInvite() {
    if (this.pendingInvite) {
      const p = this.pendingInvite;
      this.pendingInvite = null;
      p.link.close();
    }
  }

  public kickGuest(guestId: string) {
    if (this.role !== 'host') return;
    const link = this.guestLinks.get(guestId);
    if (link) link.close();
  }

  private addGuestMember(guestId: string, name: string) {
    if (this.members.some((m) => m.id === guestId)) return;
    const homeCnt = this.members.filter((m) => m.team === 'home').length;
    const awayCnt = this.members.filter((m) => m.team === 'away').length;
    const autoTeam: 'home' | 'away' = awayCnt < homeCnt ? 'away' : 'home';
    const usedColors = new Set(this.members.map((m) => m.color));
    const color =
      MEMBER_COLORS.find((c) => !usedColors.has(c)) ??
      MEMBER_COLORS[this.members.length % MEMBER_COLORS.length];

    this.members.push({
      id: guestId,
      name,
      team: autoTeam,
      color,
      isHost: false,
      rttMs: 0,
    });
    const link = this.guestLinks.get(guestId);
    if (link) {
      this.sendCtrlTo(link, {
        type: 'welcome',
        yourId: guestId,
        members: this.members,
        settings: this.settings,
      });
    }
    this.broadcastRoom();
    this.cb.onNotice(`${name} 已加入房间。`);
    this.cb.onRoomChanged();
  }

  private handleHostCtrlMessage(guestId: string, link: RtcPeerLink, raw: string) {
    try {
      const msg = JSON.parse(raw) as CtrlMsg;
      if (msg.type === 'hello') {
        const m = this.members.find((x) => x.id === guestId);
        if (m) {
          m.name = msg.name.trim().slice(0, 10) || m.name;
          this.sendCtrlTo(link, {
            type: 'welcome',
            yourId: guestId,
            members: this.members,
            settings: this.settings,
          });
          this.broadcastRoom();
          this.cb.onRoomChanged();
        }
      } else if (msg.type === 'switch_team') {
        this.setMemberTeam(guestId, msg.team);
      }
    } catch {
      // ignore malformed
    }
  }

  private handleHostGameMessage(guestId: string, raw: string) {
    try {
      const wire = JSON.parse(raw) as WireInput;
      const snap = unpackInput(wire);
      this.guestLatestInputs.set(guestId, snap);

      // Latch edge pulses so no button tap is dropped between 60fps steps
      if (
        snap.passJustPressed ||
        snap.passReleased ||
        snap.shootJustPressed ||
        snap.shootReleased ||
        snap.skillPressed ||
        snap.foulPressed ||
        snap.pausePressed
      ) {
        const cur = this.guestPendingPulses.get(guestId) ?? {
          pj: false,
          pr: false,
          sj: false,
          sr: false,
          sk: false,
          fl: false,
          ps: false,
        };
        if (snap.passJustPressed) cur.pj = true;
        if (snap.passReleased) cur.pr = true;
        if (snap.shootJustPressed) cur.sj = true;
        if (snap.shootReleased) cur.sr = true;
        if (snap.skillPressed) cur.sk = true;
        if (snap.foulPressed) cur.fl = true;
        if (snap.pausePressed) cur.ps = true;
        cur.pulseSnap = snap;
        this.guestPendingPulses.set(guestId, cur);
      }
    } catch {
      // ignore
    }
  }

  public buildHumanSlots(): HumanSlot[] {
    return this.members.map((m) => ({
      id: m.id,
      team: m.team,
      name: m.name,
      color: m.color,
    }));
  }

  public broadcastRoom() {
    if (this.role !== 'host') return;
    const msg: CtrlMsg = {
      type: 'room_update',
      members: this.members,
      settings: this.settings,
    };
    const str = JSON.stringify(msg);
    for (const link of this.guestLinks.values()) {
      link.sendCtrl(str);
    }
  }

  public broadcastMatchStart(config: MatchConfig, homeTeam: TeamData, awayTeam: TeamData) {
    if (this.role !== 'host') return;
    this.snapSeq = 0;
    this.guestLatestInputs.clear();
    this.guestPendingPulses.clear();
    const msg: CtrlMsg = { type: 'match_start', config, homeTeam, awayTeam };
    const str = JSON.stringify(msg);
    for (const link of this.guestLinks.values()) {
      link.sendCtrl(str);
    }
  }

  public broadcastReturnLobby() {
    if (this.role !== 'host') return;
    const str = JSON.stringify({ type: 'return_lobby' } satisfies CtrlMsg);
    for (const link of this.guestLinks.values()) {
      link.sendCtrl(str);
    }
  }

  /** Build per-controller input map for Host's authoritative `stepMatch` */
  public consumeHostInputMap(localSnap: InputSnapshot): Record<string, InputSnapshot> {
    const map: Record<string, InputSnapshot> = { [this.localId]: localSnap };
    for (const m of this.members) {
      if (m.id === this.localId) continue;
      const latest = this.guestLatestInputs.get(m.id);
      const pulse = this.guestPendingPulses.get(m.id);
      if (!latest && !pulse) {
        map[m.id] = NEUTRAL_INPUT;
        continue;
      }
      const base = latest ?? pulse!.pulseSnap ?? NEUTRAL_INPUT;
      map[m.id] = {
        ...base,
        passJustPressed: pulse ? pulse.pj : false,
        passReleased: pulse ? pulse.pr : false,
        shootJustPressed: pulse ? pulse.sj : false,
        shootReleased: pulse ? pulse.sr : false,
        skillPressed: pulse ? pulse.sk : false,
        foulPressed: pulse ? pulse.fl : false,
        pausePressed: pulse ? pulse.ps : false,
      };
      if (pulse) {
        this.guestPendingPulses.delete(m.id);
      }
    }
    return map;
  }

  /** Host broadcasts compact world snapshot (~25Hz unreliable, plus reliable on critical state changes) */
  public maybeBroadcastSnapshot(state: MatchState, now: number, forceReliable = false) {
    if (this.role !== 'host' || this.guestLinks.size === 0) return;
    if (!forceReliable && now - this.lastSnapSentAt < 38) return;
    this.lastSnapSentAt = now;
    this.snapSeq++;

    const includeStats =
      forceReliable ||
      this.snapSeq % 12 === 0 ||
      state.phase === 'halftime' ||
      state.phase === 'fulltime';
    const snap = packSnapshot(state, this.snapSeq, includeStats);

    if (forceReliable) {
      const str = JSON.stringify({ type: 'snap', snap } satisfies CtrlMsg);
      for (const link of this.guestLinks.values()) {
        link.sendCtrl(str);
      }
    } else {
      const str = JSON.stringify(snap);
      for (const link of this.guestLinks.values()) {
        link.sendGame(str);
      }
    }
  }

  // ==================== GUEST API ====================

  public async joinAsGuest(
    offerCode: string,
    guestName: string,
    useStun: boolean
  ): Promise<string> {
    this.close();
    this.role = 'guest';
    this.useStun = useStun;
    this.guestConnected = false;
    this.lastAppliedSeq = 0;
    this.interpTarget = null;

    const cleanName = guestName.trim().slice(0, 10) || '手机玩家';
    const link = new RtcPeerLink('host', useStun, {
      onOpen: () => {
        this.guestConnected = true;
        this.sendCtrlTo(link, { type: 'hello', name: cleanName });
        this.cb.onNotice('已连入房主房间，等待开球。');
        this.cb.onRoomChanged();
      },
      onClose: () => {
        const wasConnected = this.guestConnected;
        this.guestConnected = false;
        this.hostLink = null;
        if (wasConnected) {
          this.cb.onHostDisconnected();
        }
      },
      onCtrlMessage: (raw) => this.handleGuestCtrlMessage(raw),
      onGameMessage: (raw) => this.handleGuestGameMessage(raw),
      onRtt: (rtt) => {
        this.hostRttMs = rtt;
      },
    });
    this.hostLink = link;
    return await link.acceptOfferAndCreateAnswer(offerCode, useStun);
  }

  private pendingGuestSnapshot: WireSnapshot | null = null;

  private handleGuestCtrlMessage(raw: string) {
    try {
      const msg = JSON.parse(raw) as CtrlMsg;
      if (msg.type === 'welcome') {
        this.localId = msg.yourId;
        this.members = msg.members;
        this.settings = msg.settings;
        this.cb.onRoomChanged();
      } else if (msg.type === 'room_update') {
        this.members = msg.members;
        this.settings = msg.settings;
        this.cb.onRoomChanged();
      } else if (msg.type === 'match_start') {
        this.lastAppliedSeq = 0;
        this.interpTarget = null;
        this.pendingGuestSnapshot = null;
        this.cb.onMatchStart(msg.config, msg.homeTeam, msg.awayTeam);
      } else if (msg.type === 'return_lobby') {
        this.cb.onReturnLobby();
      } else if (msg.type === 'snap') {
        this.acceptGuestSnapshot(msg.snap);
      }
    } catch {
      // ignore
    }
  }

  private handleGuestGameMessage(raw: string) {
    try {
      const snap = JSON.parse(raw) as WireSnapshot;
      this.acceptGuestSnapshot(snap);
    } catch {
      // ignore
    }
  }

  private acceptGuestSnapshot(snap: WireSnapshot) {
    if (snap.seq <= this.lastAppliedSeq) return;
    this.lastAppliedSeq = snap.seq;
    this.pendingGuestSnapshot = snap;
  }

  /** Guest sends local controls to Host (immediate on button edges, 33Hz continuous) */
  public sendGuestInput(snap: InputSnapshot, now: number) {
    if (this.role !== 'guest' || !this.hostLink?.isOpen) return;
    const hasEdge =
      snap.passJustPressed ||
      snap.passReleased ||
      snap.shootJustPressed ||
      snap.shootReleased ||
      snap.skillPressed ||
      snap.foulPressed ||
      snap.pausePressed;
    if (!hasEdge && now - this.lastInputSentAt < 28) return;
    this.lastInputSentAt = now;
    this.hostLink.sendGame(JSON.stringify(packInput(snap)));
  }

  /** Guest applies newest host snapshot & smoothly interpolates positions at 60fps */
  public stepGuestClient(state: MatchState, dt: number) {
    const snap = this.pendingGuestSnapshot;
    if (snap) {
      this.pendingGuestSnapshot = null;
      this.applyWireSnapshot(state, snap);
    }

    // Smoothly interpolate players, ball & camera at 60fps between 25Hz network frames
    const clampedDt = Math.min(dt, 0.05);
    if (this.interpTarget && !state.paused) {
      const alpha = Math.min(1, clampedDt * 22);
      for (const p of state.players) {
        const t = this.interpTarget.players.get(p.id);
        if (!t) continue;
        const dist = Math.hypot(t.x - p.x, t.y - p.y);
        if (dist > 7.5) {
          p.x = t.x;
          p.y = t.y;
        } else {
          p.x += (t.x - p.x) * alpha;
          p.y += (t.y - p.y) * alpha;
        }
        p.vx = t.vx;
        p.vy = t.vy;
        p.facing = t.f;
        p.animPhase += Math.hypot(p.vx, p.vy) * clampedDt * 2.4;
      }

      const bd = Math.hypot(this.interpTarget.ballX - state.ball.x, this.interpTarget.ballY - state.ball.y);
      if (bd > 10) {
        state.ball.x = this.interpTarget.ballX;
        state.ball.y = this.interpTarget.ballY;
        state.ball.z = this.interpTarget.ballZ;
      } else {
        const ba = Math.min(1, clampedDt * 26);
        state.ball.x += (this.interpTarget.ballX - state.ball.x) * ba;
        state.ball.y += (this.interpTarget.ballY - state.ball.y) * ba;
        state.ball.z += (this.interpTarget.ballZ - state.ball.z) * ba;
      }
      state.ball.vx = this.interpTarget.ballVx;
      state.ball.vy = this.interpTarget.ballVy;
      state.ball.vz = this.interpTarget.ballVz;
    }

    // Smooth camera follows ball locally
    state.cameraX += (state.ball.x - state.cameraX) * Math.min(1, clampedDt * 6.0);
    state.cameraY += (state.ball.y - state.cameraY) * Math.min(1, clampedDt * 6.0);
    if (state.screenShake > 0) {
      state.screenShake = Math.max(0, state.screenShake - clampedDt * 1.4);
    }
    syncLocalView(state);
  }

  private applyWireSnapshot(state: MatchState, snap: WireSnapshot) {
    // Detect sound-worthy transitions for guest audio feedback
    const prevPhase = state.phase;
    const prevScore = state.homeScore + state.awayScore;
    const prevOwner = state.ball.ownerId;
    const prevCard = state.cardFlash;
    const prevOffside = state.offsideFlash;

    state.phase = snap.ph;
    state.half = snap.hf;
    state.elapsedHalfSec = snap.el;
    state.restartType = snap.rt;
    state.restartTeam = snap.rm;
    state.homeScore = snap.hs;
    state.awayScore = snap.as;
    state.paused = snap.pa === 1;
    state.refX = snap.rx;
    state.refY = snap.ry;
    state.gkRushTeam = snap.gk;
    state.screenShake = snap.sk;

    const [bx, by, bz, bvx, bvy, bvz, bOwner, bHigh] = snap.b;
    state.ball.ownerId = bOwner;
    state.ball.isHighPass = bHigh === 1;

    // Trigger guest SFX on notable events
    if (snap.hs + snap.as > prevScore) {
      sfx.playGoalCheer();
    } else if (
      (snap.cf && !prevCard) ||
      (snap.of && !prevOffside) ||
      (snap.ph !== prevPhase && (snap.ph === 'halftime' || snap.ph === 'fulltime'))
    ) {
      sfx.playWhistle(true);
    } else if (prevPhase === 'kickoff' && snap.ph === 'playing') {
      sfx.playWhistle(false);
    } else if (prevOwner !== null && bOwner === null && Math.hypot(bvx, bvy) > 9) {
      sfx.playKick(Math.min(1, Math.hypot(bvx, bvy) / 28), bHigh === 1);
    }

    // Controllers sync
    for (const [cid, pid, ca, cp] of snap.ct) {
      const c = state.controllers.find((x) => x.id === cid);
      if (c) {
        c.controlledPlayerId = pid;
        c.chargeAction = ca;
        c.chargePower = cp;
      }
    }

    // Update discrete player fields + interpolation targets
    const targetMap = new Map<string, { x: number; y: number; vx: number; vy: number; f: number }>();
    const playerById = new Map(state.players.map((p) => [p.id, p]));
    for (const wp of snap.pl) {
      const p = playerById.get(wp.i);
      if (!p) continue;
      p.stamina = wp.st;
      p.stunTimer = wp.sn;
      p.isSprinting = wp.sp === 1;
      p.isSliding = wp.sl === 1;
      p.hasBall = wp.hb === 1;
      p.goals = wp.g;
      p.assists = wp.a ?? 0;
      p.shots = wp.sh ?? 0;
      p.saves = wp.sv ?? 0;
      p.passesCompleted = wp.pc;
      p.tacklesWon = wp.tw;
      p.blunders = wp.bl;
      p.foulsCommitted = wp.fc;
      p.yellowCards = wp.yc;
      p.sentOff = wp.so === 1;
      targetMap.set(wp.i, { x: wp.x, y: wp.y, vx: wp.vx, vy: wp.vy, f: wp.f });
    }

    this.interpTarget = {
      players: targetMap,
      ballX: bx,
      ballY: by,
      ballZ: bz,
      ballVx: bvx,
      ballVy: bvy,
      ballVz: bvz,
    };

    state.callouts = snap.co;
    state.commentary = snap.cm;
    state.lastGoalInfo = snap.lg;
    state.offsideFlash = snap.of;
    state.cardFlash = snap.cf;
    state.penalty = snap.pn;
    state.setPieceLock = snap.sp;
    if (snap.tc) {
      state.tactics = snap.tc;
    }
    if (snap.ss) {
      state.stats = snap.ss;
    }
    if (snap.ev) {
      state.events = snap.ev;
    }
    syncLocalView(state);
  }

  private sendCtrlTo(link: RtcPeerLink, msg: CtrlMsg) {
    link.sendCtrl(JSON.stringify(msg));
  }

  public close() {
    this.cancelPendingInvite();
    for (const link of this.guestLinks.values()) {
      link.close();
    }
    this.guestLinks.clear();
    if (this.hostLink) {
      const h = this.hostLink;
      this.hostLink = null;
      h.close();
    }
    this.guestConnected = false;
    this.members = [];
    this.guestLatestInputs.clear();
    this.guestPendingPulses.clear();
    this.interpTarget = null;
    this.pendingGuestSnapshot = null;
  }
}

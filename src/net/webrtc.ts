/**
 * Pure-browser serverless WebRTC peer link + compact QR-friendly SDP signaling codec.
 * Compresses full WebRTC Offer/Answer SDP (~2500 bytes) into a ~220-char `CF1:...` code
 * that fits effortlessly into a scannable QR code or short chat message.
 */

const SIGNAL_PREFIX = 'CF1:';

interface CompactCandidate {
  /** foundation, priority, ip, port, typ, [raddr, rport] */
  d: (string | number)[];
}

interface CompactSignal {
  t: 'o' | 'a'; // offer | answer
  u: string; // ice-ufrag
  p: string; // ice-pwd
  f: string; // sha-256 fingerprint (base64url of 32 bytes)
  s: 'a' | 'c' | 'p'; // actpass | active | passive
  m?: string; // mid (default '0')
  sp?: number; // sctp-port (default 5000)
  c: CompactCandidate['d'][];
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64: string): Uint8Array {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function utf8ToBase64Url(str: string): string {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

function base64UrlToUtf8(b64: string): string {
  return new TextDecoder().decode(base64UrlToBytes(b64));
}

function hexFingerprintToB64(hexColon: string): string {
  const parts = hexColon.trim().split(':');
  const bytes = new Uint8Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    bytes[i] = parseInt(parts[i], 16) || 0;
  }
  return bytesToBase64Url(bytes);
}

function b64ToHexFingerprint(b64: string): string {
  const bytes = base64UrlToBytes(b64);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(':');
}

export function encodeSignalCode(desc: RTCSessionDescriptionInit): string {
  const sdp = desc.sdp || '';
  const lines = sdp.split(/\r?\n/);

  let ufrag = '';
  let pwd = '';
  let fpHex = '';
  let setup: 'a' | 'c' | 'p' = desc.type === 'offer' ? 'a' : 'c';
  let mid = '0';
  let sctpPort = 5000;
  const rawCands: CompactCandidate['d'][] = [];
  const seenKey = new Set<string>();

  for (const line of lines) {
    if (line.startsWith('a=ice-ufrag:')) {
      ufrag = line.slice('a=ice-ufrag:'.length).trim();
    } else if (line.startsWith('a=ice-pwd:')) {
      pwd = line.slice('a=ice-pwd:'.length).trim();
    } else if (line.startsWith('a=fingerprint:sha-256 ')) {
      fpHex = line.slice('a=fingerprint:sha-256 '.length).trim();
    } else if (line.startsWith('a=setup:')) {
      const val = line.slice('a=setup:'.length).trim();
      setup = val === 'active' ? 'c' : val === 'passive' ? 'p' : 'a';
    } else if (line.startsWith('a=mid:')) {
      mid = line.slice('a=mid:'.length).trim();
    } else if (line.startsWith('a=sctp-port:')) {
      const n = parseInt(line.slice('a=sctp-port:'.length).trim(), 10);
      if (Number.isFinite(n)) sctpPort = n;
    } else if (line.startsWith('a=candidate:')) {
      // candidate:<foundation> <component> <protocol> <priority> <ip> <port> typ <type> [raddr <ip> rport <port>] ...
      const tokens = line.slice('a=candidate:'.length).trim().split(/\s+/);
      if (tokens.length < 8) continue;
      const foundation = tokens[0];
      const component = tokens[1];
      const proto = tokens[2].toLowerCase();
      const prio = parseInt(tokens[3], 10) || 2122260223;
      const ip = tokens[4];
      const port = parseInt(tokens[5], 10);
      const typIdx = tokens.indexOf('typ');
      const typ = typIdx >= 0 ? tokens[typIdx + 1] : 'host';
      if (component !== '1' || proto !== 'udp' || !port) continue;
      const key = `${ip}:${port}:${typ}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);

      const entry: (string | number)[] = [foundation, prio, ip, port, typ];
      const raddrIdx = tokens.indexOf('raddr');
      const rportIdx = tokens.indexOf('rport');
      if (raddrIdx >= 0 && rportIdx >= 0 && tokens[raddrIdx + 1] && tokens[rportIdx + 1]) {
        entry.push(tokens[raddrIdx + 1], parseInt(tokens[rportIdx + 1], 10) || 0);
      }
      rawCands.push(entry);
    }
  }

  // Prioritize private LAN IPv4 > mDNS .local > srflx > IPv6, cap at 3 candidates to keep QR super crisp (~260 chars)!
  const scoreCand = (c: (string | number)[]) => {
    const ip = String(c[2]);
    const typ = String(c[4]);
    const isV4 = /^\d+\.\d+\.\d+\.\d+$/.test(ip);
    const isPrivateV4 =
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
    if (isPrivateV4 && typ === 'host') return 0;
    if (isV4 && typ === 'host') return 1;
    if (ip.endsWith('.local')) return 2;
    if (isV4 && typ === 'srflx') return 3;
    if (typ === 'host') return 4;
    return 5;
  };
  rawCands.sort((a, b) => scoreCand(a) - scoreCand(b));

  const payload: CompactSignal = {
    t: desc.type === 'offer' ? 'o' : 'a',
    u: ufrag,
    p: pwd,
    f: hexFingerprintToB64(fpHex),
    s: setup,
    c: rawCands.slice(0, 3),
  };
  if (mid !== '0') payload.m = mid;
  if (sctpPort !== 5000) payload.sp = sctpPort;

  return SIGNAL_PREFIX + utf8ToBase64Url(JSON.stringify(payload));
}

export function decodeSignalCode(code: string): RTCSessionDescriptionInit {
  const cleaned = code.trim().replace(/\s+/g, '');
  if (!cleaned.startsWith(SIGNAL_PREFIX)) {
    throw new Error('无效的连接码（需以 CF1: 开头）');
  }
  const rawJson = base64UrlToUtf8(cleaned.slice(SIGNAL_PREFIX.length));
  const p = JSON.parse(rawJson) as CompactSignal;
  if (!p || (p.t !== 'o' && p.t !== 'a') || !p.u || !p.p || !p.f) {
    throw new Error('连接码格式损坏，请重新复制或扫码');
  }
  const setupStr = p.s === 'c' ? 'active' : p.s === 'p' ? 'passive' : 'actpass';
  const mid = p.m ?? '0';
  const sctpPort = p.sp ?? 5000;
  const fpHex = b64ToHexFingerprint(p.f);

  const candLines = (p.c || []).map((c) => {
    const [foundation, prio, ip, port, typ, raddr, rport] = c;
    let line = `a=candidate:${foundation} 1 udp ${prio} ${ip} ${port} typ ${typ}`;
    if (raddr !== undefined && rport !== undefined) {
      line += ` raddr ${raddr} rport ${rport}`;
    }
    return line + ' generation 0';
  });

  const sdpLines = [
    'v=0',
    'o=- 1495799811084970 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    `a=group:BUNDLE ${mid}`,
    'a=extmap-allow-mixed',
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${p.u}`,
    `a=ice-pwd:${p.p}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${fpHex}`,
    `a=setup:${setupStr}`,
    `a=mid:${mid}`,
    `a=sctp-port:${sctpPort}`,
    'a=max-message-size:262144',
    ...candLines,
    'a=end-of-candidates',
    '',
  ];

  return {
    type: p.t === 'o' ? 'offer' : 'answer',
    sdp: sdpLines.join('\r\n'),
  };
}

export function peekSignalType(code: string): 'offer' | 'answer' | null {
  try {
    const d = decodeSignalCode(code);
    return d.type === 'offer' ? 'offer' : d.type === 'answer' ? 'answer' : null;
  } catch {
    return null;
  }
}

export interface PeerLinkCallbacks {
  onOpen: () => void;
  onClose: () => void;
  onCtrlMessage: (data: string) => void;
  onGameMessage: (data: string) => void;
  onRtt?: (rttMs: number) => void;
}

const PUBLIC_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.miwifi.com:3478' },
];

function waitForIceGathering(pc: RTCPeerConnection, maxWaitMs: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pc.removeEventListener('icegatheringstatechange', onState);
      pc.removeEventListener('icecandidate', onCand);
      clearTimeout(timer);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const onCand = (e: RTCPeerConnectionIceEvent) => {
      if (!e.candidate) finish();
    };
    pc.addEventListener('icegatheringstatechange', onState);
    pc.addEventListener('icecandidate', onCand);
    const timer = window.setTimeout(finish, maxWaitMs);
  });
}

/**
 * Dual-channel WebRTC peer link:
 * - `ctrl` (reliable ordered): room lobby, team rosters, kickoff, halftime, pause, ping/pong
 * - `game` (unreliable unordered, maxRetransmits: 0): 30Hz player inputs & 25Hz state snapshots
 */
export class RtcPeerLink {
  public readonly id: string;
  private pc: RTCPeerConnection;
  private ctrlCh: RTCDataChannel | null = null;
  private gameCh: RTCDataChannel | null = null;
  private cb: PeerLinkCallbacks;
  private opened = false;
  private closed = false;
  private pingTimer: number | null = null;
  public rttMs = 0;

  constructor(id: string, useStun: boolean, cb: PeerLinkCallbacks) {
    this.id = id;
    this.cb = cb;
    if (typeof RTCPeerConnection === 'undefined') {
      throw new Error('当前浏览器不支持 WebRTC，请使用 Chrome / Edge / Safari 浏览器');
    }
    this.pc = new RTCPeerConnection({
      iceServers: useStun ? PUBLIC_STUN_SERVERS : [],
    });

    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === 'failed' || st === 'closed' || st === 'disconnected') {
        if (st === 'disconnected') {
          // Give brief grace period before treating transient hiccup as disconnect
          window.setTimeout(() => {
            if (this.pc.connectionState === 'disconnected' || this.pc.connectionState === 'failed') {
              this.close();
            }
          }, 3500);
        } else {
          this.close();
        }
      }
    };
  }

  private bindChannels() {
    const checkReady = () => {
      if (
        !this.opened &&
        this.ctrlCh?.readyState === 'open' &&
        this.gameCh?.readyState === 'open'
      ) {
        this.opened = true;
        this.startHeartbeat();
        this.cb.onOpen();
      }
    };

    if (this.ctrlCh) {
      this.ctrlCh.onopen = checkReady;
      this.ctrlCh.onclose = () => this.close();
      this.ctrlCh.onmessage = (e) => {
        const text = String(e.data);
        if (text.startsWith('__PING__:')) {
          this.sendCtrl('__PONG__:' + text.slice(9));
          return;
        }
        if (text.startsWith('__PONG__:')) {
          const sent = Number(text.slice(9));
          if (Number.isFinite(sent)) {
            this.rttMs = Math.max(1, Math.round(performance.now() - sent));
            this.cb.onRtt?.(this.rttMs);
          }
          return;
        }
        this.cb.onCtrlMessage(text);
      };
    }

    if (this.gameCh) {
      this.gameCh.onopen = checkReady;
      this.gameCh.onclose = () => this.close();
      this.gameCh.onmessage = (e) => {
        this.cb.onGameMessage(String(e.data));
      };
    }
  }

  private startHeartbeat() {
    if (this.pingTimer !== null) return;
    this.pingTimer = window.setInterval(() => {
      if (this.isOpen) {
        this.sendCtrl('__PING__:' + Math.round(performance.now()));
      }
    }, 2000);
  }

  public get isOpen(): boolean {
    return this.opened && !this.closed && this.ctrlCh?.readyState === 'open';
  }

  /** Host creates an Offer code to show as QR / copy to one guest */
  public async createOfferCode(useStun: boolean): Promise<string> {
    this.ctrlCh = this.pc.createDataChannel('ctrl', { ordered: true });
    this.gameCh = this.pc.createDataChannel('game', { ordered: false, maxRetransmits: 0 });
    this.bindChannels();

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await waitForIceGathering(this.pc, useStun ? 2400 : 1200);
    if (!this.pc.localDescription) {
      throw new Error('生成邀请码失败');
    }
    return encodeSignalCode(this.pc.localDescription);
  }

  /** Host pastes/scans Guest's Answer code to complete connection */
  public async acceptAnswerCode(answerCode: string): Promise<void> {
    const desc = decodeSignalCode(answerCode);
    if (desc.type !== 'answer') {
      throw new Error('这不是好友的应答码（请扫描/粘贴好友生成的回复码）');
    }
    await this.pc.setRemoteDescription(desc);
  }

  /** Guest pastes/scans Host's Offer code and gets an Answer code back */
  public async acceptOfferAndCreateAnswer(offerCode: string, useStun: boolean): Promise<string> {
    const desc = decodeSignalCode(offerCode);
    if (desc.type !== 'offer') {
      throw new Error('这不是房主的邀请码（请扫描/粘贴房主生成的邀请码）');
    }

    this.pc.ondatachannel = (e) => {
      if (e.channel.label === 'ctrl') {
        this.ctrlCh = e.channel;
      } else if (e.channel.label === 'game') {
        this.gameCh = e.channel;
      }
      this.bindChannels();
    };

    await this.pc.setRemoteDescription(desc);
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await waitForIceGathering(this.pc, useStun ? 2400 : 1200);
    if (!this.pc.localDescription) {
      throw new Error('生成应答码失败');
    }
    return encodeSignalCode(this.pc.localDescription);
  }

  public sendCtrl(text: string) {
    if (this.ctrlCh && this.ctrlCh.readyState === 'open') {
      try {
        this.ctrlCh.send(text);
      } catch {
        // ignore send error
      }
    }
  }

  public sendGame(text: string) {
    if (this.gameCh && this.gameCh.readyState === 'open') {
      // Backpressure protection: skip frame if buffer is backed up
      if (this.gameCh.bufferedAmount > 24000) return;
      try {
        this.gameCh.send(text);
      } catch {
        // ignore
      }
    }
  }

  public close() {
    if (this.closed) return;
    this.closed = true;
    this.opened = false;
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    try {
      this.ctrlCh?.close();
    } catch {
      // ignore
    }
    try {
      this.gameCh?.close();
    } catch {
      // ignore
    }
    try {
      this.pc.close();
    } catch {
      // ignore
    }
    this.cb.onClose();
  }
}

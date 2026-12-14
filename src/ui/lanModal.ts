import { storageGet, storageSet } from '../data/storage';
import { LanRoomSettings, LanSession } from '../net/lanSession';
import { decodeQrFromImageFile, QrCameraScanner, renderQrToCanvas } from '../net/qr';
import { ICONS } from './icons';

const NICK_KEY = 'campus_fifa_lan_nick_v1';

function loadNick(): string {
  const v = storageGet(NICK_KEY);
  if (v && v.trim()) return v.trim().slice(0, 10);
  return '队员';
}

function saveNick(name: string) {
  storageSet(NICK_KEY, name.trim().slice(0, 10) || '队员');
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface LanModalHostBridge {
  getSession: () => LanSession | null;
  createHostSession: (nick: string) => LanSession;
  createGuestSession: () => LanSession;
  destroySession: () => void;
  getRoomSettings: () => LanRoomSettings;
  onStartLanMatch: () => void;
  onCloseModal: () => void;
}

/**
 * Peer-to-peer WebRTC LAN Lobby Modal (Material You).
 */
export class LanLobbyModal {
  private bridge: LanModalHostBridge;
  private scanner = new QrCameraScanner();

  private nick = loadNick();
  private useStun = false;
  private mode: 'choose' | 'host' | 'guest' = 'choose';
  private statusMsg = '';
  private statusType: 'info' | 'ok' | 'err' = 'info';
  private busy = false;

  private hostOfferCode = '';
  private hostAnswerInput = '';
  private guestOfferInput = '';
  private guestAnswerCode = '';
  private scanningTarget: null | 'host_answer' | 'guest_offer' = null;

  constructor(bridge: LanModalHostBridge) {
    this.bridge = bridge;
  }

  public syncModeWithSession() {
    const sess = this.bridge.getSession();
    if (!sess) {
      this.mode = 'choose';
      this.hostOfferCode = '';
      this.guestAnswerCode = '';
    } else {
      this.mode = sess.role;
      if (sess.role === 'host') {
        this.hostOfferCode = sess.getPendingOfferCode() ?? '';
      }
    }
  }

  public setNotice(msg: string, type: 'info' | 'ok' | 'err' = 'ok') {
    this.statusMsg = msg;
    this.statusType = type;
  }

  public stopScanner() {
    this.scanner.stop();
    this.scanningTarget = null;
  }

  public renderHTML(): string {
    const sess = this.bridge.getSession();
    const settings = sess ? sess.settings : this.bridge.getRoomSettings();

    let body = '';
    if (this.mode === 'choose') {
      body = `
        <div class="lan-box">
          <div class="form-grid-2">
            <label class="field-label">
              昵称
              <input class="m3-input" id="lan-nick" value="${escapeHtml(this.nick)}" maxlength="10" placeholder="输入显示名称" />
            </label>
            <label class="field-label" style="justify-content:center">
              网络穿透
              <span style="display:flex;align-items:center;gap:7px;margin-top:4px;font-weight:500;color:var(--md-on-surface)">
                <input type="checkbox" id="lan-use-stun" ${this.useStun ? 'checked' : ''} />
                启用公共 STUN（同 Wi-Fi 或热点无需勾选）
              </span>
            </label>
          </div>
        </div>

        <div class="lan-role-grid">
          <button type="button" class="lan-role-card" id="btn-lan-create">
            <h3>${ICONS.signal} 创建房间</h3>
            <p>作为房主配置球队、赛制与裁判，最多支持 6 人同场对战或组队合作，空位由电脑补齐。</p>
          </button>
          <button type="button" class="lan-role-card" id="btn-lan-join">
            <h3>${ICONS.qr} 加入房间</h3>
            <p>扫描房主二维码或粘贴连接码生成回复码，电脑键鼠与手机触屏可跨端同场。</p>
          </button>
        </div>

        <div class="note-box">
          设备处于同一局域网或手机热点下即可通过点对点直连完成配对，无需额外部署服务器。
        </div>
      `;
    } else if (this.mode === 'host' && sess) {
      const homeCnt = sess.members.filter((m) => m.team === 'home').length;
      const awayCnt = sess.members.filter((m) => m.team === 'away').length;
      body = `
        <div class="lan-box">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong>房主房间</strong>
              <span class="net-pill">${settings.mode} · ${escapeHtml(settings.homeTeamName)} vs ${escapeHtml(settings.awayTeamName)}</span>
            </div>
            <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-lan-minimize">
              ${ICONS.sliders} 调整对阵
            </button>
          </div>

          <div class="lan-member-list">
            ${sess.members
              .map(
                (m) => `
              <div class="lan-member-row">
                <div style="display:flex;align-items:center;gap:8px">
                  <span class="lan-color-dot" style="background:${m.color}"></span>
                  <strong>${escapeHtml(m.name)}</strong>
                  ${m.isHost ? '<span class="custom-tag">房主</span>' : `<span class="muted-note">${m.rttMs ? `${m.rttMs} ms` : '已连接'}</span>`}
                </div>
                <div style="display:flex;gap:6px;align-items:center">
                  <button type="button" class="m3-chip-btn ${m.team === 'home' ? 'selected' : ''}" data-set-team="${m.id}:home">主队</button>
                  <button type="button" class="m3-chip-btn ${m.team === 'away' ? 'selected' : ''}" data-set-team="${m.id}:away">客队</button>
                  ${
                    !m.isHost
                      ? `<button type="button" class="m3-icon-btn sm" data-kick="${m.id}" title="移出房间">${ICONS.close}</button>`
                      : ''
                  }
                </div>
              </div>
            `
              )
              .join('')}
          </div>
          <div class="muted-note">
            当前阵营：主队 ${homeCnt} 人 · 客队 ${awayCnt} 人（其余位置由电脑补齐）
          </div>
        </div>

        <div class="lan-box">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <strong>邀请加入（${sess.members.length} / 6）</strong>
            <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-gen-offer" ${this.busy ? 'disabled' : ''}>
              ${this.hostOfferCode ? `${ICONS.refresh} 重新生成` : `${ICONS.qr} 生成邀请码`}
            </button>
          </div>

          ${
            this.hostOfferCode
              ? `
            <div class="lan-qr-layout">
              <div class="lan-qr-box"><canvas id="lan-offer-qr"></canvas></div>
              <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px">
                <div style="font-size:12.5px;font-weight:700;color:var(--md-primary)">1. 让对方扫码或复制邀请码</div>
                <textarea class="m3-textarea lan-code-area" readonly id="ta-host-offer">${this.hostOfferCode}</textarea>
                <div class="lan-btn-row">
                  <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-copy-offer">${ICONS.copy} 复制邀请码</button>
                  <span class="muted-note">${this.hostOfferCode.length} 字符</span>
                </div>
              </div>
            </div>

            <div style="border-top:1px solid var(--md-outline-variant);padding-top:10px;display:flex;flex-direction:column;gap:8px">
              <div style="font-size:12.5px;font-weight:700;color:var(--md-primary)">2. 扫描或粘贴对方的回复码</div>
              <textarea class="m3-textarea lan-code-area" id="ta-host-answer" placeholder="粘贴以 CF1: 开头的回复码">${escapeHtml(this.hostAnswerInput)}</textarea>
              <div class="lan-btn-row">
                <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" id="btn-accept-answer" ${this.busy ? 'disabled' : ''}>${ICONS.check} 确认加入</button>
                <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-scan-answer">${ICONS.camera} 扫码</button>
                <label class="m3-btn m3-btn-outlined m3-btn-sm" style="cursor:pointer">
                  ${ICONS.image} 相册识码
                  <input type="file" accept="image/*" id="file-scan-answer" style="display:none" />
                </label>
              </div>
            </div>
          `
              : `<div class="muted-note">点击「生成邀请码」即可拉入好友；多人联机时逐位完成配对即可。</div>`
          }

          ${this.renderScannerBoxHTML()}
        </div>

        <div class="modal-actions">
          <button type="button" class="m3-btn m3-btn-danger" id="btn-lan-close-room">解散房间</button>
          <button type="button" class="m3-btn m3-btn-filled" id="btn-lan-kickoff">
            ${ICONS.play} 联机开球（${sess.members.length}人）
          </button>
        </div>
      `;
    } else if (this.mode === 'guest') {
      const connected = Boolean(sess && sess.isConnected);
      if (connected && sess) {
        const me = sess.members.find((m) => m.id === sess.localId);
        body = `
          <div class="lan-box">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              <strong style="color:var(--md-primary)">已连入房间</strong>
              <span class="net-pill">${sess.hostRttMs ? `延迟 ${sess.hostRttMs} ms` : '点对点直连'}</span>
            </div>
            <div class="note-box">
              对阵：<strong>${settings.mode}</strong> · ${escapeHtml(settings.homeTeamName)} vs ${escapeHtml(settings.awayTeamName)} · 裁判：${escapeHtml(settings.referee.name)}
            </div>

            <div class="lan-member-list">
              ${sess.members
                .map(
                  (m) => `
                <div class="lan-member-row">
                  <div style="display:flex;align-items:center;gap:8px">
                    <span class="lan-color-dot" style="background:${m.color}"></span>
                    <strong>${escapeHtml(m.name)}</strong>
                    ${m.id === sess.localId ? '<span class="custom-tag">我</span>' : ''}
                    ${m.isHost ? '<span class="style-chip">房主</span>' : ''}
                  </div>
                  <span class="side-pill ${m.team}">${m.team === 'home' ? '主队' : '客队'}</span>
                </div>
              `
                )
                .join('')}
            </div>

            ${
              me
                ? `
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="muted-note">选择阵营：</span>
                <button type="button" class="m3-chip-btn ${me.team === 'home' ? 'selected' : ''}" id="btn-guest-home">主队（${escapeHtml(settings.homeTeamName)}）</button>
                <button type="button" class="m3-chip-btn ${me.team === 'away' ? 'selected' : ''}" id="btn-guest-away">客队（${escapeHtml(settings.awayTeamName)}）</button>
              </div>
            `
                : ''
            }
          </div>

          <div class="note-box" style="text-align:center">
            等待房主开球，开球后将自动进入球场。
          </div>

          <div class="modal-actions">
            <button type="button" class="m3-btn m3-btn-danger" id="btn-lan-close-room">退出房间</button>
          </div>
        `;
      } else {
        body = `
          <div class="lan-box">
            <div style="font-size:12.5px;font-weight:700;color:var(--md-primary)">1. 扫描或粘贴房主的邀请码</div>
            <textarea class="m3-textarea lan-code-area" id="ta-guest-offer" placeholder="粘贴以 CF1: 开头的邀请码">${escapeHtml(this.guestOfferInput)}</textarea>
            <div class="lan-btn-row">
              <button type="button" class="m3-btn m3-btn-filled m3-btn-sm" id="btn-gen-answer" ${this.busy ? 'disabled' : ''}>生成回复码</button>
              <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-scan-offer">${ICONS.camera} 扫码</button>
              <label class="m3-btn m3-btn-outlined m3-btn-sm" style="cursor:pointer">
                ${ICONS.image} 相册识码
                <input type="file" accept="image/*" id="file-scan-offer" style="display:none" />
              </label>
            </div>
            ${this.renderScannerBoxHTML()}
          </div>

          ${
            this.guestAnswerCode
              ? `
            <div class="lan-box">
              <div class="lan-qr-layout">
                <div class="lan-qr-box"><canvas id="lan-answer-qr"></canvas></div>
                <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px">
                  <div style="font-size:12.5px;font-weight:700;color:var(--md-primary)">2. 让房主扫码或复制下方回复码</div>
                  <textarea class="m3-textarea lan-code-area" readonly id="ta-guest-answer">${this.guestAnswerCode}</textarea>
                  <div class="lan-btn-row">
                    <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-copy-answer">${ICONS.copy} 复制回复码</button>
                    <span class="muted-note">等待房主确认...</span>
                  </div>
                </div>
              </div>
            </div>
          `
              : ''
          }

          <div class="modal-actions">
            <button type="button" class="m3-btn m3-btn-outlined" id="btn-lan-back-choose">${ICONS.back} 返回</button>
          </div>
        `;
      }
    }

    return `
      <div class="modal-backdrop" id="lan-modal-backdrop">
        <div class="modal-card lan-modal-card">
          <div class="modal-header">
            <div class="modal-title">${ICONS.signal} 局域网联机</div>
            <button type="button" class="m3-icon-btn sm" id="btn-lan-x" title="关闭">${ICONS.close}</button>
          </div>
          ${
            this.statusMsg
              ? `<div class="status-banner ${this.statusType}">${escapeHtml(this.statusMsg)}</div>`
              : ''
          }
          ${body}
        </div>
      </div>
    `;
  }

  private renderScannerBoxHTML(): string {
    if (!this.scanningTarget) return '';
    return `
      <div style="display:flex;flex-direction:column;gap:8px;align-items:center;padding-top:6px">
        <div class="qr-scanner-wrap">
          <video id="lan-qr-video" muted playsinline></video>
          <div class="qr-scanner-frame"></div>
        </div>
        <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-stop-scan">停止扫码</button>
      </div>
    `;
  }

  public bindEvents(root: HTMLElement, rerender: () => void) {
    if (this.hostOfferCode) {
      const c = root.querySelector<HTMLCanvasElement>('#lan-offer-qr');
      if (c) renderQrToCanvas(c, this.hostOfferCode, 190);
    }
    if (this.guestAnswerCode) {
      const c = root.querySelector<HTMLCanvasElement>('#lan-answer-qr');
      if (c) renderQrToCanvas(c, this.guestAnswerCode, 190);
    }

    if (this.scanningTarget) {
      const video = root.querySelector<HTMLVideoElement>('#lan-qr-video');
      const target = this.scanningTarget;
      if (video) {
        this.scanner.start(
          video,
          (code) => {
            this.scanningTarget = null;
            if (target === 'host_answer') {
              this.hostAnswerInput = code;
              this.setNotice('已识别回复码，正在建立连接...', 'info');
              rerender();
              this.handleAcceptAnswer(rerender);
            } else {
              this.guestOfferInput = code;
              this.setNotice('已识别邀请码，正在生成回复码...', 'info');
              rerender();
              this.handleGenAnswer(rerender);
            }
          },
          (err) => {
            this.scanningTarget = null;
            this.setNotice(err, 'err');
            rerender();
          }
        );
      }
      const stopBtn = root.querySelector<HTMLButtonElement>('#btn-stop-scan');
      if (stopBtn) {
        stopBtn.onclick = () => {
          this.stopScanner();
          rerender();
        };
      }
    }

    const closeBtn = root.querySelector<HTMLButtonElement>('#btn-lan-x');
    if (closeBtn) {
      closeBtn.onclick = () => {
        this.stopScanner();
        this.bridge.onCloseModal();
      };
    }

    const backdrop = root.querySelector<HTMLElement>('#lan-modal-backdrop');
    if (backdrop) {
      backdrop.onclick = (e) => {
        if (e.target === backdrop) {
          this.stopScanner();
          this.bridge.onCloseModal();
        }
      };
    }

    const nickInp = root.querySelector<HTMLInputElement>('#lan-nick');
    if (nickInp) {
      nickInp.oninput = () => {
        this.nick = nickInp.value;
        saveNick(this.nick);
      };
    }
    const stunChk = root.querySelector<HTMLInputElement>('#lan-use-stun');
    if (stunChk) {
      stunChk.onchange = () => {
        this.useStun = stunChk.checked;
      };
    }
    const createBtn = root.querySelector<HTMLButtonElement>('#btn-lan-create');
    if (createBtn) {
      createBtn.onclick = () => {
        saveNick(this.nick);
        this.bridge.createHostSession(this.nick);
        this.mode = 'host';
        this.hostOfferCode = '';
        this.hostAnswerInput = '';
        this.setNotice('房间已创建，生成邀请码后即可邀请好友加入。', 'ok');
        rerender();
      };
    }
    const joinBtn = root.querySelector<HTMLButtonElement>('#btn-lan-join');
    if (joinBtn) {
      joinBtn.onclick = () => {
        saveNick(this.nick);
        this.mode = 'guest';
        this.guestOfferInput = '';
        this.guestAnswerCode = '';
        this.setNotice('请扫描或粘贴房主的邀请码。', 'info');
        rerender();
      };
    }

    const minBtn = root.querySelector<HTMLButtonElement>('#btn-lan-minimize');
    if (minBtn) {
      minBtn.onclick = () => {
        this.stopScanner();
        this.bridge.onCloseModal();
      };
    }
    root.querySelectorAll<HTMLButtonElement>('[data-set-team]').forEach((btn) => {
      btn.onclick = () => {
        const [mid, side] = btn.dataset.setTeam!.split(':');
        this.bridge.getSession()?.setMemberTeam(mid, side as 'home' | 'away');
      };
    });
    root.querySelectorAll<HTMLButtonElement>('[data-kick]').forEach((btn) => {
      btn.onclick = () => {
        this.bridge.getSession()?.kickGuest(btn.dataset.kick!);
      };
    });
    const genOfferBtn = root.querySelector<HTMLButtonElement>('#btn-gen-offer');
    if (genOfferBtn) {
      genOfferBtn.onclick = async () => {
        const sess = this.bridge.getSession();
        if (!sess || this.busy) return;
        this.busy = true;
        this.stopScanner();
        this.setNotice('正在收集局域网地址...', 'info');
        rerender();
        try {
          this.hostOfferCode = await sess.createInviteOffer(this.useStun);
          this.hostAnswerInput = '';
          this.setNotice('邀请码已生成。', 'ok');
        } catch (err) {
          this.setNotice(err instanceof Error ? err.message : String(err), 'err');
        } finally {
          this.busy = false;
          rerender();
        }
      };
    }
    const copyOfferBtn = root.querySelector<HTMLButtonElement>('#btn-copy-offer');
    if (copyOfferBtn) {
      copyOfferBtn.onclick = async () => {
        const ok = await copyText(this.hostOfferCode);
        this.setNotice(ok ? '已复制邀请码。' : '请手动选择文本框内容复制。', ok ? 'ok' : 'info');
        rerender();
      };
    }
    const taHostAns = root.querySelector<HTMLTextAreaElement>('#ta-host-answer');
    if (taHostAns) {
      taHostAns.oninput = () => {
        this.hostAnswerInput = taHostAns.value;
      };
    }
    const accBtn = root.querySelector<HTMLButtonElement>('#btn-accept-answer');
    if (accBtn) {
      accBtn.onclick = () => this.handleAcceptAnswer(rerender);
    }
    const scanAnsBtn = root.querySelector<HTMLButtonElement>('#btn-scan-answer');
    if (scanAnsBtn) {
      scanAnsBtn.onclick = () => {
        this.scanningTarget = 'host_answer';
        rerender();
      };
    }
    const fileAns = root.querySelector<HTMLInputElement>('#file-scan-answer');
    if (fileAns) {
      fileAns.onchange = async () => {
        const f = fileAns.files?.[0];
        if (!f) return;
        const text = await decodeQrFromImageFile(f);
        if (!text) {
          this.setNotice('未识别到有效二维码，请确认图片清晰完整。', 'err');
          rerender();
          return;
        }
        this.hostAnswerInput = text;
        this.setNotice('已识别回复码，正在连接...', 'info');
        rerender();
        this.handleAcceptAnswer(rerender);
      };
    }
    const kickoffBtn = root.querySelector<HTMLButtonElement>('#btn-lan-kickoff');
    if (kickoffBtn) {
      kickoffBtn.onclick = () => {
        this.stopScanner();
        this.bridge.onStartLanMatch();
      };
    }

    const taGuestOff = root.querySelector<HTMLTextAreaElement>('#ta-guest-offer');
    if (taGuestOff) {
      taGuestOff.oninput = () => {
        this.guestOfferInput = taGuestOff.value;
      };
    }
    const genAnsBtn = root.querySelector<HTMLButtonElement>('#btn-gen-answer');
    if (genAnsBtn) {
      genAnsBtn.onclick = () => this.handleGenAnswer(rerender);
    }
    const scanOffBtn = root.querySelector<HTMLButtonElement>('#btn-scan-offer');
    if (scanOffBtn) {
      scanOffBtn.onclick = () => {
        this.scanningTarget = 'guest_offer';
        rerender();
      };
    }
    const fileOff = root.querySelector<HTMLInputElement>('#file-scan-offer');
    if (fileOff) {
      fileOff.onchange = async () => {
        const f = fileOff.files?.[0];
        if (!f) return;
        const text = await decodeQrFromImageFile(f);
        if (!text) {
          this.setNotice('未识别到有效二维码，可改用粘贴连接码。', 'err');
          rerender();
          return;
        }
        this.guestOfferInput = text;
        this.setNotice('已识别邀请码，正在生成回复码...', 'info');
        rerender();
        this.handleGenAnswer(rerender);
      };
    }
    const copyAnsBtn = root.querySelector<HTMLButtonElement>('#btn-copy-answer');
    if (copyAnsBtn) {
      copyAnsBtn.onclick = async () => {
        const ok = await copyText(this.guestAnswerCode);
        this.setNotice(ok ? '已复制回复码。' : '请手动选择文本框内容复制。', ok ? 'ok' : 'info');
        rerender();
      };
    }
    const gHomeBtn = root.querySelector<HTMLButtonElement>('#btn-guest-home');
    if (gHomeBtn) {
      gHomeBtn.onclick = () => {
        const s = this.bridge.getSession();
        if (s) s.setMemberTeam(s.localId, 'home');
      };
    }
    const gAwayBtn = root.querySelector<HTMLButtonElement>('#btn-guest-away');
    if (gAwayBtn) {
      gAwayBtn.onclick = () => {
        const s = this.bridge.getSession();
        if (s) s.setMemberTeam(s.localId, 'away');
      };
    }
    const backChooseBtn = root.querySelector<HTMLButtonElement>('#btn-lan-back-choose');
    if (backChooseBtn) {
      backChooseBtn.onclick = () => {
        this.stopScanner();
        this.bridge.destroySession();
        this.mode = 'choose';
        this.guestOfferInput = '';
        this.guestAnswerCode = '';
        this.statusMsg = '';
        rerender();
      };
    }

    const closeRoomBtn = root.querySelector<HTMLButtonElement>('#btn-lan-close-room');
    if (closeRoomBtn) {
      closeRoomBtn.onclick = () => {
        this.stopScanner();
        this.bridge.destroySession();
        this.mode = 'choose';
        this.hostOfferCode = '';
        this.guestAnswerCode = '';
        this.setNotice('房间已关闭。', 'info');
        rerender();
      };
    }
  }

  private async handleAcceptAnswer(rerender: () => void) {
    const sess = this.bridge.getSession();
    if (!sess || this.busy) return;
    if (!this.hostAnswerInput.trim()) {
      this.setNotice('请先粘贴或扫描对方的回复码。', 'err');
      rerender();
      return;
    }
    this.busy = true;
    this.setNotice('正在建立连接...', 'info');
    rerender();
    try {
      await sess.acceptGuestAnswer(this.hostAnswerInput);
      this.hostOfferCode = '';
      this.hostAnswerInput = '';
      this.setNotice('握手已发送，等待通道连通（若超时请检查是否在同一网络）。', 'info');
    } catch (err) {
      this.setNotice(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      this.busy = false;
      rerender();
    }
  }

  private async handleGenAnswer(rerender: () => void) {
    if (this.busy) return;
    if (!this.guestOfferInput.trim()) {
      this.setNotice('请先粘贴或扫描房主邀请码。', 'err');
      rerender();
      return;
    }
    this.busy = true;
    this.stopScanner();
    this.setNotice('正在解析邀请码...', 'info');
    rerender();
    try {
      const sess = this.bridge.createGuestSession();
      this.mode = 'guest';
      this.guestAnswerCode = await sess.joinAsGuest(this.guestOfferInput, this.nick, this.useStun);
      this.mode = 'guest';
      this.setNotice('回复码已生成，交回房主确认即可完成连接。', 'ok');
    } catch (err) {
      this.mode = 'guest';
      this.setNotice(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      this.busy = false;
      rerender();
    }
  }
}

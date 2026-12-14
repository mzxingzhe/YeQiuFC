import { storageGet, storageSet } from '../data/storage';
import { InputSnapshot } from './input';
import { MatchState } from './types';
import { ICONS } from '../ui/icons';

export interface TapFeedback {
  worldX: number;
  worldY: number;
  timer: number;
  color: string;
}

type PadAction = 'pass_tackle' | 'shoot_switch' | 'lob_slide' | 'sprint' | 'skill_foul' | 'gk_rush';

const JOY_BASE_MAX_R = 58;
const JOY_DEADZONE = 0.12;
const TOUCH_SCALE_KEY = 'campus_fifa_touch_scale_v1';

export type TouchScalePref = 'auto' | 'large' | 'xlarge';

export function loadTouchScalePref(): TouchScalePref {
  const v = storageGet(TOUCH_SCALE_KEY);
  if (v === 'auto' || v === 'large' || v === 'xlarge') return v;
  return 'auto';
}

export function saveTouchScalePref(pref: TouchScalePref) {
  storageSet(TOUCH_SCALE_KEY, pref);
}

export function detectDefaultTouchMode(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  return coarse || hasTouch;
}

function computeAdaptiveTouchScale(vw: number, vh: number, pref: TouchScalePref): number {
  const shortSide = Math.min(vw, vh);
  // Smoothly scales up from compact phones (~360px -> 1.08) to large tablets (~800px+ -> 1.72+)
  const base = Math.max(1.0, Math.min(1.92, 1.0 + (shortSide - 330) * 0.00155));
  const mult = pref === 'xlarge' ? 1.3 : pref === 'large' ? 1.15 : 1.0;
  // Prevent controls from colliding with top HUD or center minimap on short/narrow screens
  const maxSafe = Math.min((vh * 0.64) / 222, (vw * 0.42) / 236);
  return Math.max(0.86, Math.min(2.15, Math.min(base * mult, maxSafe)));
}

/**
 * eFootball / PES Mobile style virtual touch controller:
 * - Left half: floating analog joystick (360° smooth vector)
 * - Right corner: context-aware Attack/Defense arc buttons with charge rings & stamina ring
 * - Center pitch tap: direct manual "point-and-kick" pass (or defender switch / penalty aim)
 */
export class TouchControlOverlay {
  private container: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private rootEl: HTMLDivElement | null = null;
  private joyZoneEl: HTMLDivElement | null = null;
  private joyBaseEl: HTMLDivElement | null = null;
  private joyKnobEl: HTMLDivElement | null = null;
  private btnEls = new Map<PadAction, HTMLButtonElement>();
  private staminaArcEl: SVGCircleElement | null = null;
  private chargeArcs = new Map<PadAction, SVGCircleElement>();
  private lastStaminaStep = -1;
  private lastStaminaColor = '';
  private lastChargeSteps = new Map<PadAction, number>();

  public enabled = false;
  public forceSprint = false;
  private uiScale = 1;
  private scalePref: TouchScalePref = loadTouchScalePref();
  private isAttacking = false;
  private isPenalty = false;
  private penaltyDefending = false;
  private isPickupMode = false;

  // Joystick state
  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private moveX = 0;
  private moveY = 0;

  // Pad button multi-touch tracking
  private heldByPointer = new Map<number, PadAction>();
  private activeButtons = new Set<PadAction>();
  private btnJustPressed = new Set<PadAction>();
  private btnJustReleased = new Set<PadAction>();

  // Pitch tap-to-pass / tap-to-switch state
  private tapPointerId: number | null = null;
  private tapHeld = false;
  private tapJustPressed = false;
  private tapJustReleased = false;
  private tapScreenX = 0;
  private tapScreenY = 0;
  private tapActive = false;

  // Recent visual ripple feedback on pitch
  public tapFeedback: TapFeedback | null = null;
  private pendingTapRipple = false;
  private pendingTapColor = '#4ade80';

  private boundCanvasDown = (e: PointerEvent) => this.onCanvasPointerDown(e);
  private boundCanvasMove = (e: PointerEvent) => this.onCanvasPointerMove(e);
  private boundCanvasUp = (e: PointerEvent) => this.onCanvasPointerUp(e);
  private boundWindowBlur = () => this.resetAll();
  private boundResize = () => this.updateLayoutScale();

  public setScalePref(pref: TouchScalePref) {
    this.scalePref = pref;
    saveTouchScalePref(pref);
    this.updateLayoutScale();
  }

  public setForceSprint(on: boolean) {
    this.forceSprint = on;
    const sprintBtn = this.btnEls.get('sprint');
    if (sprintBtn) {
      sprintBtn.classList.toggle('locked-sprint', on);
      const lbl = sprintBtn.querySelector('.pes-btn-label');
      const sub = sprintBtn.querySelector('.pes-btn-sub');
      if (lbl) lbl.textContent = on ? '强跑' : '冲刺';
      if (sub) sub.textContent = on ? 'LOCK' : 'DASH';
    }
  }

  public updateLayoutScale() {
    if (typeof window === 'undefined') return;
    this.uiScale = computeAdaptiveTouchScale(window.innerWidth, window.innerHeight, this.scalePref);
    if (this.rootEl) {
      this.rootEl.style.setProperty('--touch-scale', this.uiScale.toFixed(3));
    }
  }

  public mount(container: HTMLElement, canvas: HTMLCanvasElement, enabled: boolean) {
    this.unmount();
    this.container = container;
    this.canvas = canvas;
    this.enabled = enabled;

    const root = document.createElement('div');
    root.className = 'pes-touch-layer';
    root.style.display = enabled ? 'block' : 'none';
    root.innerHTML = `
      <div class="pes-joy-zone" id="pes-joy-zone">
        <div class="pes-joy-base" id="pes-joy-base">
          <div class="pes-joy-ring"></div>
          <div class="pes-joy-knob" id="pes-joy-knob"></div>
        </div>
        <div class="pes-tap-hint">点按球场可直接定向传球</div>
      </div>

      <div class="pes-pad" id="pes-pad">
        <button class="pes-btn pes-btn-mini pes-pos-skill" data-pad="skill_foul" type="button">
          <span class="pes-btn-icon">${ICONS.feint}</span>
          <span class="pes-btn-label">过人</span>
        </button>

        <button class="pes-btn pes-btn-mini pes-pos-gk" data-pad="gk_rush" type="button">
          <span class="pes-btn-icon">${ICONS.keeper}</span>
          <span class="pes-btn-label">出击</span>
        </button>

        <button class="pes-btn pes-btn-med pes-pos-lob" data-pad="lob_slide" type="button">
          <svg class="pes-ring-svg" viewBox="0 0 80 80">
            <circle class="pes-ring-bg" cx="40" cy="40" r="36" />
            <circle class="pes-ring-fill" data-ring="lob_slide" cx="40" cy="40" r="36" />
          </svg>
          <span class="pes-btn-label">高球</span>
          <span class="pes-btn-sub">LOB</span>
        </button>

        <button class="pes-btn pes-btn-lg pes-pos-shoot" data-pad="shoot_switch" type="button">
          <svg class="pes-ring-svg" viewBox="0 0 80 80">
            <circle class="pes-ring-bg" cx="40" cy="40" r="36" />
            <circle class="pes-ring-fill" data-ring="shoot_switch" cx="40" cy="40" r="36" />
          </svg>
          <span class="pes-btn-label">射门</span>
          <span class="pes-btn-sub">SHOOT</span>
        </button>

        <button class="pes-btn pes-btn-lg pes-pos-pass" data-pad="pass_tackle" type="button">
          <svg class="pes-ring-svg" viewBox="0 0 80 80">
            <circle class="pes-ring-bg" cx="40" cy="40" r="36" />
            <circle class="pes-ring-fill" data-ring="pass_tackle" cx="40" cy="40" r="36" />
          </svg>
          <span class="pes-btn-label">传球</span>
          <span class="pes-btn-sub">PASS</span>
        </button>

        <button class="pes-btn pes-btn-sprint pes-pos-sprint" data-pad="sprint" type="button">
          <svg class="pes-ring-svg" viewBox="0 0 80 80">
            <circle class="pes-ring-bg" cx="40" cy="40" r="36" />
            <circle class="pes-ring-fill pes-stamina-ring" id="pes-stamina-arc" cx="40" cy="40" r="36" />
          </svg>
          <span class="pes-btn-label">冲刺</span>
          <span class="pes-btn-sub">DASH</span>
        </button>
      </div>
    `;

    container.appendChild(root);
    this.rootEl = root;
    this.joyZoneEl = root.querySelector('#pes-joy-zone');
    this.joyBaseEl = root.querySelector('#pes-joy-base');
    this.joyKnobEl = root.querySelector('#pes-joy-knob');
    this.staminaArcEl = root.querySelector('#pes-stamina-arc');

    this.btnEls.clear();
    this.chargeArcs.clear();
    root.querySelectorAll<HTMLButtonElement>('[data-pad]').forEach((btn) => {
      const action = btn.dataset.pad as PadAction;
      this.btnEls.set(action, btn);
      const ring = btn.querySelector<SVGCircleElement>(`[data-ring="${action}"]`);
      if (ring) this.chargeArcs.set(action, ring);

      btn.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        this.pressPadButton(e.pointerId, action);
      });
      const release = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.releasePadButton(e.pointerId);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });

    if (this.joyZoneEl) {
      this.joyZoneEl.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        if (this.joyPointerId !== null) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          this.joyZoneEl!.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        this.joyPointerId = e.pointerId;
        const rect = this.joyZoneEl!.getBoundingClientRect();
        const edgePad = Math.round(68 * this.uiScale);
        const localX = Math.max(edgePad, Math.min(rect.width - edgePad, e.clientX - rect.left));
        const localY = Math.max(edgePad, Math.min(rect.height - edgePad, e.clientY - rect.top));
        this.joyOriginX = rect.left + localX;
        this.joyOriginY = rect.top + localY;
        if (this.joyBaseEl) {
          this.joyBaseEl.classList.add('active');
          this.joyBaseEl.style.left = `${localX}px`;
          this.joyBaseEl.style.top = `${localY}px`;
          this.joyBaseEl.style.bottom = 'auto';
        }
        this.updateJoyOffset(e.clientX, e.clientY);
      });

      this.joyZoneEl.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.joyPointerId) return;
        e.preventDefault();
        this.updateJoyOffset(e.clientX, e.clientY);
      });

      const endJoy = (e: PointerEvent) => {
        if (e.pointerId !== this.joyPointerId) return;
        e.preventDefault();
        this.resetJoystick();
      };
      this.joyZoneEl.addEventListener('pointerup', endJoy);
      this.joyZoneEl.addEventListener('pointercancel', endJoy);
    }

    canvas.addEventListener('pointerdown', this.boundCanvasDown);
    window.addEventListener('pointermove', this.boundCanvasMove);
    window.addEventListener('pointerup', this.boundCanvasUp);
    window.addEventListener('pointercancel', this.boundCanvasUp);
    window.addEventListener('blur', this.boundWindowBlur);
    window.addEventListener('resize', this.boundResize);
    window.addEventListener('orientationchange', this.boundResize);

    this.updateLayoutScale();
    this.setForceSprint(this.forceSprint);
    this.applyContextLabels(true);
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (this.rootEl) {
      this.rootEl.style.display = enabled ? 'block' : 'none';
    }
    if (!enabled) {
      this.resetAll();
    }
  }

  public unmount() {
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this.boundCanvasDown);
    }
    window.removeEventListener('pointermove', this.boundCanvasMove);
    window.removeEventListener('pointerup', this.boundCanvasUp);
    window.removeEventListener('pointercancel', this.boundCanvasUp);
    window.removeEventListener('blur', this.boundWindowBlur);
    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('orientationchange', this.boundResize);
    if (this.rootEl && this.rootEl.parentElement) {
      this.rootEl.parentElement.removeChild(this.rootEl);
    }
    this.rootEl = null;
    this.container = null;
    this.canvas = null;
    this.staminaArcEl = null;
    this.btnEls.clear();
    this.chargeArcs.clear();
    this.lastStaminaStep = -1;
    this.lastStaminaColor = '';
    this.lastChargeSteps.clear();
    this.resetAll();
  }

  private resetAll() {
    this.resetJoystick();
    this.heldByPointer.clear();
    this.activeButtons.clear();
    this.btnJustPressed.clear();
    this.btnJustReleased.clear();
    this.tapPointerId = null;
    this.tapHeld = false;
    this.tapJustPressed = false;
    this.tapJustReleased = false;
    this.tapActive = false;
    this.btnEls.forEach((b) => b.classList.remove('pressed'));
  }

  private resetJoystick() {
    this.joyPointerId = null;
    this.moveX = 0;
    this.moveY = 0;
    if (this.joyBaseEl) {
      this.joyBaseEl.classList.remove('active');
      this.joyBaseEl.style.left = '';
      this.joyBaseEl.style.top = '';
      this.joyBaseEl.style.bottom = '';
    }
    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = 'translate(-50%, -50%)';
    }
  }

  private updateJoyOffset(clientX: number, clientY: number) {
    const dx = clientX - this.joyOriginX;
    const dy = clientY - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const maxR = Math.max(44, JOY_BASE_MAX_R * this.uiScale);
    const clamped = Math.min(dist, maxR);
    const nx = dist > 0.001 ? dx / dist : 0;
    const ny = dist > 0.001 ? dy / dist : 0;

    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = `translate(calc(-50% + ${nx * clamped}px), calc(-50% + ${ny * clamped}px))`;
    }

    const ratio = clamped / maxR;
    if (ratio < JOY_DEADZONE) {
      this.moveX = 0;
      this.moveY = 0;
    } else {
      const scaled = (ratio - JOY_DEADZONE) / (1 - JOY_DEADZONE);
      this.moveX = nx * scaled;
      this.moveY = ny * scaled;
    }
  }

  private vibrate(ms = 10) {
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(ms);
      }
    } catch {
      // ignore
    }
  }

  private pressPadButton(pointerId: number, action: PadAction) {
    this.heldByPointer.set(pointerId, action);
    if (!this.activeButtons.has(action)) {
      this.activeButtons.add(action);
      this.btnJustPressed.add(action);
      this.vibrate(action === 'shoot_switch' ? 16 : 10);
    }
    this.btnEls.get(action)?.classList.add('pressed');
  }

  private releasePadButton(pointerId: number) {
    const action = this.heldByPointer.get(pointerId);
    if (!action) return;
    this.heldByPointer.delete(pointerId);

    // Check if another finger still holds the same action
    let stillHeld = false;
    for (const a of this.heldByPointer.values()) {
      if (a === action) {
        stillHeld = true;
        break;
      }
    }
    if (!stillHeld && this.activeButtons.has(action)) {
      this.activeButtons.delete(action);
      this.btnJustReleased.add(action);
      this.btnEls.get(action)?.classList.remove('pressed');
    }
  }

  private onCanvasPointerDown(e: PointerEvent) {
    if (!this.enabled || !this.canvas) return;
    // Only handle touch/pen or primary mouse click when in touch-test mode on canvas center
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.tapPointerId !== null) return;
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // Ignore clicks near the top HUD strip
    if (sy < 54) return;

    e.preventDefault();
    this.tapPointerId = e.pointerId;
    this.tapScreenX = sx;
    this.tapScreenY = sy;
    this.tapActive = true;
    this.tapHeld = true;
    this.tapJustPressed = true;
    this.pendingTapRipple = true;
    this.pendingTapColor = this.isPenalty
      ? '#ef4444'
      : this.isAttacking
      ? '#4ade80'
      : '#38bdf8';
    this.vibrate(8);
  }

  private onCanvasPointerMove(e: PointerEvent) {
    if (!this.enabled || !this.canvas) return;
    if (e.pointerId !== this.tapPointerId) return;
    const rect = this.canvas.getBoundingClientRect();
    this.tapScreenX = e.clientX - rect.left;
    this.tapScreenY = e.clientY - rect.top;
  }

  private onCanvasPointerUp(e: PointerEvent) {
    if (e.pointerId !== this.tapPointerId) return;
    this.tapPointerId = null;
    if (this.tapHeld) {
      this.tapHeld = false;
      this.tapJustReleased = true;
    }
  }

  /** Sync button labels, attack/defense mode, stamina ring, and charge rings with match state */
  public syncState(state: MatchState, dt: number) {
    if (this.tapFeedback) {
      this.tapFeedback.timer -= dt;
      if (this.tapFeedback.timer <= 0) {
        this.tapFeedback = null;
      }
    }
    if (!this.enabled || !this.rootEl) return;

    const controlled = state.players.find((p) => p.id === state.controlledPlayerId) ?? null;
    const attacking = Boolean(controlled && controlled.hasBall);
    const inPenalty = state.phase === 'penalty' && state.penalty !== null;
    const penDefending = Boolean(
      inPenalty && state.penalty && state.penalty.gkCtrlId === state.localCtrlId
    );

    const pickupMode = Boolean(state.config.pickup?.enabled);
    if (
      attacking !== this.isAttacking ||
      inPenalty !== this.isPenalty ||
      penDefending !== this.penaltyDefending ||
      pickupMode !== this.isPickupMode
    ) {
      this.isAttacking = attacking;
      this.isPenalty = inPenalty;
      this.penaltyDefending = penDefending;
      this.isPickupMode = pickupMode;
      this.applyContextLabels(false);
    }

    // Update stamina SVG ring around Sprint button (dirty-checked so idle frames touch 0 DOM styles)
    const circ = 2 * Math.PI * 36;
    if (this.staminaArcEl && controlled) {
      const staminaStep = Math.round(Math.max(0, Math.min(100, controlled.stamina)));
      const staminaColor =
        staminaStep > 50 ? '#22c55e' : staminaStep > 25 ? '#f59e0b' : '#ef4444';
      if (staminaStep !== this.lastStaminaStep) {
        if (this.lastStaminaStep === -1) {
          this.staminaArcEl.style.strokeDasharray = `${circ}`;
        }
        this.lastStaminaStep = staminaStep;
        this.staminaArcEl.style.strokeDashoffset = `${circ * (1 - staminaStep / 100)}`;
      }
      if (staminaColor !== this.lastStaminaColor) {
        this.lastStaminaColor = staminaColor;
        this.staminaArcEl.style.stroke = staminaColor;
      }
    }

    // Update charge rings on Pass / Lob / Shoot (dirty-checked; 0 DOM mutations when not charging)
    const setRing = (action: PadAction, pct: number, color: string) => {
      const el = this.chargeArcs.get(action);
      if (!el) return;
      const step = pct <= 0 ? 0 : Math.min(40, Math.max(1, Math.round(pct * 40)));
      const prev = this.lastChargeSteps.get(action);
      if (prev === step) return;
      if (prev === undefined) {
        el.style.strokeDasharray = `${circ}`;
        el.style.stroke = color;
      }
      this.lastChargeSteps.set(action, step);
      el.style.strokeDashoffset = `${circ * (1 - step / 40)}`;
    };

    const ca = state.chargeAction;
    const cp = state.chargePower;
    setRing('pass_tackle', ca === 'pass' ? cp : 0, '#4ade80');
    setRing('lob_slide', ca === 'lob' ? cp : 0, '#fbbf24');
    setRing('shoot_switch', ca === 'shoot' ? cp : 0, '#ef4444');
  }

  private applyContextLabels(force: boolean) {
    if (!this.rootEl) return;
    this.rootEl.classList.toggle('mode-attack', this.isAttacking && !this.isPenalty);
    this.rootEl.classList.toggle('mode-defense', !this.isAttacking && !this.isPenalty);

    const setBtn = (action: PadAction, label: string, sub?: string, iconHtml?: string) => {
      const btn = this.btnEls.get(action);
      if (!btn) return;
      const lbl = btn.querySelector('.pes-btn-label');
      if (lbl) lbl.textContent = label;
      const s = btn.querySelector('.pes-btn-sub');
      if (s && sub !== undefined) s.textContent = sub;
      const ic = btn.querySelector('.pes-btn-icon');
      if (ic && iconHtml !== undefined) ic.innerHTML = iconHtml;
    };

    if (this.isPenalty) {
      if (this.penaltyDefending) {
        setBtn('pass_tackle', '扑中路', 'STAY');
        setBtn('shoot_switch', '推摇杆', 'DIVE');
        setBtn('lob_slide', '扑左上', 'UP');
        setBtn('skill_foul', '扑右下', undefined, ICONS.keeper);
      } else {
        setBtn('pass_tackle', '推射', 'PLACE');
        setBtn('shoot_switch', '主罚', 'SHOOT');
        setBtn('lob_slide', '勺子', 'CHIP');
        setBtn('skill_foul', '点球', undefined, ICONS.target);
      }
      return;
    }

    if (this.isAttacking) {
      setBtn('pass_tackle', '传球', 'PASS');
      setBtn('shoot_switch', '射门', 'SHOOT');
      setBtn('lob_slide', '高球', 'LOB');
      setBtn('skill_foul', '过人', undefined, ICONS.feint);
      setBtn('gk_rush', '出击', undefined, ICONS.keeper);
      this.btnEls.get('gk_rush')?.classList.add('dimmed');
    } else {
      setBtn('pass_tackle', '抢断', 'PRESS');
      setBtn('shoot_switch', this.isPickupMode ? '要球' : '切人', this.isPickupMode ? 'CALL' : 'SWITCH');
      setBtn('lob_slide', '滑铲', 'SLIDE');
      setBtn('skill_foul', '犯规', undefined, ICONS.foul);
      setBtn('gk_rush', '出击', undefined, ICONS.keeper);
      this.btnEls.get('gk_rush')?.classList.remove('dimmed');
    }
    void force;
  }

  /**
   * Merge touch controller inputs onto the keyboard/mouse InputSnapshot.
   * Preserves PC keyboard/mouse completely when touch overlay is inactive or unused.
   */
  public mergeInto(
    snap: InputSnapshot,
    screenToWorld: (sx: number, sy: number) => { x: number; y: number }
  ): InputSnapshot {
    if (!this.enabled) return snap;

    // 1. Joystick analog movement overrides keyboard when pushed
    if (Math.hypot(this.moveX, this.moveY) > 0.01) {
      snap.moveX = this.moveX;
      snap.moveY = this.moveY;
    }

    // 2. Sprint / Force Sprint & GK Rush
    if (this.activeButtons.has('sprint') || this.forceSprint) {
      snap.sprint = true;
    }
    if (this.forceSprint) {
      snap.forceSprint = true;
    }
    if (this.activeButtons.has('gk_rush')) {
      snap.gkRush = true;
    }

    // 3. Direct pitch tap = pure manual point-and-kick pass / defender switch / penalty aim!
    if (this.tapActive && (this.tapHeld || this.tapJustPressed || this.tapJustReleased)) {
      const world = screenToWorld(this.tapScreenX, this.tapScreenY);
      snap.mouseScreenX = this.tapScreenX;
      snap.mouseScreenY = this.tapScreenY;
      snap.mouseWorldX = world.x;
      snap.mouseWorldY = world.y;
      snap.mouseActive = true;
      snap.touchAssist = false;
      if (this.pendingTapRipple) {
        this.tapFeedback = {
          worldX: world.x,
          worldY: world.y,
          timer: 0.45,
          color: this.pendingTapColor,
        };
        this.pendingTapRipple = false;
      }

      if (this.isPenalty && !this.penaltyDefending) {
        if (this.tapJustReleased || this.tapJustPressed) {
          snap.shootJustPressed = true;
          snap.shootReleased = true;
        }
      } else if (!this.isPenalty) {
        if (this.tapHeld) snap.passHeld = true;
        if (this.tapJustPressed) snap.passJustPressed = true;
        if (this.tapJustReleased) {
          snap.passReleased = true;
          this.tapActive = false;
        }
      }
      this.tapJustPressed = false;
      this.tapJustReleased = false;
      this.btnJustPressed.clear();
      this.btnJustReleased.clear();
      return snap;
    }

    // 4. Right-hand PES contextual buttons (assisted joystick-cone aiming!)
    const padAny =
      this.activeButtons.size > 0 ||
      this.btnJustPressed.size > 0 ||
      this.btnJustReleased.size > 0;

    if (padAny) {
      snap.mouseActive = false;
      snap.touchAssist = true;
    }

    if (this.isPenalty) {
      // Penalty shortcuts
      if (this.penaltyDefending) {
        if (this.activeButtons.has('lob_slide')) snap.moveY = -0.9;
        else if (this.activeButtons.has('skill_foul')) snap.moveY = 0.9;
        else if (this.activeButtons.has('pass_tackle')) snap.moveY = 0;
      } else {
        if (
          this.btnJustPressed.has('shoot_switch') ||
          this.btnJustPressed.has('pass_tackle') ||
          this.btnJustPressed.has('lob_slide')
        ) {
          snap.shootJustPressed = true;
        }
      }
    } else if (this.isAttacking) {
      // ATTACK MODE:
      // pass_tackle -> Ground Pass (hold to charge)
      // lob_slide   -> High Ball Lob (hold to charge, highBallMod = true)
      // shoot_switch-> Shoot (hold to charge)
      // skill_foul  -> Skill Burst (Q)
      if (this.activeButtons.has('lob_slide')) {
        snap.highBallMod = true;
        snap.passHeld = true;
      }
      if (this.btnJustPressed.has('lob_slide')) {
        snap.highBallMod = true;
        snap.passJustPressed = true;
      }
      if (this.btnJustReleased.has('lob_slide')) {
        snap.highBallMod = true;
        snap.passReleased = true;
      }

      if (this.activeButtons.has('pass_tackle')) snap.passHeld = true;
      if (this.btnJustPressed.has('pass_tackle')) snap.passJustPressed = true;
      if (this.btnJustReleased.has('pass_tackle')) snap.passReleased = true;

      if (this.activeButtons.has('shoot_switch')) snap.shootHeld = true;
      if (this.btnJustPressed.has('shoot_switch')) snap.shootJustPressed = true;
      if (this.btnJustReleased.has('shoot_switch')) snap.shootReleased = true;

      if (this.btnJustPressed.has('skill_foul')) snap.skillPressed = true;
    } else {
      // DEFENSE MODE (PES Mobile mapping!):
      // pass_tackle  -> Standing Tackle / Press (engine uses shootJustPressed when defending!)
      // shoot_switch -> Switch Defender (engine uses passJustPressed when defending!)
      // lob_slide    -> Slide Tackle (engine uses skillPressed!)
      // skill_foul   -> Tactical Foul (C key -> foulPressed!)
      if (this.btnJustPressed.has('pass_tackle')) snap.shootJustPressed = true;
      if (this.btnJustPressed.has('shoot_switch')) snap.passJustPressed = true;
      if (this.btnJustPressed.has('lob_slide')) snap.skillPressed = true;
      if (this.btnJustPressed.has('skill_foul')) snap.foulPressed = true;
    }

    this.tapJustPressed = false;
    this.tapJustReleased = false;
    this.btnJustPressed.clear();
    this.btnJustReleased.clear();
    return snap;
  }
}

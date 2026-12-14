export interface InputSnapshot {
  moveX: number;
  moveY: number;
  sprint: boolean;
  forceSprint?: boolean;
  toggleForceSprintPressed?: boolean;
  // Mouse screen coordinates relative to canvas CSS pixels + pitch world coords (filled by app)
  mouseScreenX: number;
  mouseScreenY: number;
  mouseWorldX: number;
  mouseWorldY: number;
  mouseActive: boolean;

  // Space modifier: hold Space + Left Click to kick a High Ball (高空球) toward cursor!
  highBallMod: boolean;

  // F key: Hold to rush your Goalkeeper out (门将出击)!
  gkRush: boolean;

  // Left Click: Manual point-and-kick ground pass (or High Ball if holding Space) / Switch player when defending
  passHeld: boolean;
  passJustPressed: boolean;
  passReleased: boolean;

  // Right Click: Shoot when holding ball / Standing tackle when defending
  shootHeld: boolean;
  shootJustPressed: boolean;
  shootReleased: boolean;

  // Q or Middle Mouse (1): Skill burst when holding ball / Slide tackle when defending
  skillPressed: boolean;

  // C key: Deliberate tactical foul (主动犯规键) when defending!
  foulPressed: boolean;

  // P / Esc: Pause
  pausePressed: boolean;

  // Tab: Cycle free-kick / set-piece / throw-in taker
  cycleTakerPressed?: boolean;

  // T: Toggle live tactics & formation panel
  toggleTacticsPressed?: boolean;

  // 1 / 2 / 3: Instant off-ball teammate run commands (前插 / 接应 / 套边)
  quickRunCmd?: 'make_run' | 'come_short' | 'wing_overlap' | null;

  // Touch-pad assisted cone pass / shoot flag (false for PC mouse & direct pitch tap)
  touchAssist?: boolean;
}

export class InputManager {
  private keys = new Set<string>();
  private justPressed = new Set<string>();
  private justReleased = new Set<string>();

  private mouseButtons = new Set<number>();
  private mouseJustPressed = new Set<number>();
  private mouseJustReleased = new Set<number>();
  private mouseX = 0;
  private mouseY = 0;
  private mouseActive = false;
  private canvasEl: HTMLCanvasElement | null = null;
  public mouseEnabled = true;

  private onKeyDown = (e: KeyboardEvent) => {
    const code = e.code;
    const isCtrlHazard =
      e.ctrlKey &&
      [
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        'KeyR',
        'KeyF',
        'KeyQ',
        'KeyC',
        'KeyP',
        'Space',
      ].includes(code);
    if (
      this.canvasEl &&
      (code === 'Space' || code === 'Tab' || code.startsWith('Arrow') || isCtrlHazard)
    ) {
      e.preventDefault();
    }
    if (!this.keys.has(code)) {
      this.justPressed.add(code);
    }
    this.keys.add(code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const code = e.code;
    if (this.keys.has(code)) {
      this.justReleased.add(code);
    }
    this.keys.delete(code);
  };

  private onMouseMove = (e: MouseEvent) => {
    if (!this.canvasEl || !this.mouseEnabled) return;
    const rect = this.canvasEl.getBoundingClientRect();
    this.mouseX = e.clientX - rect.left;
    this.mouseY = e.clientY - rect.top;
    this.mouseActive = true;
  };

  private onMouseDown = (e: MouseEvent) => {
    if (!this.canvasEl || !this.mouseEnabled || e.target !== this.canvasEl) return;
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
    }
    const rect = this.canvasEl.getBoundingClientRect();
    this.mouseX = e.clientX - rect.left;
    this.mouseY = e.clientY - rect.top;
    this.mouseActive = true;

    if (!this.mouseButtons.has(e.button)) {
      this.mouseJustPressed.add(e.button);
    }
    this.mouseButtons.add(e.button);
  };

  private onMouseUp = (e: MouseEvent) => {
    if (this.mouseButtons.has(e.button)) {
      this.mouseJustReleased.add(e.button);
    }
    this.mouseButtons.delete(e.button);
  };

  private onContextMenu = (e: MouseEvent) => {
    if (this.canvasEl && e.target === this.canvasEl) {
      e.preventDefault();
    }
  };

  private onBlur = () => {
    this.keys.clear();
    this.justPressed.clear();
    this.justReleased.clear();
    this.mouseButtons.clear();
    this.mouseJustPressed.clear();
    this.mouseJustReleased.clear();
  };

  public attach() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('blur', this.onBlur);
  }

  public bindCanvas(canvas: HTMLCanvasElement | null) {
    this.canvasEl = canvas;
    this.mouseButtons.clear();
    this.mouseJustPressed.clear();
    this.mouseJustReleased.clear();
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      this.mouseX = rect.width / 2;
      this.mouseY = rect.height / 2;
    }
  }

  public detach() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('blur', this.onBlur);
  }

  public poll(): InputSnapshot {
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');

    let moveX = (right ? 1 : 0) - (left ? 1 : 0);
    let moveY = (down ? 1 : 0) - (up ? 1 : 0);
    const len = Math.hypot(moveX, moveY);
    if (len > 0) {
      moveX /= len;
      moveY /= len;
    }

    // Shift = Sprint
    const sprint =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight');

    // Space = High Ball modifier (hold Space + Left Click -> High Ball!)
    const highBallMod = this.keys.has('Space');

    // F = Hold to rush Goalkeeper out (门将出击)
    const gkRush = this.keys.has('KeyF');

    // Left Mouse (0) -> Point-and-kick ground pass (or High Ball with Space) / Switch when defending
    const passHeld = this.mouseButtons.has(0);
    const passJustPressed = this.mouseJustPressed.has(0);
    const passReleased = this.mouseJustReleased.has(0);

    // Right Mouse (2) -> Shoot / Standing Tackle
    const shootHeld = this.mouseButtons.has(2);
    const shootJustPressed = this.mouseJustPressed.has(2);
    const shootReleased = this.mouseJustReleased.has(2);

    // Q or Middle Mouse (1) -> Skill Burst / Slide Tackle
    const skillPressed = this.justPressed.has('KeyQ') || this.mouseJustPressed.has(1);

    // C -> Tactical Foul (主动犯规)
    const foulPressed = this.justPressed.has('KeyC');

    // E -> Toggle Force Sprint (强制疾跑开关)
    const toggleForceSprintPressed = this.justPressed.has('KeyE');

    // T -> Toggle In-Match Tactics Panel (局内阵型与战术面板)
    const toggleTacticsPressed = this.justPressed.has('KeyT');

    // 1 / 2 / 3 -> Quick teammate off-ball run commands
    const quickRunCmd = this.justPressed.has('Digit1')
      ? ('make_run' as const)
      : this.justPressed.has('Digit2')
      ? ('come_short' as const)
      : this.justPressed.has('Digit3')
      ? ('wing_overlap' as const)
      : null;

    const snapshot: InputSnapshot = {
      moveX,
      moveY,
      sprint,
      forceSprint: false,
      toggleForceSprintPressed,
      mouseScreenX: this.mouseX,
      mouseScreenY: this.mouseY,
      mouseWorldX: 0,
      mouseWorldY: 0,
      mouseActive: this.mouseActive,
      highBallMod,
      gkRush,
      passHeld,
      passJustPressed,
      passReleased,
      shootHeld,
      shootJustPressed,
      shootReleased,
      skillPressed,
      foulPressed,
      pausePressed: this.justPressed.has('Escape') || this.justPressed.has('KeyP'),
      cycleTakerPressed: this.justPressed.has('Tab'),
      toggleTacticsPressed,
      quickRunCmd,
    };

    this.justPressed.clear();
    this.justReleased.clear();
    this.mouseJustPressed.clear();
    this.mouseJustReleased.clear();
    return snapshot;
  }
}

// Unity's default "Mouse X/Y" axis sensitivity; the game's MouseLook multiplies it by 15 (yaw) and 10 (pitch).
const MOUSE_SENSITIVITY = 0.1;
const AXES: Record<string, { pos: string[]; neg: string[] }> = {
  Horizontal: { pos: ['KeyD', 'ArrowRight'], neg: ['KeyA', 'ArrowLeft'] },
  Vertical: { pos: ['KeyW', 'ArrowUp'], neg: ['KeyS', 'ArrowDown'] },
};

/**
 * Unity numbers mouse buttons 0 left, 1 right, 2 middle; the DOM uses 0 left, 1 middle, 2 right.
 * Ctrl+click and Option+click count as a right click, for trackpads.
 */
function unityButton(e: MouseEvent): number {
  if (e.button === 0 && (e.ctrlKey || e.altKey)) return 1;
  return [0, 2, 1][e.button] ?? e.button;
}

/**
 * Unity-style input, sampled once per fixed game tick.
 */
export class Input {
  private held = new Set<string>();
  private pendingDown = new Set<string>();
  private down = new Set<string>();
  private buttons = new Set<number>();
  private pendingButtons = new Set<number>();
  private buttonsDown = new Set<number>();
  private pendingDelta = { x: 0, y: 0 };
  private delta = { x: 0, y: 0 };
  private axes: Record<string, number> = { Horizontal: 0, Vertical: 0 };
  /**
   * Player setting on top of the original sensitivity, which is far too fast for today's mice.
   */
  mouseScale = 0.2;
  /**
   * Analog stick from the touch controls (x: Horizontal, y: Vertical), or null when not touched.
   */
  stick: { x: number; y: number } | null = null;
  private pendingLook = { x: 0, y: 0 };
  private look = { x: 0, y: 0 };
  /**
   * Phones send emulated mouse events after touches; ignore mouse input shortly after a touch.
   */
  lastTouch = -1e9;

  constructor(private element: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!this.held.has(e.code)) this.pendingDown.add(e.code);
      this.held.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => {
      this.held.clear();
      this.buttons.clear();
    });
    // Which Unity button each DOM button press became, so the release matches it.
    const pressed = new Map<number, number>();
    element.addEventListener('mousedown', (e) => {
      if (this.touchRecently()) return;
      const button = unityButton(e);
      pressed.set(e.button, button);
      this.pendingButtons.add(button);
      this.buttons.add(button);
    });
    window.addEventListener('mouseup', (e) => {
      this.buttons.delete(pressed.get(e.button) ?? unityButton(e));
      pressed.delete(e.button);
    });
    element.addEventListener('contextmenu', (e) => e.preventDefault());
    // Chrome reports one bogus jump right after the pointer gets locked or unlocked.
    let skip = false;
    document.addEventListener('pointerlockchange', () => (skip = true));
    window.addEventListener('mousemove', (e) => {
      if (this.touchRecently()) return;
      if (skip || Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) {
        skip = false;
        return;
      }
      this.injectMouseDelta(e.movementX, e.movementY);
    });
  }

  /**
   * Add a raw mouse movement in pixels (also used by the autopilot).
   */
  injectMouseDelta(dx: number, dy: number): void {
    this.pendingDelta.x += dx;
    this.pendingDelta.y += dy;
  }

  private touchRecently(): boolean {
    return performance.now() - this.lastTouch < 1000;
  }

  /**
   * Turn the view from a touch drag, in Unity "Mouse X/Y" axis units.
   */
  injectLook(x: number, y: number): void {
    this.pendingLook.x += x;
    this.pendingLook.y += y;
  }

  /**
   * Press or release a key from code (autopilot).
   */
  setKey(code: string, down: boolean): void {
    if (down && !this.held.has(code)) this.pendingDown.add(code);
    if (down) this.held.add(code);
    else this.held.delete(code);
  }

  /**
   * A full mouse click from code (autopilot).
   */
  click(button: number): void {
    this.pendingButtons.add(button);
  }

  beginTick(dt: number): void {
    this.down = this.pendingDown;
    this.pendingDown = new Set();
    this.buttonsDown = this.pendingButtons;
    this.pendingButtons = new Set();
    this.delta = this.pendingDelta;
    this.pendingDelta = { x: 0, y: 0 };
    this.look = this.pendingLook;
    this.pendingLook = { x: 0, y: 0 };
    // Unity's default axes: gravity 3, sensitivity 3, snap.
    for (const [name, keys] of Object.entries(AXES)) {
      const target = (keys.pos.some((k) => this.held.has(k)) ? 1 : 0) - (keys.neg.some((k) => this.held.has(k)) ? 1 : 0);
      let v = this.axes[name];
      if (target !== 0 && Math.sign(v) === -target) v = 0;
      if (target === 0) v = Math.sign(v) * Math.max(0, Math.abs(v) - 3 * dt);
      else v = Math.max(-1, Math.min(1, v + target * 3 * dt));
      this.axes[name] = v;
    }
  }

  /**
   * A key pressed and released between two ticks still counts as held for one tick.
   */
  getKey(code: string): boolean {
    return this.held.has(code) || this.down.has(code);
  }

  getKeyDown(code: string): boolean {
    return this.down.has(code);
  }

  get anyKey(): boolean {
    return this.held.size > 0 || this.buttons.size > 0 || this.down.size > 0 || this.buttonsDown.size > 0;
  }

  getMouseButton(button: number): boolean {
    return this.buttons.has(button) || this.buttonsDown.has(button);
  }

  getMouseButtonDown(button: number): boolean {
    return this.buttonsDown.has(button);
  }

  getButton(name: string): boolean {
    return name === 'Jump' ? this.getKey('Space') : false;
  }

  getAxis(name: string): number {
    if (name === 'Mouse X') return this.delta.x * MOUSE_SENSITIVITY * this.mouseScale + this.look.x;
    if (name === 'Mouse Y') return -this.delta.y * MOUSE_SENSITIVITY * this.mouseScale + this.look.y;
    if (this.stick && name === 'Horizontal') return this.stick.x;
    if (this.stick && name === 'Vertical') return this.stick.y;
    return this.axes[name] ?? 0;
  }

  /**
   * Pointer lock is a mouse feature; on touch screens it would freeze the touch coordinates.
   */
  allowPointerLock = true;

  set lockCursor(lock: boolean) {
    if (!this.allowPointerLock) return;
    if (lock && document.pointerLockElement !== this.element) {
      this.element.requestPointerLock?.()?.catch?.(() => {});
    } else if (!lock && document.pointerLockElement) document.exitPointerLock();
  }
}

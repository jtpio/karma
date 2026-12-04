import type { Game } from './engine/game';
import { MoneyCounter, State } from './scripts/MoneyCounter';

const STICK_RADIUS = 56;
const DEAD_ZONE = 0.12;
// Degrees of turn per pixel of drag at the default sensitivity.
const YAW_PER_PX = 0.3;
const PITCH_PER_PX = 0.2;

/**
 * On-screen controls for phones and tablets: a movement stick on the left, drag to look on the right,
 * and buttons for the mouse clicks and the jump key. They feed the same Input as the keyboard and mouse.
 */
export function installTouchControls(game: Game, container: HTMLElement): void {
  const input = game.input;
  const ui = el('div', 'touch');
  const stick = el('div', 'touch-stick');
  const knob = el('div', 'touch-knob');
  stick.appendChild(knob);
  const hint = el('div', 'touch-hint');
  const grab = button('touch-grab', 'Grab');
  const flip = button('touch-flip', 'Flip off');
  const jump = button('touch-jump', 'Jump');
  const restart = button('touch-restart', 'Play again');
  ui.append(stick, hint, grab, flip, jump, restart);
  container.appendChild(ui);

  let stickId: number | null = null;
  let stickOrigin = { x: 0, y: 0 };
  const looks = new Map<number, { x: number; y: number }>();

  const touched = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') input.lastTouch = performance.now();
  };
  const tapKey = (code: string) => {
    input.setKey(code, true);
    setTimeout(() => input.setKey(code, false), 150);
  };
  const playing = () => game.levelIndex === 1 && !!game.camera;

  ui.addEventListener('pointerdown', (e) => {
    touched(e);
    e.preventDefault();
    if (game.levelIndex === 0) {
      tapKey('Space');
      return;
    }
    if (!playing()) return;
    try {
      ui.setPointerCapture(e.pointerId);
    } catch {
      // Capture only keeps a drag alive outside the element; the overlay covers the screen anyway.
    }
    if (e.clientX < ui.clientWidth * 0.4 && stickId === null) {
      stickId = e.pointerId;
      stickOrigin = { x: e.clientX, y: e.clientY };
      stick.style.left = `${e.clientX}px`;
      stick.style.top = `${e.clientY}px`;
      stick.classList.add('active');
      moveStick(e.clientX, e.clientY);
    } else {
      looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
  });

  ui.addEventListener('pointermove', (e) => {
    touched(e);
    if (e.pointerId === stickId) {
      moveStick(e.clientX, e.clientY);
      return;
    }
    const last = looks.get(e.pointerId);
    if (!last) return;
    const factor = input.mouseScale / 0.2;
    // Unity's MouseLook turns 15 degrees per "Mouse X" unit and 10 per "Mouse Y" unit.
    input.injectLook(((e.clientX - last.x) * YAW_PER_PX * factor) / 15, (-(e.clientY - last.y) * PITCH_PER_PX * factor) / 10);
    looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });

  const release = (e: PointerEvent) => {
    touched(e);
    if (e.pointerId === stickId) {
      stickId = null;
      input.stick = null;
      stick.classList.remove('active');
      knob.style.transform = '';
    }
    looks.delete(e.pointerId);
  };
  ui.addEventListener('pointerup', release);
  ui.addEventListener('pointercancel', release);

  function moveStick(x: number, y: number): void {
    let dx = (x - stickOrigin.x) / STICK_RADIUS;
    let dy = (y - stickOrigin.y) / STICK_RADIUS;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    knob.style.transform = `translate(${dx * STICK_RADIUS}px, ${dy * STICK_RADIUS}px)`;
    input.stick = Math.hypot(dx, dy) < DEAD_ZONE ? { x: 0, y: 0 } : { x: dx, y: -dy };
  }

  hold(grab, () => input.click(0));
  hold(flip, () => input.click(1));
  hold(
    jump,
    () => input.setKey('Space', true),
    () => input.setKey('Space', false),
  );
  hold(restart, () => tapKey('KeyR'));

  function hold(target: HTMLElement, press: () => void, releaseKey?: () => void): void {
    target.addEventListener('pointerdown', (e) => {
      touched(e);
      e.preventDefault();
      e.stopPropagation();
      target.classList.add('pressed');
      press();
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
      target.addEventListener(type, (e) => {
        touched(e as PointerEvent);
        e.stopPropagation();
        target.classList.remove('pressed');
        releaseKey?.();
      });
    }
  }

  const update = () => {
    const level = game.levelIndex;
    const lost = level === 1 && MoneyCounter.state === State.LOST;
    ui.dataset.mode = level === 0 ? 'intro' : playing() ? (lost ? 'lost' : 'play') : 'loading';
    hint.textContent = level === 0 ? 'Tap to start' : '';
    if (ui.dataset.mode !== 'play' && stickId !== null) {
      stickId = null;
      input.stick = null;
      stick.classList.remove('active');
    }
    requestAnimationFrame(update);
  };
  update();
}

function el(tag: string, className: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  return e;
}

function button(className: string, label: string): HTMLElement {
  const b = el('button', `touch-btn ${className}`);
  b.setAttribute('type', 'button');
  b.textContent = label;
  return b;
}

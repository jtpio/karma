import './engine/components';
import './engine/lights';
import './engine/physics';
import './engine/navigation';
import './scripts/MoneyCounter';
import './scripts/GiveMoney';
import './scripts/Move';
import './scripts/Spawn';
import './scripts/Player';
import './scripts/Misc';
import * as THREE from 'three';
import { Game } from './engine/game';
import { installDebugApi, installRecorder } from './debug';
import { installTouchControls } from './touch';

const params = new URLSearchParams(location.search);
// ?record=<seconds>: frame-exact capture. Audio renders offline in lockstep with the game clock.
const recordSeconds = Number(params.get('record') ?? 0);
const recordRate = 44100;
const offline = recordSeconds > 0 ? new OfflineAudioContext(2, recordSeconds * recordRate, recordRate) : null;
if (offline) THREE.AudioContext.setContext(offline as unknown as AudioContext);

// Phones and tablets get on-screen controls; a device with a mouse or trackpad keeps the desktop controls.
// ?touch=1 or ?touch=0 forces either mode.
const touchParam = params.get('touch');
const touchMode =
  touchParam === '1' || (touchParam !== '0' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches);
document.body.classList.toggle('touch-device', touchMode);

const game = new Game(document.getElementById('game')!, { mobile: touchMode, record: !!offline });
if (touchMode) {
  game.input.allowPointerLock = false;
  installTouchControls(game, document.body);
}
if (offline) {
  game.manualClock = true;
  installRecorder(game, offline);
}
const splash = document.getElementById('splash')!;
const status = document.getElementById('status')!;
installDebugApi(game);

let started = false;
function begin(): void {
  if (started) return;
  started = true;
  // Browsers only allow sound after a user gesture.
  if (!offline) game.listener.context.resume();
  splash.classList.add('hidden');
  document.body.classList.add('started');
  // ?fullscreen=0 is for automated tests: emulated touches lose their coordinates in headless fullscreen.
  if (touchMode && params.get('fullscreen') !== '0') goFullscreen();
}

/**
 * Hide the browser bars and prefer landscape on phones; both are optional and may be refused.
 */
function goFullscreen(): void {
  const root = document.documentElement;
  if (!root.requestFullscreen || document.fullscreenElement) return;
  root
    .requestFullscreen({ navigationUI: 'hide' })
    .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
    .catch(() => {});
}

game
  .start()
  .then(async () => {
    // The HUD font also styles the start screen and the touch controls.
    await Promise.all(Object.values(game.assets.manifest.fonts as Record<string, string>).map((f) => game.assets.loadFont(f)));
    const font = [...game.assets.fonts.values()][0];
    if (font) document.documentElement.style.setProperty('--game-font', `"${font}"`);
    status.textContent = touchMode ? 'Tap to start' : 'Click to start';
    if (params.has('autostart')) begin();
  })
  .catch((e) => {
    status.textContent = `Error: ${e}`;
    console.error(e);
  });
splash.addEventListener('click', begin);

/*
 * Mouse sensitivity: levels 1-20, 0.05x to 1x the original. Level 4 is the default.
 */
const SENSITIVITY_KEY = 'douche-of-wall-street.mouse-sensitivity';
const slider = document.getElementById('sensitivity') as HTMLInputElement | null;
const sliderValue = document.getElementById('sensitivity-value');
const toast = document.createElement('div');
toast.setAttribute('role', 'status');
toast.style.cssText =
  'position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom, 0px));transform:translateX(-50%);padding:6px 12px;' +
  'border-radius:6px;background:rgba(6,8,10,0.8);color:#e6ede2;font:600 14px system-ui,sans-serif;pointer-events:none;opacity:0;transition:opacity .3s';
document.body.appendChild(toast);
let toastTimer = 0;
let level = 4;
try {
  const saved = Number(localStorage.getItem(SENSITIVITY_KEY));
  if (saved >= 1 && saved <= 20) level = saved;
} catch {
  // Storage can be blocked; the default level still works.
}

function setSensitivity(value: number, announce = false): void {
  level = Math.min(20, Math.max(1, Math.round(value)));
  game.input.mouseScale = level * 0.05;
  if (slider) slider.value = String(level);
  if (sliderValue) sliderValue.textContent = String(level);
  try {
    localStorage.setItem(SENSITIVITY_KEY, String(level));
  } catch {
    // Not saved; the setting still applies to this visit.
  }
  if (announce) {
    toast.textContent = `Mouse sensitivity ${level}`;
    toast.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toast.style.opacity = '0'), 1200);
  }
}

setSensitivity(level);
slider?.addEventListener('input', () => setSensitivity(Number(slider.value)));
// Adjusting the slider must not start the game.
slider?.closest('.sensitivity')?.addEventListener('click', (e) => e.stopPropagation());
window.addEventListener('keydown', (e) => {
  if (['-', '_', 'Subtract'].includes(e.key) || e.code === 'NumpadSubtract') setSensitivity(level - 1, true);
  if (['+', '=', 'Add'].includes(e.key) || e.code === 'NumpadAdd') setSensitivity(level + 1, true);
});

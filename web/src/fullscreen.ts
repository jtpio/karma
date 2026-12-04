type WebkitDocument = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => void };
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => void };

const doc = document as WebkitDocument;

/**
 * Whether the browser lets a page go full screen (iPhone Safari does not).
 */
export function fullscreenSupported(): boolean {
  return !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
}

export function isFullscreen(): boolean {
  return !!(doc.fullscreenElement || doc.webkitFullscreenElement);
}

/**
 * Enter full screen; on phones also try to turn to landscape. Both are optional and may be refused.
 */
export function enterFullscreen(landscape: boolean): void {
  const root = document.documentElement as WebkitElement;
  if (isFullscreen()) return;
  const done = () => {
    if (landscape) (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape').catch(() => {});
  };
  if (root.requestFullscreen) root.requestFullscreen({ navigationUI: 'hide' }).then(done).catch(() => {});
  else if (root.webkitRequestFullscreen) {
    root.webkitRequestFullscreen();
    done();
  }
}

export function exitFullscreen(): void {
  if (!isFullscreen()) return;
  if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
  else doc.webkitExitFullscreen?.();
}

/**
 * A corner button that switches full screen on and off; it follows changes made with Esc or the system back gesture.
 */
export function installFullscreenButton(landscape: boolean): HTMLButtonElement | null {
  if (!fullscreenSupported()) return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'fullscreen-btn';
  const icon = (exit: boolean) =>
    exit
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  const sync = () => {
    const on = isFullscreen();
    button.innerHTML = icon(on);
    button.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    button.title = on ? 'Exit full screen (F)' : 'Full screen (F)';
  };
  // Phones only allow full screen from a completed tap, so act on click, not on pointerdown.
  button.addEventListener('pointerdown', (e) => e.stopPropagation());
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isFullscreen()) exitFullscreen();
    else enterFullscreen(landscape);
  });
  document.addEventListener('fullscreenchange', sync);
  document.addEventListener('webkitfullscreenchange', sync);
  sync();
  document.body.appendChild(button);
  return button;
}

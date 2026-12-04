import type { Data } from './core';
import type { Game } from './game';

export type Rect = { x: number; y: number; width: number; height: number };

/**
 * Immediate-mode labels in the spirit of Unity's OnGUI, drawn with DOM elements.
 */
export class Gui {
  /**
   * The scaled layer that holds labels and GUITextures, sized in GUI pixels.
   */
  root: HTMLDivElement;
  /**
   * Screen size as the game's GUI code sees it (Unity's Screen.width and Screen.height).
   */
  width = 0;
  height = 0;
  scale = 1;
  private frame: HTMLDivElement;
  private labels: HTMLDivElement[] = [];
  private used = 0;
  private measure = document.createElement('canvas').getContext('2d')!;

  constructor(container: HTMLElement, private game: Game) {
    // The frame keeps the HUD out of phone notches; the root inside it is scaled down on small screens.
    this.frame = document.createElement('div');
    this.frame.className = 'gui';
    this.root = document.createElement('div');
    this.root.className = 'gui-stage';
    this.frame.appendChild(this.root);
    container.appendChild(this.frame);
  }

  /**
   * The original HUD was laid out for about 820 x 600 pixels; shrink it on smaller screens.
   */
  resize(): void {
    const w = this.frame.clientWidth || this.game.width;
    const h = this.frame.clientHeight || this.game.height;
    this.scale = Math.min(1, Math.max(0.5, Math.min(w / 820, h / 600)));
    this.width = w / this.scale;
    this.height = h / this.scale;
    this.root.style.width = `${this.width}px`;
    this.root.style.height = `${this.height}px`;
    this.root.style.transform = this.scale === 1 ? '' : `scale(${this.scale})`;
    // Lets page controls (the full-screen button) sit below the stock graph at any HUD size.
    document.documentElement.style.setProperty('--gui-scale', String(this.scale));
  }

  reset(): void {
    this.root.replaceChildren();
    this.labels = [];
  }

  begin(): void {
    this.used = 0;
  }

  end(): void {
    for (let i = this.used; i < this.labels.length; i++) this.labels[i].style.display = 'none';
  }

  private font(style: Data): string {
    const family = style.m_Font?.font ? this.game.assets.fonts.get(style.m_Font.font) : undefined;
    const weight = style.m_FontStyle === 1 || style.m_FontStyle === 3 ? 'bold ' : '';
    const italic = style.m_FontStyle === 2 || style.m_FontStyle === 3 ? 'italic ' : '';
    return `${italic}${weight}${style.m_FontSize || 16}px ${family ? `"${family}"` : 'Arial'}, sans-serif`;
  }

  /**
   * GUIStyle.CalcSize.
   */
  calcSize(style: Data, text: string): { x: number; y: number } {
    this.measure.font = this.font(style);
    const m = this.measure.measureText(text);
    const size = style.m_FontSize || 16;
    return { x: m.width, y: Math.round(size * 1.15) };
  }

  label(rect: Rect, text: string, style: Data): void {
    let el = this.labels[this.used];
    if (!el) {
      el = document.createElement('div');
      el.className = 'gui-label';
      this.root.appendChild(el);
      this.labels.push(el);
    }
    this.used++;
    const c = style.m_Normal?.m_TextColor ?? { r: 1, g: 1, b: 1, a: 1 };
    el.style.display = 'block';
    el.style.left = `${rect.x}px`;
    el.style.top = `${rect.y}px`;
    el.style.font = this.font(style);
    el.style.lineHeight = '1.15';
    el.style.color = `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`;
    if (el.textContent !== text) el.textContent = text;
  }
}

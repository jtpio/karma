import * as THREE from 'three';
import type { GameObject } from './core';

type Ease = (t: number) => number;

/**
 * The iTween easing curves this game uses.
 */
export const EASE: Record<string, Ease> = {
  linear: (t) => t,
  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => -t * (t - 2),
  easeInOutExpo: (t) => {
    if (t === 0 || t === 1) return t;
    t *= 2;
    if (t < 1) return 0.5 * Math.pow(2, 10 * (t - 1));
    return 0.5 * (-Math.pow(2, -10 * (t - 1)) + 2);
  },
};

type Tween = {
  name?: string;
  target: GameObject;
  time: number;
  delay: number;
  elapsed: number;
  ease: Ease;
  loop: 'none' | 'pingpong';
  forward: boolean;
  apply: (k: number) => void;
  onComplete?: () => void;
};

/**
 * Minimal iTween: MoveBy and ValueTo with names, delays, ping-pong and callbacks.
 */
export class Tweens {
  private tweens: Tween[] = [];

  clear(): void {
    this.tweens = [];
  }

  /**
   * iTween.MoveBy in local space.
   */
  moveBy(target: GameObject, by: THREE.Vector3, opts: { time: number; ease?: string; loop?: 'pingpong'; onComplete?: () => void }): void {
    const start = target.object.position.clone();
    const delta = by.clone().applyQuaternion(target.object.quaternion);
    this.add({
      target,
      time: opts.time,
      delay: 0,
      ease: EASE[opts.ease ?? 'easeOutExpo'] ?? EASE.linear,
      loop: opts.loop ?? 'none',
      onComplete: opts.onComplete,
      apply: (k) => target.object.position.copy(start).addScaledVector(delta, k),
    });
  }

  valueTo(
    target: GameObject,
    opts: { name?: string; from: number; to: number; time: number; delay?: number; ease?: string; onUpdate: (v: number) => void; onComplete?: () => void },
  ): void {
    this.add({
      name: opts.name,
      target,
      time: opts.time,
      delay: opts.delay ?? 0,
      ease: EASE[opts.ease ?? 'linear'],
      loop: 'none',
      onComplete: opts.onComplete,
      apply: (k) => opts.onUpdate(opts.from + (opts.to - opts.from) * k),
    });
  }

  stop(target?: GameObject): void {
    this.tweens = target ? this.tweens.filter((t) => t.target !== target) : [];
  }

  stopByName(name: string): void {
    this.tweens = this.tweens.filter((t) => t.name !== name);
  }

  private add(t: Omit<Tween, 'elapsed' | 'forward'>): void {
    this.tweens.push({ ...t, elapsed: 0, forward: true });
  }

  update(dt: number): void {
    for (const t of [...this.tweens]) {
      if (t.target.destroyed) {
        this.tweens.splice(this.tweens.indexOf(t), 1);
        continue;
      }
      if (t.delay > 0) {
        t.delay -= dt;
        continue;
      }
      t.elapsed += dt;
      const p = Math.min(1, t.elapsed / t.time);
      t.apply(t.ease(t.forward ? p : 1 - p));
      if (p < 1) continue;
      if (t.loop === 'pingpong') {
        t.elapsed = 0;
        t.forward = !t.forward;
      } else {
        const i = this.tweens.indexOf(t);
        if (i >= 0) this.tweens.splice(i, 1);
        t.onComplete?.();
      }
    }
  }
}

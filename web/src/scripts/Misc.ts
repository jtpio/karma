import * as THREE from 'three';
import { GUITexture } from '../engine/components';
import { Component, lookRotation, randomRange, type Data, type GameObject } from '../engine/core';
import { Rigidbody } from '../engine/physics';
import { register, type InstantiateContext } from '../engine/scene';
import { MoneyCounter, State } from './MoneyCounter';

/**
 * Port of Config.cs.
 */
class Config extends Component {
  start(): void {
    this.game.input.lockCursor = true;
  }

  update(): void {
    if (this.game.input.getKey('Escape')) this.game.input.lockCursor = false;
  }
}

/**
 * Port of CatsAndDogs.cs: when the market crashes it rains cats and dogs.
 */
class CatsAndDogs extends Component {
  cat: Data = this.data.cat;
  dog: Data = this.data.dog;
  tr1: GameObject | null;
  tr2: GameObject | null;
  pos1 = new THREE.Vector3();
  pos2 = new THREE.Vector3();

  constructor(go: GameObject, data: Data, ctx: InstantiateContext) {
    super(go, data);
    this.tr1 = ctx.ref(data.tr1) as GameObject | null;
    this.tr2 = ctx.ref(data.tr2) as GameObject | null;
  }

  start(): void {
    this.pos1 = this.tr1!.transform.position;
    this.pos2 = this.tr2!.transform.position;
  }

  update(): void {
    if (MoneyCounter.state === State.LOSING || MoneyCounter.state === State.LOST) {
      if (randomRange(0, 8) === 1) {
        for (const prefab of [this.cat, this.dog]) {
          const p = new THREE.Vector3(randomRange(this.pos1.x, this.pos2.x, false), 100, randomRange(this.pos1.z, this.pos2.z, false));
          const t = this.game.instantiate(prefab, p, new THREE.Quaternion());
          const rb = t.addComponent(new Rigidbody(t, { m_Mass: 45, m_Drag: 0, m_AngularDrag: 0.05 }));
          rb.adoptColliders();
        }
      }
    }
  }
}

/**
 * Port of LiveAndDie.cs.
 */
class LiveAndDie extends Component {
  life: number = this.data.life;
  time = 0;

  update(dt: number): void {
    this.time += dt;
    if (this.time > this.life) this.game.destroy(this.gameObject);
  }
}

/**
 * Port of StockMarket.cs: the graph grows over the round.
 */
class StockMarket extends Component {
  newX = 0;
  step = 0;

  start(): void {
    this.step = 256.0 / MoneyCounter.END_TIME;
    // Unity leaves the order of equal-depth GUITextures undefined; the graph needs this layer in the middle.
    this.getComponent(GUITexture)!.img.style.zIndex = '1';
  }

  update(dt: number): void {
    const g = this.getComponent(GUITexture)!;
    g.pixelInset = { x: this.game.gui.width - 256, y: this.game.gui.height - 116, width: Math.min(256, Math.trunc(this.newX)), height: 116 };
    this.newX += dt * this.step;
  }
}

/**
 * Port of StockMarketPosition.cs.
 */
class StockMarketPosition extends Component {
  start(): void {
    const g = this.getComponent(GUITexture)!;
    g.pixelInset = { x: this.game.gui.width - 256, y: this.game.gui.height - 116, width: 256, height: 116 };
    g.img.style.zIndex = g.data.m_Texture?.tex?.endsWith('.png') ? '2' : '0';
  }
}

/**
 * Port of CameraPath.cs: the intro camera bobs until Space or Enter.
 */
class CameraPath extends Component {
  start(): void {
    this.game.tweens.moveBy(this.gameObject, new THREE.Vector3(0, 3, 0), { time: 3, ease: 'linear', loop: 'pingpong' });
  }

  update(): void {
    const input = this.game.input;
    if (input.getKey('Space') || input.getKey('Enter') || input.getKey('NumpadEnter')) {
      this.game.tweens.stop();
      this.game.tweens.moveBy(this.gameObject, new THREE.Vector3(0, 0, 40), {
        time: 0.2,
        ease: 'easeInQuad',
        onComplete: () => this.game.loadLevel(1),
      });
    }
  }
}

/**
 * Port of LookAt.cs.
 */
class LookAt extends Component {
  playerDistance: number = this.data.playerDistance;
  player!: GameObject;

  start(): void {
    this.player = this.game.find('Player')!;
  }

  update(): void {
    const pos = this.transform.position;
    const target = this.player.transform.position;
    if (target.distanceTo(pos) < this.playerDistance) {
      const rot = lookRotation(target.sub(pos));
      const parent = this.gameObject.parent!.transform.rotation;
      const e = new THREE.Euler().setFromQuaternion(rot.multiply(parent), 'YXZ');
      e.y = 0;
      this.transform.rotation = new THREE.Quaternion().setFromEuler(e);
    }
  }
}

register('Config', (go, d) => new Config(go, d));
register('CatsAndDogs', (go, d, ctx) => new CatsAndDogs(go, d, ctx));
register('LiveAndDie', (go, d) => new LiveAndDie(go, d));
register('StockMarket', (go, d) => new StockMarket(go, d));
register('StockMarketPosition', (go, d) => new StockMarketPosition(go, d));
register('CameraPath', (go, d) => new CameraPath(go, d));
register('LookAt', (go, d) => new LookAt(go, d));

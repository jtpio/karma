import * as THREE from 'three';
import { Component, randomRange, type Data } from '../engine/core';
import { register } from '../engine/scene';
import { Move } from './Move';

/**
 * Port of Spawn.cs: one NPC per child spawn point, sometimes two.
 */
export class Spawn extends Component {
  prefab: Data = this.data.prefab;
  speed: number = this.data.speed;

  start(): void {
    const ts = this.gameObject.children.filter((t) => t !== this.gameObject);
    for (const t of ts) {
      for (let i = 0; i < 1 + (randomRange(0, 8) === 1 ? 1 : 0); i++) {
        const tr = this.game.instantiate(this.prefab, t.transform.position, new THREE.Quaternion());
        const move = tr.getComponent(Move)!;
        move.setWayPoints(ts);
        move.setTarget(t);
        move.setSpeed(this.speed);
      }
    }
  }
}

register('Spawn', (go, d) => new Spawn(go, d));

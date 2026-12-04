import type * as THREE from 'three';
import { AudioSource, Animation } from '../engine/components';
import { Component, type GameObject } from '../engine/core';
import { register, type InstantiateContext } from '../engine/scene';
import { MoneyCounter } from './MoneyCounter';
import { Move } from './Move';

/**
 * Shared setup of GiveMoneyHobo.cs and GiveMoneyJeff.cs.
 */
abstract class GiveMoneyBase extends Component {
  dist: number = this.data.dist;
  money: GameObject | null;
  player!: GameObject;
  moneyCounter!: MoneyCounter;
  hasMoney = true;
  hasConfidence = true;
  move!: Move;

  constructor(go: GameObject, data: any, ctx: InstantiateContext) {
    super(go, data);
    this.money = ctx.ref(data.money) as GameObject | null;
  }

  start(): void {
    this.player = this.game.find('Player')!;
    this.move = this.getComponent(Move)!;
    this.moneyCounter = this.player.getComponent(MoneyCounter)!;
    this.hasMoney = true;
    this.hasConfidence = true;
  }

  playerDistance(): number {
    const a: THREE.Vector3 = this.player.transform.position;
    return a.distanceTo(this.transform.position);
  }
}

export class GiveMoneyHobo extends GiveMoneyBase {
  model!: Animation;
  hoboSound!: AudioSource;
  hoboCry!: AudioSource;

  start(): void {
    super.start();
    const sources = this.gameObject.getComponents(AudioSource);
    this.hoboSound = sources[0];
    this.hoboCry = sources[1];
    // Not in the original: keep the cup jingle and the cries to the hobos near the player.
    this.hoboSound.limitRange(8, 16);
    this.hoboCry.limitRange(8, 16);
    this.model = this.transform.findChild('char_hobo')!.getComponent(Animation)!;
  }

  update(): void {
    const input = this.game.input;
    if (this.hasMoney && this.playerDistance() < this.dist) {
      if (input.getMouseButtonDown(0)) {
        if (this.money) this.game.destroy(this.money);
        this.hasMoney = false;
        this.moneyCounter.incMoney();
        this.hoboSound.stop();
        this.model.play('Die');
        this.hoboCry.play();
        this.move.setTarget(null);
      }
    }

    if (this.hasConfidence && !this.hasMoney && this.playerDistance() < this.dist) {
      if (input.getMouseButtonDown(1)) {
        this.hasConfidence = false;
        this.moneyCounter.incBonus();
      }
    }
  }
}

export class GiveMoneyJeff extends GiveMoneyBase {
  coinSound!: AudioSource;
  model!: Animation;

  start(): void {
    super.start();
    this.coinSound = this.gameObject.getComponents(AudioSource)[0];
    this.model = this.transform.findChild('char_generic')!.getComponent(Animation)!;
  }

  update(): void {
    const input = this.game.input;
    if (this.hasMoney && this.playerDistance() < this.dist) {
      if (input.getMouseButtonDown(0)) {
        if (this.money) this.game.destroy(this.money);
        this.hasMoney = false;
        this.moneyCounter.incMoney();
        this.coinSound.play();
        this.model.play('RunAway');
        this.move.setSpeed(8.0);
      }
    }

    if (this.hasConfidence && !this.hasMoney && this.playerDistance() < this.dist) {
      if (input.getMouseButtonDown(1)) {
        this.hasConfidence = false;
        this.moneyCounter.incBonus();
      }
    }
  }
}

register('GiveMoneyHobo', (go, d, ctx) => new GiveMoneyHobo(go, d, ctx));
register('GiveMoneyJeff', (go, d, ctx) => new GiveMoneyJeff(go, d, ctx));

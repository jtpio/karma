import { Component, randomRange, type Data } from '../engine/core';
import { NoiseEffect } from '../engine/components';
import { register } from '../engine/scene';

export enum State {
  COLLECT,
  LOSING,
  LOST,
}

/**
 * Port of MoneyCounter.cs: score, timer, stock market crash and the HUD.
 */
export class MoneyCounter extends Component {
  static time = 0;
  static END_TIME = 0;
  static state = State.COLLECT;

  moneyStart: number = this.data.moneyStart;
  moneyEnd: number = this.data.moneyEnd;
  realMoneyEnd: number = this.data.realMoneyEnd;
  endTime: number = this.data.endTime;
  superEndTime: number = this.data.superEndTime;
  lostText: string = this.data.lostText;
  goalString: string = this.data.goalString;
  style: Data = this.data.style;
  moneyGainStyle: Data = this.data.moneyGainStyle;
  lostStyle: Data = this.data.lostStyle;
  goalStyle: Data = this.data.goalStyle;

  loseTime = 0;
  moneyOffset = 1000000;
  gain = 0;
  gotMoneyY = -70.0;
  money = 0;

  awake(): void {
    MoneyCounter.END_TIME = this.endTime;
  }

  start(): void {
    MoneyCounter.time = 0;
    this.money = this.moneyStart;
    this.moneyEnd += this.moneyOffset;
    MoneyCounter.state = State.COLLECT;
  }

  private moneyIn(): void {
    this.game.tweens.valueTo(this.gameObject, {
      name: 'moneyIn',
      from: this.game.gui.height + 70,
      to: this.game.gui.height / 2,
      time: 0.4,
      ease: 'easeInOutExpo',
      onUpdate: (v) => this.raiseGain(v),
      onComplete: () => this.gainUpStop(),
    });
  }

  update(dt: number): void {
    MoneyCounter.time += dt;
    const time = MoneyCounter.time;
    this.loseTime = (220.0 / 256.0) * this.endTime;

    if (MoneyCounter.state === State.COLLECT && time > this.loseTime) {
      if (this.money < this.realMoneyEnd) {
        this.realMoneyEnd = Math.trunc(this.money / 3);
      }
      MoneyCounter.state = State.LOSING;
      this.game.find('Main Camera')?.getComponent(NoiseEffect)?.setEnabled(true);
    }

    if (MoneyCounter.state === State.LOSING) {
      this.money -= Math.trunc((this.money - this.realMoneyEnd) / 30.0);
    }

    if (time > this.endTime) MoneyCounter.state = State.LOST;

    if (time > this.superEndTime) this.game.loadLevel(0);
  }

  raiseGain(v: number): void {
    this.gotMoneyY = v;
  }

  gainUpStop(): void {
    this.game.tweens.valueTo(this.gameObject, {
      name: 'moneyOut',
      from: this.game.gui.height / 2,
      to: -70.0,
      time: 0.4,
      delay: 2.0,
      ease: 'easeOutQuad',
      onUpdate: (v) => this.raiseGain(v),
    });
  }

  incBonus(): void {
    this.gain = randomRange(0, 10000);
    if (MoneyCounter.state === State.COLLECT) {
      this.money += this.gain;
    }
    this.stopTweens();
    this.moneyIn();
  }

  incMoney(): void {
    this.gain = 0;
    if (MoneyCounter.state === State.COLLECT) {
      this.gain = Math.trunc(MoneyCounter.time * 20000);
    }
    this.money += this.gain;
    this.stopTweens();
    this.moneyIn();
  }

  stopTweens(): void {
    this.game.tweens.stopByName('moneyIn');
    this.game.tweens.stopByName('moneyOut');
  }

  formatMoney(tmp: number): string {
    if (tmp === 0) return '0';
    let ans = '';
    let c = 0;
    while (tmp !== 0) {
      c++;
      ans = String(Math.abs(tmp % 10)) + ans;
      tmp = Math.trunc(tmp / 10);
      if (c === 3 && tmp !== 0) {
        ans = ',' + ans;
        c = 0;
      }
    }
    return '$ ' + ans;
  }

  onGUI(): void {
    const gui = this.game.gui;
    const W = this.game.gui.width;
    const H = this.game.gui.height;
    gui.label({ x: 10, y: 10, width: 150, height: 100 }, this.goalString, this.goalStyle);

    const d = gui.calcSize(this.style, this.goalString);
    gui.label({ x: 10, y: 10 + d.y + 10, width: 150, height: 100 }, 'You have ' + this.formatMoney(this.money), this.style);

    const text = '+ ' + this.formatMoney(this.gain);
    const dim = gui.calcSize(this.style, text);
    gui.label({ x: W / 2 - dim.x, y: this.gotMoneyY - dim.y / 2, width: 150, height: 100 }, text, this.moneyGainStyle);

    if (MoneyCounter.state === State.LOST) {
      if (this.game.input.getKey('KeyR')) {
        this.game.loadLevel(0);
      }
    } else if (MoneyCounter.state === State.LOSING) {
      const d2 = gui.calcSize(this.style, this.lostText);
      gui.label({ x: W / 2 - d2.x / 2, y: H / 3, width: 300, height: 300 }, this.lostText, this.lostStyle);
    }
  }
}

register('MoneyCounter', (go, d) => new MoneyCounter(go, d));

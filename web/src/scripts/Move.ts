import { Component, randomRange, type GameObject } from '../engine/core';
import { NavMeshAgent } from '../engine/navigation';
import { register } from '../engine/scene';

/**
 * Port of Move.cs: wander between spawn points with a NavMeshAgent.
 */
export class Move extends Component {
  wayPointDist: number = this.data.wayPointDist;
  target: GameObject | null = null;
  agent!: NavMeshAgent;
  wayPoints: GameObject[] = [];

  awake(): void {
    this.agent = this.getComponent(NavMeshAgent)!;
  }

  update(): void {
    if (this.target && this.target.transform.position.distanceTo(this.transform.position) < this.wayPointDist) {
      this.setTarget(this.wayPoints[randomRange(0, this.wayPoints.length - 1)]);
    }
  }

  setWayPoints(ts: GameObject[]): void {
    this.wayPoints = ts;
  }

  setTarget(tr: GameObject | null): void {
    this.target = tr;
    this.agent.stop();
    if (this.target) this.agent.setDestination(this.target.transform.position);
  }

  setSpeed(speed: number): void {
    this.agent.setSpeed(speed);
  }
}

register('Move', (go, d) => new Move(go, d));

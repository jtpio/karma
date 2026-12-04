import * as THREE from 'three';
import { Crowd, NavMesh, NavMeshQuery, init as initRecast, type CrowdAgent } from 'recast-navigation';
import { generateSoloNavMesh } from 'recast-navigation/generators';
import { Component, lookRotation, type GameObject } from './core';
import { MeshRenderer, register } from './scene';

/**
 * Unity bakes its NavMesh in the editor. The web build bakes it at load time with Recast,
 * from the same "Navigation Static" geometry and agent settings.
 */
export class Navigation {
  navMesh: NavMesh | null = null;
  query: NavMeshQuery | null = null;
  crowd: Crowd | null = null;

  async init(): Promise<void> {
    await initRecast();
  }

  reset(): void {
    this.crowd?.destroy();
    this.query?.destroy();
    this.navMesh?.destroy();
    this.crowd = this.query = this.navMesh = null;
  }

  build(objects: GameObject[]): void {
    const positions: number[] = [];
    const indices: number[] = [];
    const v = new THREE.Vector3();
    for (const go of objects) {
      if (!(go as any).static || !go.activeInHierarchy) continue;
      const r = go.getComponent(MeshRenderer);
      if (!r?.geometry || !r.enabled) continue;
      const m = go.transform.worldMatrix();
      const pos = r.geometry.getAttribute('position');
      const base = positions.length / 3;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        positions.push(v.x, v.y, v.z);
      }
      const index = r.geometry.getIndex();
      if (index) for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i));
      else for (let i = 0; i < pos.count; i++) indices.push(base + i);
    }
    for (const go of objects) {
      const t = go.components.find((c) => (c as any).terrainData) as any;
      if (!t || !go.activeInHierarchy) continue;
      const d = t.terrainData;
      const p = go.transform.position;
      const sx = (d.width - 1) * d.scale.x;
      const sz = (d.height - 1) * d.scale.z;
      const base = positions.length / 3;
      positions.push(p.x, p.y, p.z, p.x + sx, p.y, p.z, p.x, p.y, p.z + sz, p.x + sx, p.y, p.z + sz);
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
    if (!indices.length) return;
    const cs = 0.3;
    const ch = 0.2;
    // Agent values from the scene's NavMeshSettings: radius 1, height 2, slope 60, climb 0.4.
    const result = generateSoloNavMesh(positions, indices, {
      cs,
      ch,
      walkableSlopeAngle: 60,
      walkableHeight: Math.ceil(2 / ch),
      walkableClimb: Math.floor(0.4 / ch),
      walkableRadius: Math.ceil(1.0 / cs),
      maxEdgeLen: 40,
      maxSimplificationError: 1.3,
      minRegionArea: 8,
      mergeRegionArea: 20,
      maxVertsPerPoly: 6,
      detailSampleDist: 6,
      detailSampleMaxError: 1,
    });
    if (!result.success) {
      console.warn('NavMesh generation failed', result.error);
      return;
    }
    this.navMesh = result.navMesh;
    this.query = new NavMeshQuery(this.navMesh);
    this.crowd = new Crowd(this.navMesh, { maxAgents: 256, maxAgentRadius: 1 });
  }

  update(dt: number): void {
    this.crowd?.update(dt);
  }

  closestPoint(p: THREE.Vector3): THREE.Vector3 {
    if (!this.query) return p.clone();
    const r = this.query.findClosestPoint(p, { halfExtents: { x: 5, y: 10, z: 5 } });
    return r.success ? new THREE.Vector3(r.point.x, r.point.y, r.point.z) : p.clone();
  }

  path(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[] {
    if (!this.query) return [to.clone()];
    const r = this.query.computePath(from, to, { halfExtents: { x: 5, y: 10, z: 5 } });
    return r.success ? r.path.map((p) => new THREE.Vector3(p.x, p.y, p.z)) : [];
  }
}

/**
 * Unity NavMeshAgent on top of a Detour crowd agent.
 */
export class NavMeshAgent extends Component {
  agent: CrowdAgent | null = null;
  speed = this.data.m_Speed as number;
  private destination: THREE.Vector3 | null = null;

  awake(): void {
    const crowd = this.game.navigation.crowd;
    if (!crowd) return;
    const p = this.game.navigation.closestPoint(this.transform.position);
    this.agent = crowd.addAgent(p, {
      radius: this.data.m_Radius,
      height: this.data.m_Height,
      maxAcceleration: this.data.m_Acceleration,
      maxSpeed: this.speed,
      collisionQueryRange: this.data.m_Radius * 12,
      pathOptimizationRange: this.data.m_Radius * 30,
      separationWeight: 2,
    });
    this.transform.position = p;
  }

  setDestination(target: THREE.Vector3): void {
    this.destination = target.clone();
    if (!this.agent) return;
    this.agent.requestMoveTarget(this.game.navigation.closestPoint(target));
  }

  stop(): void {
    this.destination = null;
    this.agent?.resetMoveTarget();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.agent?.updateParameters({ maxSpeed: speed });
  }

  lateUpdate(dt: number): void {
    if (!this.agent) return;
    const p = this.agent.position();
    this.transform.position = new THREE.Vector3(p.x, p.y + (this.data.m_BaseOffset ?? 0), p.z);
    const vel = this.agent.velocity();
    const flat = new THREE.Vector3(vel.x, 0, vel.z);
    if (flat.lengthSq() > 0.01) {
      const target = lookRotation(flat.normalize());
      const current = this.transform.rotation;
      const maxStep = THREE.MathUtils.degToRad(this.data.m_AngularSpeed) * dt;
      current.rotateTowards(target, maxStep);
      this.transform.rotation = current;
    }
  }

  onDestroy(): void {
    if (this.agent && this.game.navigation.crowd) this.game.navigation.crowd.removeAgent(this.agent);
    this.agent = null;
  }
}

register('NavMeshAgent', (go, d) => new NavMeshAgent(go, d));

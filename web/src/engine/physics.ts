import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { Component, type Data, type GameObject } from './core';
import { MeshRenderer, register } from './scene';
import { builtinGeometry } from './primitives';

/**
 * Rapier world in Unity coordinates.
 */
export class Physics {
  world!: RAPIER.World;

  async init(): Promise<void> {
    await RAPIER.init();
    this.reset();
  }

  reset(): void {
    this.world?.free();
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  }

  step(dt: number): void {
    this.world.timestep = dt;
    this.world.step();
    for (const rb of Rigidbody.all) rb.sync();
  }
}

function pose(go: GameObject) {
  const m = go.transform.worldMatrix();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  m.decompose(p, q, s);
  return { m, p, q, s: new THREE.Vector3(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)) };
}

export abstract class Collider extends Component {
  collider: RAPIER.Collider | null = null;

  abstract shape(scale: THREE.Vector3, matrix: THREE.Matrix4): { desc: RAPIER.ColliderDesc; center?: THREE.Vector3 } | null;

  awake(): void {
    if (this.data.m_Enabled === false) return;
    const physics = this.game.physics;
    const { m, p, q, s } = pose(this.gameObject);
    const built = this.shape(s, m);
    if (!built) return;
    const { desc, center } = built;
    if (this.data.m_IsTrigger) desc.setSensor(true);
    const rb = this.gameObject.getComponent(Rigidbody);
    if (rb) {
      rb.ensureBody();
      if (center) desc.setTranslation(center.x * s.x, center.y * s.y, center.z * s.z);
      desc.setMass(rb.data.m_Mass);
      this.collider = physics.world.createCollider(desc, rb.body!);
      return;
    }
    const c = center ? center.clone().multiply(s).applyQuaternion(q).add(p) : p;
    if (!(desc.shape instanceof RAPIER.TriMesh)) {
      desc.setTranslation(c.x, c.y, c.z);
      desc.setRotation(q);
    }
    this.collider = physics.world.createCollider(desc);
  }

  onDestroy(): void {
    if (this.collider && this.game.physics.world.getCollider(this.collider.handle)) {
      this.game.physics.world.removeCollider(this.collider, false);
    }
    this.collider = null;
  }
}

const v3 = (d: Data) => new THREE.Vector3(d.x, d.y, d.z);

class BoxCollider extends Collider {
  shape(s: THREE.Vector3) {
    const size = v3(this.data.m_Size).multiply(s).multiplyScalar(0.5);
    return { desc: RAPIER.ColliderDesc.cuboid(size.x, size.y, size.z), center: v3(this.data.m_Center) };
  }
}

class SphereCollider extends Collider {
  shape(s: THREE.Vector3) {
    return { desc: RAPIER.ColliderDesc.ball(this.data.m_Radius * Math.max(s.x, s.y, s.z)), center: v3(this.data.m_Center) };
  }
}

class CapsuleCollider extends Collider {
  shape(s: THREE.Vector3) {
    const dir = this.data.m_Direction ?? 1;
    const radius = this.data.m_Radius * Math.max(...[s.x, s.y, s.z].filter((_, i) => i !== dir));
    const half = Math.max(0, (this.data.m_Height * [s.x, s.y, s.z][dir]) / 2 - radius);
    const desc = RAPIER.ColliderDesc.capsule(half, radius);
    if (dir === 0) desc.setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2));
    if (dir === 2) desc.setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
    return { desc, center: v3(this.data.m_Center) };
  }
}

class MeshCollider extends Collider {
  shape(_s: THREE.Vector3, m: THREE.Matrix4) {
    const ref = this.data.m_Mesh;
    let geo: THREE.BufferGeometry | null = null;
    const r = this.gameObject.getComponent(MeshRenderer);
    if (r?.geometry) geo = r.geometry;
    else if (ref?.builtin) geo = builtinGeometry(ref.builtin);
    if (!geo) return null;
    const pos = geo.getAttribute('position');
    const verts = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      verts.set([v.x, v.y, v.z], i * 3);
    }
    const index = geo.getIndex();
    const indices = index ? new Uint32Array(index.array) : Uint32Array.from({ length: pos.count }, (_, i) => i);
    return { desc: RAPIER.ColliderDesc.trimesh(verts, indices) };
  }
}

class TerrainCollider extends Collider {
  shape() {
    const terrain = this.gameObject.components.find((c) => (c as any).terrainData) as any;
    const t = terrain?.terrainData;
    if (!t) return null;
    const heights = new Int16Array(Uint8Array.from(atob(t.heights), (c) => c.charCodeAt(0)).buffer);
    const n = t.width;
    // Rapier wants column-major heights; Unity stores rows along Z.
    const h = new Float32Array(n * n);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) h[x * n + z] = (heights[z * n + x] / 32766) * t.scale.y;
    const size = new THREE.Vector3((n - 1) * t.scale.x, 1, (n - 1) * t.scale.z);
    const desc = RAPIER.ColliderDesc.heightfield(n - 1, n - 1, h, { x: size.x, y: 1, z: size.z });
    return { desc, center: new THREE.Vector3(size.x / 2, 0, size.z / 2) };
  }
}

export class Rigidbody extends Component {
  static all = new Set<Rigidbody>();
  body: RAPIER.RigidBody | null = null;

  ensureBody(): void {
    if (this.body) return;
    const { p, q } = pose(this.gameObject);
    const desc = this.data.m_IsKinematic ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic();
    desc.setTranslation(p.x, p.y, p.z).setRotation(q).setLinearDamping(this.data.m_Drag ?? 0).setAngularDamping(this.data.m_AngularDrag ?? 0.05);
    this.body = this.game.physics.world.createRigidBody(desc);
    Rigidbody.all.add(this);
  }

  /**
   * AddComponent<Rigidbody> at runtime: re-create existing colliders on the new body.
   */
  adoptColliders(): void {
    this.ensureBody();
    for (const c of this.gameObject.getComponents(Collider)) {
      c.onDestroy();
      c.awake();
    }
  }

  sync(): void {
    if (!this.body || this.gameObject.destroyed) return;
    const t = this.body.translation();
    const r = this.body.rotation();
    this.transform.position = new THREE.Vector3(t.x, t.y, t.z);
    this.transform.rotation = new THREE.Quaternion(r.x, r.y, r.z, r.w);
  }

  onDestroy(): void {
    Rigidbody.all.delete(this);
    if (this.body && this.game.physics.world.getRigidBody(this.body.handle)) this.game.physics.world.removeRigidBody(this.body);
    this.body = null;
  }
}

/**
 * Unity CharacterController: a capsule moved with collision sliding.
 */
export class CharacterController extends Component {
  collider!: RAPIER.Collider;
  controller!: RAPIER.KinematicCharacterController;
  isGrounded = false;

  awake(): void {
    const { p } = pose(this.gameObject);
    const radius = this.data.m_Radius;
    const half = Math.max(0, this.data.m_Height / 2 - radius);
    const world = this.game.physics.world;
    const c = this.data.m_Center;
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(half, radius).setTranslation(p.x + c.x, p.y + c.y, p.z + c.z));
    this.controller = world.createCharacterController(this.data.m_SkinWidth || 0.05);
    this.controller.setSlideEnabled(true);
    this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(this.data.m_SlopeLimit));
    this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(this.data.m_SlopeLimit));
    // The original step offset (4 m) is taller than the player; keep it climbable but sane.
    this.controller.enableAutostep(Math.min(this.data.m_StepOffset, 0.9), 0.2, false);
    this.controller.enableSnapToGround(0.5);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(80);
  }

  /**
   * CharacterController.Move, in Unity world space.
   */
  move(motion: THREE.Vector3): void {
    this.controller.computeColliderMovement(this.collider, motion);
    const m = this.controller.computedMovement();
    const t = this.collider.translation();
    const next = { x: t.x + m.x, y: t.y + m.y, z: t.z + m.z };
    this.collider.setTranslation(next);
    this.isGrounded = this.controller.computedGrounded();
    const c = this.data.m_Center;
    this.transform.position = new THREE.Vector3(next.x - c.x, next.y - c.y, next.z - c.z);
  }

  onDestroy(): void {
    const world = this.game.physics.world;
    if (world.getCollider(this.collider.handle)) world.removeCollider(this.collider, false);
    world.removeCharacterController(this.controller);
  }
}

register('BoxCollider', (go, d) => new BoxCollider(go, d));
register('SphereCollider', (go, d) => new SphereCollider(go, d));
register('CapsuleCollider', (go, d) => new CapsuleCollider(go, d));
register('MeshCollider', (go, d) => new MeshCollider(go, d));
register('TerrainCollider', (go, d) => new TerrainCollider(go, d));
register('Rigidbody', (go, d) => new Rigidbody(go, d));
register('CharacterController', (go, d) => new CharacterController(go, d));

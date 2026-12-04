import * as THREE from 'three';
import type { Game } from './game';

/**
 * Unity uses a left-handed space, three.js a right-handed one.
 * All game objects live under a root mirrored on Z, so gameplay code keeps Unity coordinates.
 */
export const MIRROR = new THREE.Matrix4().makeScale(1, 1, -1);

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

export type Data = Record<string, any>;

export abstract class Component {
  enabled = true;
  started = false;
  constructor(public gameObject: GameObject, public data: Data = {}) {
    if ('m_Enabled' in data) this.enabled = !!data.m_Enabled;
  }
  get game(): Game {
    return this.gameObject.game;
  }
  get transform(): Transform {
    return this.gameObject.transform;
  }
  awake?(): void;
  start?(): void;
  update?(dt: number): void;
  lateUpdate?(dt: number): void;
  onDestroy?(): void;
  getComponent<T extends Component>(cls: abstract new (...args: any[]) => T): T | undefined {
    return this.gameObject.getComponent(cls);
  }
}

/**
 * Unity-style transform helpers over a three.js Object3D, in Unity world space.
 */
export class Transform {
  constructor(public go: GameObject) {}

  get object(): THREE.Object3D {
    return this.go.object;
  }

  /**
   * Unity-space world matrix.
   */
  worldMatrix(target = new THREE.Matrix4()): THREE.Matrix4 {
    this.object.updateWorldMatrix(true, false);
    return target.multiplyMatrices(MIRROR, this.object.matrixWorld);
  }

  get position(): THREE.Vector3 {
    return new THREE.Vector3().setFromMatrixPosition(this.worldMatrix(_m));
  }

  set position(v: THREE.Vector3) {
    const parent = this.go.parent;
    if (parent) {
      parent.transform.worldMatrix(_m).invert();
      this.object.position.copy(v).applyMatrix4(_m);
    } else {
      this.object.position.copy(v);
    }
    this.object.updateMatrixWorld(true);
  }

  get rotation(): THREE.Quaternion {
    this.worldMatrix(_m).decompose(_p, _q, _s);
    return _q.clone();
  }

  set rotation(q: THREE.Quaternion) {
    const parent = this.go.parent;
    if (parent) {
      this.object.quaternion.copy(parent.transform.rotation.invert().multiply(q));
    } else {
      this.object.quaternion.copy(q);
    }
    this.object.updateMatrixWorld(true);
  }

  get lossyScale(): THREE.Vector3 {
    this.worldMatrix(_m).decompose(_p, _q, _s);
    return _s.clone();
  }

  get forward(): THREE.Vector3 {
    return new THREE.Vector3(0, 0, 1).applyQuaternion(this.rotation);
  }

  transformDirection(v: THREE.Vector3): THREE.Vector3 {
    return v.clone().applyQuaternion(this.rotation);
  }

  /**
   * Transform.Translate in local space.
   */
  translate(v: THREE.Vector3): void {
    this.object.position.add(v.clone().applyQuaternion(this.object.quaternion));
  }

  rotateY(degrees: number): void {
    this.object.quaternion.multiply(_q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(degrees)));
  }

  findChild(name: string): GameObject | undefined {
    return this.go.children.find((c) => c.name === name);
  }
}

export class GameObject {
  object = new THREE.Object3D();
  components: Component[] = [];
  children: GameObject[] = [];
  parent: GameObject | null = null;
  transform = new Transform(this);
  destroyed = false;
  activeSelf = true;
  tag = 'Untagged';
  layer = 0;

  constructor(
    public game: Game,
    public name: string,
  ) {
    this.object.name = name;
    this.object.userData.go = this;
  }

  get activeInHierarchy(): boolean {
    return this.activeSelf && !this.destroyed && (!this.parent || this.parent.activeInHierarchy);
  }

  setActive(active: boolean): void {
    this.activeSelf = active;
    this.object.visible = active;
  }

  setParent(parent: GameObject | null, parentObject?: THREE.Object3D): void {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = parent;
    if (parent) parent.children.push(this);
    (parent ? parent.object : parentObject!).add(this.object);
  }

  addComponent<T extends Component>(component: T): T {
    this.components.push(component);
    return component;
  }

  getComponent<T extends Component>(cls: abstract new (...args: any[]) => T): T | undefined {
    return this.components.find((c) => c instanceof cls) as T | undefined;
  }

  getComponents<T extends Component>(cls: abstract new (...args: any[]) => T): T[] {
    return this.components.filter((c) => c instanceof cls) as T[];
  }

  getComponentInChildren<T extends Component>(cls: abstract new (...args: any[]) => T): T | undefined {
    const own = this.getComponent(cls);
    if (own) return own;
    for (const c of this.children) {
      const found = c.getComponentInChildren(cls);
      if (found) return found;
    }
    return undefined;
  }

  *descendants(): Generator<GameObject> {
    yield this;
    for (const c of this.children) yield* c.descendants();
  }
}

/**
 * Unity's Random.Range: int version excludes max, float version includes it.
 */
export function randomRange(min: number, max: number, integer = Number.isInteger(min) && Number.isInteger(max)): number {
  if (integer) return min + Math.floor(Math.random() * (max - min));
  return min + Math.random() * (max - min);
}

/**
 * Unity's Quaternion.LookRotation.
 */
export function lookRotation(forward: THREE.Vector3, up = new THREE.Vector3(0, 1, 0)): THREE.Quaternion {
  if (forward.lengthSq() < 1e-12) return new THREE.Quaternion();
  _m.lookAt(forward, new THREE.Vector3(), up);
  return new THREE.Quaternion().setFromRotationMatrix(_m);
}

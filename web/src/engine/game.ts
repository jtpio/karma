import * as THREE from 'three';
import { Assets } from './assets';
import { batchStatic } from './batching';
import { Component, GameObject, MIRROR, type Data } from './core';
import { Effects } from './effects';
import { Gui } from './gui';
import { Input } from './input';
import { LightManager } from './lights';
import { Navigation } from './navigation';
import { Physics } from './physics';
import { instantiateHierarchy, type HierarchyData } from './scene';
import { Tweens } from './tween';

const STEP = 1 / 60;

THREE.ColorManagement.enabled = false;

/**
 * Patch three.js light falloff to Unity 4's forward-rendering curve.
 */
THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace(
  /float getDistanceAttenuation\([\s\S]*?\n}\n/,
  `float getDistanceAttenuation( const in float lightDistance, const in float cutoffDistance, const in float decayExponent ) {
	if ( cutoffDistance <= 0.0 ) return 1.0;
	float x = pow2( lightDistance / cutoffDistance );
	return ( 1.0 / ( 1.0 + 25.0 * x ) ) * saturate( ( 1.0 - x ) * 8.0 );
}
`,
);

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  /**
   * Root of all game objects, mirrored so children use Unity coordinates.
   */
  world = new THREE.Object3D();
  assets = new Assets();
  input: Input;
  physics = new Physics();
  navigation = new Navigation();
  lights: LightManager;
  gui: Gui;
  effects: Effects;
  tweens = new Tweens();
  listener = new THREE.AudioListener();
  camera: THREE.PerspectiveCamera | null = null;
  roots: GameObject[] = [];
  /**
   * Holds the merged static meshes of the current level.
   */
  private batches = new THREE.Group();
  behaviours: Component[] = [];
  time = 0;
  levelTime = 0;
  frameCount = 0;
  levelIndex = -1;
  /**
   * When true, the page does not advance time by itself (used for frame-exact recording).
   */
  manualClock = false;
  private pendingLevel: number | null = null;
  private accumulator = 0;
  private lastFrame = 0;
  private destroyQueue: GameObject[] = [];
  private loading = false;
  onLevelLoaded?: (index: number) => void;

  /**
   * People farther than this (metres) are not drawn; null draws everyone, as the original did.
   */
  drawDistance: number | null = null;

  /**
   * `mobile` lowers the rendering cost for phones; `record` keeps frames readable for screen capture.
   */
  constructor(
    public container: HTMLElement,
    options: { mobile?: boolean; record?: boolean } = {},
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!options.record });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, options.mobile ? 1.25 : 2));
    if (options.mobile) this.drawDistance = 80;
    container.appendChild(this.renderer.domElement);
    this.world.matrix.copy(MIRROR);
    this.world.matrixAutoUpdate = false;
    this.scene.add(this.world);
    this.world.add(this.batches);
    this.input = new Input(this.renderer.domElement);
    this.gui = new Gui(container, this);
    this.lights = new LightManager(this, options.mobile ? 4 : 10);
    this.effects = new Effects(this);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  get width(): number {
    return this.container.clientWidth;
  }

  get height(): number {
    return this.container.clientHeight;
  }

  resize(): void {
    this.renderer.setSize(this.width, this.height);
    this.effects.resize(this.width, this.height);
    this.gui.resize();
    if (this.camera) {
      this.camera.aspect = this.width / this.height;
      this.camera.updateProjectionMatrix();
    }
  }

  async start(): Promise<void> {
    await Promise.all([this.assets.init(), this.physics.init(), this.navigation.init()]);
    await this.loadLevelNow(0);
    this.lastFrame = performance.now();
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  /**
   * Application.LoadLevel: switch scenes at the end of the current tick.
   */
  loadLevel(index: number): void {
    this.pendingLevel = index;
  }

  private async loadLevelNow(index: number): Promise<void> {
    this.loading = true;
    for (const r of [...this.roots]) this.destroyImmediate(r);
    this.roots = [];
    this.batches.clear();
    this.behaviours = [];
    this.tweens.clear();
    this.physics.reset();
    this.navigation.reset();
    this.lights.reset();
    this.effects.reset();
    this.gui.reset();
    this.camera = null;
    const name = this.assets.manifest.scenes[index];
    const data = await this.assets.loadJSON<HierarchyData>(`scenes/${name}.json`);
    await this.assets.preload(data);
    this.levelIndex = index;
    this.levelTime = 0;
    this.lights.applyRenderSettings(data.settings.RenderSettings ?? {});
    const objects = instantiateHierarchy(this, data, this.world);
    this.world.updateMatrixWorld(true);
    this.roots = objects.filter((o) => !o.parent);
    this.navigation.build(objects);
    this.awake(objects);
    this.world.updateMatrixWorld(true);
    batchStatic(objects, this.batches);
    this.loading = false;
    this.onLevelLoaded?.(index);
  }

  private awake(objects: GameObject[]): void {
    for (const go of objects) {
      for (const c of go.components) {
        if (go.activeInHierarchy) c.awake?.();
        if (c.start || c.update || c.lateUpdate || (c as any).onGUI) this.behaviours.push(c);
      }
    }
  }

  /**
   * Object.Instantiate for a prefab reference ({prefab, o}).
   */
  instantiate(ref: Data, position?: THREE.Vector3, rotation?: THREE.Quaternion): GameObject {
    const data = this.assets.jsonSync<HierarchyData>(ref.prefab);
    const objects = instantiateHierarchy(this, data, this.world, ref.prefab);
    const root = objects[0];
    if (position) root.object.position.copy(position);
    if (rotation) root.object.quaternion.copy(rotation);
    root.object.updateMatrixWorld(true);
    this.roots.push(root);
    this.awake(objects);
    return objects[ref.o ?? 0];
  }

  find(name: string): GameObject | undefined {
    for (const r of this.roots) {
      for (const go of r.descendants()) if (go.name === name && !go.destroyed) return go;
    }
    return undefined;
  }

  destroy(go: GameObject): void {
    if (!go.destroyed) this.destroyQueue.push(go);
  }

  private destroyImmediate(go: GameObject): void {
    for (const d of [...go.descendants()]) {
      if (d.destroyed) continue;
      d.destroyed = true;
      for (const c of d.components) c.onDestroy?.();
    }
    go.object.removeFromParent();
    if (go.parent) go.parent.children.splice(go.parent.children.indexOf(go), 1);
    else this.roots.splice(this.roots.indexOf(go), 1);
  }

  private frame(now: number): void {
    const realDt = Math.min((now - this.lastFrame) / 1000, 0.25);
    this.lastFrame = now;
    if (this.manualClock) return;
    this.advance(realDt);
    this.render(realDt);
  }

  private cullPeople(distance: number): void {
    const eye = this.camera!.getWorldPosition(new THREE.Vector3());
    const p = new THREE.Vector3();
    for (const root of this.roots) {
      if (!root.components.some((c) => c.data.type === 'NavMeshAgent')) continue;
      root.object.visible = root.activeSelf && root.object.getWorldPosition(p).distanceTo(eye) < distance;
    }
  }

  /**
   * Advance the game by dt and draw one frame (manual clock mode).
   */
  step(dt: number): void {
    this.advance(dt);
    this.render(dt);
  }

  /**
   * Run as many fixed 60 Hz ticks as fit in dt. Unity scripts here are frame-rate dependent.
   */
  advance(dt: number): void {
    this.accumulator += dt;
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      if (!this.loading) this.tick(STEP);
    }
  }

  private tick(dt: number): void {
    this.time += dt;
    this.levelTime += dt;
    this.frameCount++;
    this.input.beginTick(dt);
    const list = this.behaviours.filter((c) => !c.gameObject.destroyed);
    this.behaviours = list;
    for (const c of list) {
      if (!c.enabled || !c.gameObject.activeInHierarchy) continue;
      if (!c.started) {
        c.started = true;
        c.start?.();
      }
    }
    for (const c of list) {
      if (c.enabled && c.started && !c.gameObject.destroyed && c.gameObject.activeInHierarchy) c.update?.(dt);
    }
    this.tweens.update(dt);
    this.navigation.update(dt);
    this.physics.step(dt);
    for (const c of list) {
      if (c.enabled && c.started && !c.gameObject.destroyed && c.gameObject.activeInHierarchy) c.lateUpdate?.(dt);
    }
    for (const go of this.destroyQueue.splice(0)) if (!go.destroyed) this.destroyImmediate(go);
    if (this.pendingLevel !== null) {
      const level = this.pendingLevel;
      this.pendingLevel = null;
      this.loadLevelNow(level);
    }
  }

  private render(dt: number): void {
    if (this.loading || !this.camera) return;
    if (this.drawDistance !== null) this.cullPeople(this.drawDistance);
    this.world.updateMatrixWorld(true);
    this.lights.update(this.camera);
    this.gui.begin();
    for (const c of this.behaviours) {
      const g = (c as any).onGUI;
      if (g && c.enabled && c.started && c.gameObject.activeInHierarchy) g.call(c);
    }
    this.gui.end();
    this.effects.render(this.camera, dt);
  }
}

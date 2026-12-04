import * as THREE from 'three';
import { fbxPositionOffset } from './assets';
import { Component, type Data } from './core';
import { register } from './scene';

export class Camera extends Component {
  camera!: THREE.PerspectiveCamera;

  awake(): void {
    const d = this.data;
    this.camera = new THREE.PerspectiveCamera(d['field of view'], this.game.width / this.game.height, d['near clip plane'], d['far clip plane']);
    // Unity cameras look down +Z; three.js cameras look down -Z.
    this.camera.scale.set(1, 1, -1);
    this.gameObject.object.add(this.camera);
    const bg = d.m_BackGroundColor;
    this.game.scene.background = new THREE.Color(bg.r, bg.g, bg.b);
    if (this.enabled && (!this.game.camera || this.gameObject.tag === 'MainCamera')) this.game.camera = this.camera;
    const listener = this.gameObject.components.some((c) => c.data.type === 'AudioListener');
    if (listener) this.camera.add(this.game.listener);
    const sky = this.gameObject.components.find((c) => c.data.type === 'Skybox');
    const skyMat = sky?.data.m_CustomSkybox?.mat;
    if (d.m_ClearFlags === 1 && skyMat) {
      const cube = this.game.assets.skybox(skyMat);
      if (cube) this.game.scene.background = cube;
    }
  }
}

/**
 * Components the game has but that need no runtime behaviour here.
 */
class Passive extends Component {}

export class AudioSource extends Component {
  sound!: THREE.Audio<GainNode | PannerNode>;
  private range: { full: number; silent: number } | null = null;
  private fade = 1;

  /**
   * Fade the sound out between `full` and `silent` metres from the listener (on top of the 3D falloff).
   */
  limitRange(full: number, silent: number): void {
    this.range = { full, silent };
    this.lateUpdate();
  }

  lateUpdate(): void {
    if (!this.range || !this.sound) return;
    const listener = this.game.listener.getWorldPosition(new THREE.Vector3());
    const d = this.gameObject.object.getWorldPosition(new THREE.Vector3()).distanceTo(listener);
    const fade = THREE.MathUtils.clamp((this.range.silent - d) / (this.range.silent - this.range.full), 0, 1);
    if (Math.abs(fade - this.fade) > 0.01 || (fade === 0) !== (this.fade === 0)) {
      this.fade = fade;
      this.sound.setVolume(this.data.m_Volume * fade);
    }
  }

  awake(): void {
    const d = this.data;
    const url = d.m_audioClip?.audio;
    const info = url ? this.game.assets.manifest.audio[url] : null;
    const is3D = info?.is3D ?? true;
    const listener = this.game.listener;
    if (is3D) {
      const p = new THREE.PositionalAudio(listener);
      p.setRefDistance(d.MinDistance);
      p.setMaxDistance(d.MaxDistance);
      p.setDistanceModel(d.rolloffMode === 1 ? 'linear' : 'inverse');
      p.setRolloffFactor(1);
      p.panner.panningModel = 'equalpower';
      this.sound = p;
    } else {
      this.sound = new THREE.Audio(listener);
    }
    this.gameObject.object.add(this.sound);
    const buffer = url ? this.game.assets.audioBuffer(url) : undefined;
    if (buffer) this.sound.setBuffer(buffer);
    this.sound.setLoop(!!d.Loop);
    this.sound.setVolume(d.m_Volume);
    this.sound.setPlaybackRate(d.m_Pitch || 1);
    if (d.m_PlayOnAwake && this.enabled) this.play();
  }

  get isPlaying(): boolean {
    return this.sound.isPlaying;
  }

  /**
   * AudioSource.Play restarts the clip from the beginning.
   */
  play(): void {
    if (!this.sound.buffer || this.gameObject.destroyed) return;
    if (this.sound.isPlaying) this.sound.stop();
    this.sound.play();
  }

  stop(): void {
    if (this.sound.isPlaying) this.sound.stop();
  }

  onDestroy(): void {
    this.stop();
    this.sound.disconnect?.();
  }
}

/**
 * Legacy Animation component driving FBX takes split into Unity clips.
 */
export class Animation extends Component {
  mixer!: THREE.AnimationMixer;
  actions = new Map<string, THREE.AnimationAction>();
  current: THREE.AnimationAction | null = null;

  awake(): void {
    this.mixer = new THREE.AnimationMixer(this.gameObject.object);
    for (const ref of this.data.m_Animations as Data[]) {
      if (!ref?.fbx) continue;
      const clip = this.buildClip(ref.fbx, ref.name);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip.clip);
      if (clip.once) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(ref.name, action);
    }
    const def = this.data.m_Animation?.name;
    if (this.data.m_PlayAutomatically && def) this.play(def);
  }

  private buildClip(fbx: string, name: string): { clip: THREE.AnimationClip; once: boolean } | null {
    const assets = this.game.assets;
    const info = assets.fbxInfo(fbx);
    const take = assets.fbxGroup(fbx)?.animations[0];
    const split = info.clips.find((c) => c.name === name);
    if (!take || !split) return null;
    const key = `__clip:${fbx}:${name}`;
    let cached = (assets as any)[key] as THREE.AnimationClip | undefined;
    if (!cached) {
      const fps = info.fps;
      const sub = resample(take, name, split.firstFrame, split.lastFrame, fps);
      const s = info.globalScale;
      const group = assets.fbxGroup(fbx)!;
      for (const track of sub.tracks) {
        const v = track.values;
        if (track.name.endsWith('.position')) {
          const node = group.getObjectByName(track.name.slice(0, -'.position'.length));
          const o = node ? fbxPositionOffset(node) : new THREE.Vector3();
          for (let i = 0; i < v.length; i += 3) {
            v[i] = -(v[i] + o.x) * s;
            v[i + 1] = (v[i + 1] + o.y) * s;
            v[i + 2] = (v[i + 2] + o.z) * s;
          }
        } else if (track.name.endsWith('.quaternion')) {
          for (let i = 0; i < v.length; i += 4) {
            v[i + 1] = -v[i + 1];
            v[i + 2] = -v[i + 2];
          }
        }
      }
      // Unity drops nodes that carry nothing; skip their tracks to keep three.js quiet.
      const root = this.gameObject.object;
      sub.tracks = sub.tracks.filter((t) => !!root.getObjectByName(THREE.PropertyBinding.parseTrackName(t.name).nodeName));
      cached = sub;
      (assets as any)[key] = sub;
    }
    const wrap = split.wrapMode || this.data.m_WrapMode || 1;
    return { clip: cached, once: wrap !== 2 && wrap !== 4 };
  }

  get isPlaying(): boolean {
    return !!this.current && this.current.isRunning();
  }

  play(name: string): void {
    const action = this.actions.get(name);
    if (!action) return;
    if (this.current === action && action.isRunning()) return;
    for (const a of this.actions.values()) if (a !== action) a.stop();
    action.reset().play();
    this.current = action;
  }

  update(dt: number): void {
    this.mixer.update(dt);
  }
}

/**
 * Cut frames [first, last] out of an FBX take, sampled on every frame like Unity's importer.
 */
function resample(take: THREE.AnimationClip, name: string, first: number, last: number, fps: number): THREE.AnimationClip {
  const frames = Math.max(1, Math.round(last - first) + 1);
  const tracks = take.tracks.map((track) => {
    const interpolant = (track as any).createInterpolant() as THREE.Interpolant;
    const size = track.getValueSize();
    const times = new Float32Array(frames);
    const values = new Float32Array(frames * size);
    for (let f = 0; f < frames; f++) {
      times[f] = f / fps;
      values.set(interpolant.evaluate((first + f) / fps), f * size);
    }
    const Track = track.constructor as new (name: string, times: Float32Array, values: Float32Array) => THREE.KeyframeTrack;
    return new Track(track.name, times, values);
  });
  return new THREE.AnimationClip(name, (frames - 1) / fps, tracks);
}


/**
 * GUITexture: a screen-space image positioned by the transform and pixel inset.
 */
export class GUITexture extends Component {
  img = document.createElement('img');
  pixelInset = { ...this.data.m_PixelInset } as { x: number; y: number; width: number; height: number };

  awake(): void {
    const tex = this.data.m_Texture?.tex;
    if (tex) this.img.src = this.game.assets.url(tex);
    this.img.className = 'gui-texture';
    const c = this.data.m_Color;
    // A 0.5 gray tint means "untinted" in Unity's GUITexture.
    this.img.style.opacity = String(Math.min(1, c.a * 2));
    this.game.gui.root.prepend(this.img);
    this.img.onload = () => this.layout();
  }

  layout(): void {
    const p = this.gameObject.object.position;
    // Like Unity, a zero-sized inset draws nothing (the stock graph starts at width 0).
    const w = this.pixelInset.width;
    const h = this.pixelInset.height;
    const visible = this.enabled && this.gameObject.activeInHierarchy && !this.gameObject.destroyed;
    this.img.style.display = visible ? 'block' : 'none';
    this.img.style.left = `${p.x * this.game.gui.width + this.pixelInset.x}px`;
    this.img.style.bottom = `${p.y * this.game.gui.height + this.pixelInset.y}px`;
    this.img.style.width = `${w}px`;
    this.img.style.height = `${h}px`;
  }

  lateUpdate(): void {
    this.layout();
  }

  onDestroy(): void {
    this.img.remove();
  }
}

export class Terrain extends Component {
  terrainData: Data | null = this.data.m_TerrainData?.terrain ? this.game.assets.jsonSync(this.data.m_TerrainData.terrain) : null;

  awake(): void {
    const t = this.terrainData;
    if (!t) return;
    const n = t.width;
    const heights = new Int16Array(Uint8Array.from(atob(t.heights), (c) => c.charCodeAt(0)).buffer);
    const sx = (n - 1) * t.scale.x;
    const sz = (t.height - 1) * t.scale.z;
    const res = 64;
    const geo = new THREE.PlaneGeometry(sx, sz, res, res);
    geo.rotateX(-Math.PI / 2);
    geo.translate(sx / 2, 0, sz / 2);
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const gx = Math.round((pos.getX(i) / sx) * (n - 1));
      const gz = Math.round((pos.getZ(i) / sz) * (t.height - 1));
      pos.setY(i, (heights[gz * n + gx] / 32766) * t.scale.y);
    }
    geo.computeVertexNormals();
    const splat = t.splats[0];
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    if (splat?.texture?.tex) {
      const tex = this.game.assets.texture(splat.texture.tex).clone();
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(sx / splat.tileSize.x, sz / splat.tileSize.y);
      tex.needsUpdate = true;
      mat.map = tex;
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.gameObject.object.add(mesh);
  }
}

export class MotionBlur extends Component {
  awake(): void {
    this.game.effects.motionBlur = { enabled: this.enabled, amount: this.data.blurAmount };
  }
}

export class NoiseEffect extends Component {
  awake(): void {
    const tex = (ref: Data) => (ref?.tex ? this.game.assets.texture(ref.tex) : undefined);
    this.game.effects.noise.grain = tex(this.data.grainTexture);
    this.game.effects.noise.scratch = tex(this.data.scratchTexture);
    this.game.effects.noise.params = this.data as Record<string, number>;
    this.setEnabled(this.enabled);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.game.effects.noise.enabled = enabled;
  }
}

register('Camera', (go, d) => new Camera(go, d));
register('AudioSource', (go, d) => new AudioSource(go, d));
register('Animation', (go, d) => new Animation(go, d));
register('GUITexture', (go, d) => new GUITexture(go, d));
register('Terrain', (go, d) => new Terrain(go, d));
register('MotionBlur', (go, d) => new MotionBlur(go, d));
register('NoiseEffect', (go, d) => new NoiseEffect(go, d));
for (const t of ['AudioListener', 'Skybox', 'GUILayer', 'FlareLayer']) register(t, (go, d) => new Passive(go, d));

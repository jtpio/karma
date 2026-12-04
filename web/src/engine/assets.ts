import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import type { Data } from './core';

const BASE = `${import.meta.env.BASE_URL}data/`;
const EMPTY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

export type FbxInfo = { url: string; globalScale: number; clips: Data[]; legacy: boolean; fps: number };

/**
 * Loads and caches everything the exporter produced.
 */
export class Assets {
  manifest!: Data;
  private json = new Map<string, Promise<any>>();
  private jsonLoaded = new Map<string, any>();
  private textures = new Map<string, THREE.Texture>();
  private materials = new Map<string, THREE.Material>();
  private fbx = new Map<string, Promise<THREE.Group>>();
  private fbxLoaded = new Map<string, THREE.Group>();
  private audio = new Map<string, Promise<AudioBuffer>>();
  private audioLoaded = new Map<string, AudioBuffer>();
  private geometries = new Map<string, THREE.BufferGeometry>();
  private textureLoader = new THREE.TextureLoader();
  private fbxLoader: FBXLoader;
  private audioLoader = new THREE.AudioLoader();
  fonts = new Map<string, string>();

  constructor() {
    const manager = new THREE.LoadingManager();
    // FBX files point at textures on the artists' disks; the Unity materials supply the real ones.
    manager.setURLModifier((url) => (/\.(png|jpe?g|tga|psd|tiff?|bmp)$/i.test(url) ? EMPTY_PNG : url));
    this.fbxLoader = new FBXLoader(manager);
  }

  async init(): Promise<void> {
    this.manifest = await this.loadJSON('manifest.json');
  }

  url(path: string): string {
    return BASE + path;
  }

  loadJSON<T = any>(path: string): Promise<T> {
    if (!this.json.has(path)) {
      this.json.set(
        path,
        fetch(this.url(path)).then((r) => {
          if (!r.ok) throw new Error(`Cannot load ${path}`);
          return r.json().then((d) => {
            this.jsonLoaded.set(path, d);
            return d;
          });
        }),
      );
    }
    return this.json.get(path)!;
  }

  jsonSync<T = any>(path: string): T {
    const d = this.jsonLoaded.get(path);
    if (d === undefined) throw new Error(`${path} is not preloaded`);
    return d;
  }

  /**
   * Walk exported data and preload every asset it references.
   */
  async preload(data: unknown, seen = new Set<string>()): Promise<void> {
    const jobs: Promise<unknown>[] = [];
    const visit = (v: any): void => {
      if (Array.isArray(v)) return v.forEach(visit);
      if (!v || typeof v !== 'object') return;
      if (typeof v.fbx === 'string' && !seen.has(`fbx:${v.fbx}`)) {
        seen.add(`fbx:${v.fbx}`);
        jobs.push(this.loadFBX(v.fbx));
      }
      if (typeof v.mat === 'string' && !seen.has(`mat:${v.mat}`)) {
        seen.add(`mat:${v.mat}`);
        visit(this.manifest.materials[v.mat]);
      }
      if (typeof v.tex === 'string') this.texture(v.tex);
      if (typeof v.audio === 'string' && !seen.has(`audio:${v.audio}`)) {
        seen.add(`audio:${v.audio}`);
        jobs.push(this.loadAudio(v.audio));
      }
      if (typeof v.font === 'string') jobs.push(this.loadFont(v.font));
      for (const key of ['prefab', 'mesh', 'terrain']) {
        const path = v[key];
        if (typeof path === 'string' && !seen.has(`${key}:${path}`)) {
          seen.add(`${key}:${path}`);
          jobs.push(this.loadJSON(path).then((d) => this.preload(d, seen)));
        }
      }
      for (const key of Object.keys(v)) visit(v[key]);
    };
    visit(data);
    await Promise.all(jobs);
  }

  texture(path: string): THREE.Texture {
    let tex = this.textures.get(path);
    if (!tex) {
      const info = this.manifest.textures[path] ?? {};
      tex = this.textureLoader.load(this.url(path));
      // Unity 4 renders in gamma space: no color conversion anywhere.
      tex.colorSpace = THREE.NoColorSpace;
      tex.anisotropy = 4;
      const wrap = info.wrap === 'clamp' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      tex.wrapS = tex.wrapT = wrap;
      this.textures.set(path, tex);
    }
    return tex;
  }

  material(key: string | null | undefined): THREE.Material {
    const k = key ?? '__default__';
    let mat = this.materials.get(k);
    if (!mat) {
      mat = this.buildMaterial(key ? this.manifest.materials[key] : null);
      this.materials.set(k, mat);
    }
    return mat;
  }

  private buildMaterial(m: Data | null): THREE.Material {
    if (!m) return new THREE.MeshLambertMaterial({ color: 0xffffff, name: 'Default-Diffuse' });
    const color = m.colors?._Color;
    const params: Data = { name: m.name, color: color ? new THREE.Color(color.r, color.g, color.b) : 0xffffff };
    const main = m.textures?._MainTex;
    if (main?.m_Texture?.tex) {
      const tex = this.texture(main.m_Texture.tex).clone();
      tex.repeat.set(main.m_Scale.x, main.m_Scale.y);
      tex.offset.set(main.m_Offset.x, main.m_Offset.y);
      tex.needsUpdate = true;
      params.map = tex;
    }
    const shader: string = m.shader ?? '';
    if (shader.startsWith('Transparent')) {
      params.transparent = true;
      params.opacity = color?.a ?? 1;
    }
    if (shader.includes('Leaves')) {
      params.alphaTest = 0.3;
      params.side = THREE.DoubleSide;
    }
    if (shader === 'VertexLit') {
      const spec = m.colors?._SpecColor;
      const em = m.colors?._Emission;
      return new THREE.MeshPhongMaterial({
        ...params,
        specular: spec ? new THREE.Color(spec.r, spec.g, spec.b) : 0x000000,
        shininess: (m.floats?._Shininess ?? 0.7) * 128,
        emissive: em ? new THREE.Color(em.r, em.g, em.b) : 0x000000,
      });
    }
    if (m.textures?._FrontTex) return new THREE.MeshBasicMaterial({ name: m.name });
    return new THREE.MeshLambertMaterial(params);
  }

  /**
   * Six-sided skybox material as a cube texture.
   */
  skybox(key: string): THREE.CubeTexture | null {
    const m = this.manifest.materials[key];
    if (!m?.textures?._FrontTex) return null;
    const t = (name: string) => this.url(m.textures[name].m_Texture.tex);
    // Unity +X is "Left", Unity +Z is "Front"; the scene root mirrors Z.
    const cube = new THREE.CubeTextureLoader().load([
      t('_LeftTex'),
      t('_RightTex'),
      t('_UpTex'),
      t('_DownTex'),
      t('_BackTex'),
      t('_FrontTex'),
    ]);
    cube.colorSpace = THREE.NoColorSpace;
    return cube;
  }

  fbxInfo(path: string): FbxInfo {
    return this.manifest.fbx[path];
  }

  loadFBX(path: string): Promise<THREE.Group> {
    if (!this.fbx.has(path)) {
      const info = this.fbxInfo(path);
      this.fbx.set(
        path,
        this.fetchFBX(info.url).then((g) => {
          g.updateMatrixWorld(true);
          this.fbxLoaded.set(path, g);
          return g;
        }),
      );
    }
    return this.fbx.get(path)!;
  }

  /**
   * Some static hosts refuse to serve .fbx files; VITE_FBX_AS_JSON=1 reads them from base64 JSON instead.
   */
  private async fetchFBX(url: string): Promise<THREE.Group> {
    if (import.meta.env.VITE_FBX_AS_JSON !== '1') return this.fbxLoader.loadAsync(this.url(url));
    const b64: string = await (await fetch(this.url(`${url}.json`))).json();
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return this.fbxLoader.parse(bytes.buffer, '');
  }

  fbxGroup(path: string): THREE.Group | undefined {
    return this.fbxLoaded.get(path);
  }

  /**
   * Geometry of an FBX mesh node, converted to Unity mesh space.
   * Unity moves each node's origin to its scaling pivot and offsets the vertices to match.
   */
  fbxGeometry(path: string, node: THREE.Object3D): THREE.BufferGeometry | null {
    if (!(node as THREE.Mesh).isMesh) return null;
    const key = `${path}#${node.uuid}`;
    let geo = this.geometries.get(key);
    if (!geo) {
      const s = this.fbxInfo(path).globalScale;
      geo = (node as THREE.Mesh).geometry.clone();
      const pivot = fbxPivot(node);
      geo.translate(-pivot.x, -pivot.y, -pivot.z);
      // Unity imports FBX by negating X; flip the winding to keep faces outward.
      geo.applyMatrix4(new THREE.Matrix4().makeScale(-s, s, s));
      flipWinding(geo);
      geo.computeBoundingSphere();
      this.geometries.set(key, geo);
    }
    return geo;
  }

  meshGeometry(path: string, mesh: Data): THREE.BufferGeometry {
    let geo = this.geometries.get(path);
    if (!geo) {
      geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(mesh.position, 3));
      if (mesh.normal.length) geo.setAttribute('normal', new THREE.Float32BufferAttribute(mesh.normal, 3));
      if (mesh.uv.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(mesh.uv, 2));
      const indices: number[] = [];
      mesh.submeshes.forEach((sub: number[], i: number) => {
        geo!.addGroup(indices.length, sub.length, i);
        for (let t = 0; t < sub.length; t += 3) indices.push(sub[t], sub[t + 1], sub[t + 2]);
      });
      geo.setIndex(indices);
      if (!mesh.normal.length) geo.computeVertexNormals();
      this.geometries.set(path, geo);
    }
    return geo;
  }

  loadAudio(path: string): Promise<AudioBuffer> {
    if (!this.audio.has(path)) {
      this.audio.set(
        path,
        this.audioLoader.loadAsync(this.url(path)).then((b) => {
          this.audioLoaded.set(path, b);
          return b;
        }),
      );
    }
    return this.audio.get(path)!;
  }

  audioBuffer(path: string): AudioBuffer | undefined {
    return this.audioLoaded.get(path);
  }

  async loadFont(path: string): Promise<void> {
    if (this.fonts.has(path)) return;
    const family = `unity-${path.replace(/\W/g, '-')}`;
    this.fonts.set(path, family);
    // Load the bytes with fetch: some hosts only allow fonts from their own font CDN.
    const data = await (await fetch(this.url(path))).arrayBuffer();
    const face = new FontFace(family, data);
    document.fonts.add(await face.load());
  }
}

/**
 * The FBX scaling pivot of a node, in its parent's units (zero when absent).
 */
export function fbxPivot(node: THREE.Object3D | null): THREE.Vector3 {
  const td = node?.userData.transformData;
  const p = td?.scalingPivot ?? td?.rotationPivot;
  return p ? new THREE.Vector3().fromArray(p) : new THREE.Vector3();
}

/**
 * Translation of a node's FBX local transform once Unity has moved its origin to the pivot,
 * minus the parent's pivot shift. Used to convert animated positions.
 */
export function fbxPositionOffset(node: THREE.Object3D): THREE.Vector3 {
  const td = node.userData.transformData ?? {};
  const v = (a?: number[]) => (a ? new THREE.Vector3().fromArray(a) : new THREE.Vector3());
  const rp = v(td.rotationPivot);
  const sp = td.scalingPivot ? v(td.scalingPivot) : rp.clone();
  const inner = v(td.scalingOffset).add(sp).sub(rp).applyQuaternion(node.quaternion);
  return v(td.rotationOffset).add(rp).add(inner).sub(fbxPivot(node.parent));
}

function flipWinding(geo: THREE.BufferGeometry): void {
  const index = geo.getIndex();
  if (index) {
    const a = index.array;
    for (let i = 0; i < a.length; i += 3) [a[i + 1], a[i + 2]] = [a[i + 2], a[i + 1]];
    index.needsUpdate = true;
    return;
  }
  for (const attr of Object.values(geo.attributes) as THREE.BufferAttribute[]) {
    const n = attr.itemSize;
    const a = attr.array;
    for (let v = 0; v < attr.count; v += 3) {
      for (let k = 0; k < n; k++) {
        const i1 = (v + 1) * n + k;
        const i2 = (v + 2) * n + k;
        [a[i1], a[i2]] = [a[i2], a[i1]];
      }
    }
    attr.needsUpdate = true;
  }
}

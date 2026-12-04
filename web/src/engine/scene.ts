import * as THREE from 'three';
import { Component, GameObject, type Data } from './core';
import type { Game } from './game';
import { builtinGeometry } from './primitives';

export type HierarchyData = { source: string; settings: Data; objects: Data[] };
export type ComponentFactory = (go: GameObject, data: Data, ctx: InstantiateContext) => Component | null;

const registry = new Map<string, ComponentFactory>();

/**
 * Register a component class for a Unity component or script name.
 */
export function register(type: string, factory: ComponentFactory): void {
  registry.set(type, factory);
}

export type InstantiateContext = {
  game: Game;
  data: HierarchyData;
  objects: GameObject[];
  prefabPath?: string;
  /**
   * Resolve a reference ({o, c?}) inside the same file.
   */
  ref(ref: Data | null): GameObject | Component | null;
};

export class MeshRenderer extends Component {
  meshes: THREE.Mesh[] = [];
  geometry: THREE.BufferGeometry | null = null;

  setVisible(visible: boolean): void {
    for (const m of this.meshes) m.visible = visible && this.enabled;
  }
}

/**
 * Build GameObjects from exported scene or prefab data.
 */
export function instantiateHierarchy(game: Game, data: HierarchyData, parent: THREE.Object3D, prefabPath?: string): GameObject[] {
  const objects: GameObject[] = [];
  const fbxNodes = new Map<number, { path: string; node: THREE.Object3D }>();
  const used = new Set<THREE.Object3D>();

  data.objects.forEach((od, i) => {
    const go = new GameObject(game, od.name);
    go.activeSelf = od.active;
    go.object.visible = od.active;
    go.tag = od.tag;
    go.layer = od.layer;
    (go as any).static = od.static !== 0;
    const t = od.t;
    go.object.position.set(t[0], t[1], t[2]);
    go.object.quaternion.set(t[3], t[4], t[5], t[6]);
    go.object.scale.set(t[7], t[8], t[9]);
    if (od.parent === null) go.setParent(null, parent);
    else go.setParent(objects[od.parent]);
    objects.push(go);

    const fbx = od.fbxNode;
    if (fbx) {
      const group = game.assets.fbxGroup(fbx.fbx);
      let node: THREE.Object3D | undefined;
      if (fbx.name === '//RootNode') node = group;
      else {
        const p = od.parent !== null ? fbxNodes.get(od.parent) : undefined;
        if (p && p.path === fbx.fbx) node = p.node.children.find((c) => c.name === od.name && !used.has(c));
      }
      if (node && group) {
        used.add(node);
        fbxNodes.set(i, { path: fbx.fbx, node });
      }
    }
  });

  linkFbxNodes(game, data, objects, fbxNodes, used);

  const ctx: InstantiateContext = {
    game,
    data,
    objects,
    prefabPath,
    ref(ref) {
      if (!ref || ref.o === undefined || ref.prefab) return null;
      const go = objects[ref.o];
      if (ref.c === undefined) return go;
      return (go as any).__byIndex?.[ref.c] ?? null;
    },
  };

  data.objects.forEach((od, i) => {
    const go = objects[i];
    const byIndex: (Component | null)[] = [];
    (go as any).__byIndex = byIndex;
    const filter = od.components.find((c: Data) => c.type === 'MeshFilter');
    for (const cd of od.components) {
      let comp: Component | null = null;
      if (cd.type === 'MeshRenderer') comp = buildMeshRenderer(game, go, cd, filter, fbxNodes.get(i));
      else {
        const factory = registry.get(cd.type);
        comp = factory ? factory(go, cd, ctx) : null;
      }
      if (comp) go.addComponent(comp);
      byIndex.push(comp);
    }
  });
  return objects;
}

/**
 * Some FBX .meta files in the project are stale and miss mesh IDs; Unity names a mesh after its node.
 */
function meshName(ref: Data, objectName: string): string {
  return /^\d+$/.test(ref.name) ? objectName : ref.name;
}

/**
 * Prefab assets do not record which FBX node each object came from. Recover it by
 * matching the names on the path from each FBX mesh up to the FBX root.
 */
function linkFbxNodes(
  game: Game,
  data: HierarchyData,
  objects: GameObject[],
  fbxNodes: Map<number, { path: string; node: THREE.Object3D }>,
  used: Set<THREE.Object3D>,
): void {
  const index = new Map(objects.map((o, i) => [o, i]));
  data.objects.forEach((od, i) => {
    if (fbxNodes.has(i)) return;
    const ref = od.components.find((c: Data) => c.type === 'MeshFilter')?.m_Mesh;
    if (!ref?.fbx) return;
    const group = game.assets.fbxGroup(ref.fbx);
    if (!group) return;
    const name = meshName(ref, od.name);
    const candidates: THREE.Object3D[] = [];
    group.traverse((o) => {
      if (o.name === name && !used.has(o)) candidates.push(o);
    });
    for (const cand of candidates) {
      const pairs: [number, THREE.Object3D][] = [];
      let node: THREE.Object3D | null = cand;
      let go: GameObject | null = objects[i];
      while (node && node !== group && go && go.name === node.name) {
        pairs.push([index.get(go)!, node]);
        node = node.parent;
        go = go.parent;
      }
      if (node !== group || !go) continue;
      for (const [k, n] of pairs) {
        if (fbxNodes.has(k)) continue;
        fbxNodes.set(k, { path: ref.fbx, node: n });
        used.add(n);
      }
      break;
    }
  });
}

function buildMeshRenderer(
  game: Game,
  go: GameObject,
  data: Data,
  filter: Data | undefined,
  fbxNode: { path: string; node: THREE.Object3D } | undefined,
): MeshRenderer {
  const r = new MeshRenderer(go, data);
  const meshRef = filter?.m_Mesh;
  let geo: THREE.BufferGeometry | null = null;
  if (meshRef?.builtin) geo = builtinGeometry(meshRef.builtin);
  else if (meshRef?.fbx) {
    let node: THREE.Object3D | undefined = fbxNode && fbxNode.path === meshRef.fbx ? fbxNode.node : undefined;
    if (!node || !(node as THREE.Mesh).isMesh) node = game.assets.fbxGroup(meshRef.fbx)?.getObjectByName(meshName(meshRef, go.name));
    if (node) geo = game.assets.fbxGeometry(meshRef.fbx, node);
  } else if (meshRef?.mesh) {
    geo = game.assets.meshGeometry(meshRef.mesh, game.assets.jsonSync(meshRef.mesh));
  }
  r.geometry = geo;
  if (!geo) return r;
  const mats = (data.m_Materials as Data[]).map((m) => game.assets.material(m?.mat));
  const groups = geo.groups.length;
  const mesh = new THREE.Mesh(geo, groups > 1 ? mats : mats[0] ?? game.assets.material(null));
  mesh.castShadow = !!data.m_CastShadows;
  mesh.receiveShadow = !!data.m_ReceiveShadows;
  mesh.visible = r.enabled;
  if ((go as any).static) {
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
  }
  go.object.add(mesh);
  r.meshes.push(mesh);
  return r;
}

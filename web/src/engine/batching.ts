import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MIRROR, type GameObject } from './core';
import { MeshRenderer } from './scene';

/**
 * Like Unity's static batching: merge the meshes of objects that can never move and share a material,
 * so the city draws in a few calls. Physics and navigation keep the original meshes.
 */
export function batchStatic(objects: GameObject[], parent: THREE.Object3D): number {
  const groups = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const unity = new THREE.Matrix4();
  for (const go of objects) {
    if (!go.activeInHierarchy || moves(go)) continue;
    const renderer = go.getComponent(MeshRenderer);
    if (!renderer?.enabled) continue;
    for (const mesh of renderer.meshes) {
      const material = mesh.material;
      if (!mesh.visible || Array.isArray(material) || material.transparent) continue;
      mesh.updateWorldMatrix(true, false);
      unity.multiplyMatrices(MIRROR, mesh.matrixWorld);
      const geo = clean(mesh.geometry);
      geo.applyMatrix4(unity);
      // A mirrored object rendered with flipped faces; baking the mirror needs the winding flipped.
      if (unity.determinant() < 0) flipWinding(geo);
      let list = groups.get(material);
      if (!list) groups.set(material, (list = []));
      list.push(geo);
      mesh.visible = false;
    }
  }
  let batches = 0;
  for (const [material, geos] of groups) {
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = '';
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    parent.add(mesh);
    batches++;
  }
  return batches;
}

/**
 * Objects with a script, an animation or a body (on themselves or a parent) may move, so they stay separate.
 */
function moves(go: GameObject): boolean {
  for (let o: GameObject | null = go; o; o = o.parent) {
    if (o.components.some((c) => c.update || c.lateUpdate || DYNAMIC.has(c.data.type))) return true;
  }
  return false;
}

const DYNAMIC = new Set(['Animation', 'Rigidbody', 'NavMeshAgent', 'CharacterController']);

/**
 * Non-indexed copy with only the attributes every merged mesh shares.
 */
function clean(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(geo.attributes)) {
    if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
  }
  const count = geo.getAttribute('position').count;
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  if (!geo.getAttribute('uv')) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  geo.clearGroups();
  return geo;
}

function flipWinding(geo: THREE.BufferGeometry): void {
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
  }
}

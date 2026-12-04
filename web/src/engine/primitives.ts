import * as THREE from 'three';

const cache = new Map<string, THREE.BufferGeometry>();

/**
 * Unity's built-in meshes, with Unity's UV layout where it shows (cube, plane, quad).
 */
export function builtinGeometry(name: string): THREE.BufferGeometry {
  let geo = cache.get(name);
  if (!geo) {
    geo = create(name);
    cache.set(name, geo);
  }
  return geo;
}

function create(name: string): THREE.BufferGeometry {
  switch (name) {
    case 'Cube':
      return cube();
    case 'Sphere':
      return new THREE.SphereGeometry(0.5, 24, 16);
    case 'Cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 2, 20);
    case 'Capsule':
      return new THREE.CapsuleGeometry(0.5, 1, 8, 16);
    case 'Plane':
      return plane();
    case 'Quad':
      return quad();
    default:
      return new THREE.BoxGeometry(1, 1, 1);
  }
}

function cube(): THREE.BufferGeometry {
  const h = 0.5;
  const v = [
    [h, -h, h], [-h, -h, h], [h, h, h], [-h, h, h],
    [h, h, -h], [-h, h, -h], [h, -h, -h], [-h, -h, -h],
    [h, h, h], [-h, h, h], [h, h, -h], [-h, h, -h],
    [h, -h, -h], [h, -h, h], [-h, -h, h], [-h, -h, -h],
    [-h, -h, h], [-h, h, h], [-h, h, -h], [-h, -h, -h],
    [h, -h, -h], [h, h, -h], [h, h, h], [h, -h, h],
  ];
  const uv = [
    [0, 0], [1, 0], [0, 1], [1, 1],
    [0, 1], [1, 1], [0, 1], [1, 1],
    [0, 0], [1, 0], [0, 0], [1, 0],
    [0, 0], [0, 1], [1, 1], [1, 0],
    [0, 0], [0, 1], [1, 1], [1, 0],
    [0, 0], [0, 1], [1, 1], [1, 0],
  ];
  const tris = [0, 2, 3, 0, 3, 1, 8, 4, 5, 8, 5, 9, 10, 6, 7, 10, 7, 11, 12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v.flat(), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv.flat(), 2));
  geo.setIndex(tris);
  // Faces must not share normals, so expand before computing them.
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

function plane(): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= 10; j++) {
    for (let i = 0; i <= 10; i++) {
      const x = 5 - i;
      const z = 5 - j;
      pos.push(x, 0, z);
      uv.push(i / 10, j / 10);
    }
  }
  for (let j = 0; j < 10; j++) {
    for (let i = 0; i < 10; i++) {
      const a = j * 11 + i;
      const b = a + 1;
      const c = a + 11;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function quad(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  geo.setIndex([0, 2, 1, 2, 3, 1]);
  geo.computeVertexNormals();
  return geo;
}

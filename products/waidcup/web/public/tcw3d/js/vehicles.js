import * as THREE from 'three';
import { addBox, PARKING } from './collision.js';

// Each section describes a slice through the car, tail to nose. The sections
// share their vertices so paint highlights flow across the curved panels.
function loft(sections) {
  const positions = [],
    indices = [];
  const count = sections[0].length;
  for (const ring of sections) {
    const first = positions.length / 3;
    for (const point of ring) positions.push(...point);
    if (!first) continue;
    for (let i = 0; i < count; i++) {
      const a = first + i,
        b = first + ((i + 1) % count);
      indices.push(a - count, a, b, b, b - count, a - count);
    }
  }
  const last = positions.length / 3 - count;
  for (let i = 1; i < count - 1; i++) indices.push(0, i, i + 1, last, last + i + 1, last + i);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function mirror(side) {
  return [
    ...side,
    ...side
      .slice()
      .reverse()
      .map(([x, y, z]) => [x, y, -z]),
  ];
}

const axles = [-1.36, 1.36];

function bodyShell() {
  const rings = [];
  for (let i = 0; i <= 88; i++) {
    const x = -2.2 + i * 0.05;
    const end = Math.max(0, (Math.abs(x) - 1.85) / 0.35);
    const arch = Math.abs(Math.abs(x) - 1.36);
    const floor = arch <= 0.35 ? 0.335 + Math.sqrt(Math.max(0, 0.37 ** 2 - arch ** 2)) : 0.165;
    const roof = 1.015 - Math.max(x - 0.75, 0) * 0.115 - end * end * 0.084;
    const w = 0.89 + 0.022 * Math.exp(-arch * arch * 8) - 0.165 * end ** 3;
    rings.push(
      mirror([
        [x, floor, w - 0.08],
        [x, floor + 0.014, w - 0.012],
        [x, Math.max(floor + 0.04, roof - 0.26), w],
        [x, roof - 0.14, w + 0.005],
        [x, roof - 0.065, w - 0.022],
        [x, roof - 0.023, w - 0.076],
        [x, roof, w - 0.2],
        [x, roof + 0.017, 0.19],
      ]),
    );
  }
  return loft(rings);
}

// Rounded lamp covers, mirrors and trim. The inset core has a circular bevel.
function roundedBlock() {
  const geometry = new THREE.BoxGeometry(1, 1, 1, 4, 4, 4);
  const { position, normal } = geometry.attributes;
  const v = new THREE.Vector3(),
    core = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    core.copy(v).clampScalar(-0.25, 0.25);
    v.sub(core).normalize();
    normal.setXYZ(i, v.x, v.y, v.z);
    v.multiplyScalar(0.25).add(core);
    position.setXYZ(i, v.x, v.y, v.z);
  }
  return geometry;
}

function canopy(estate) {
  const rear = estate ? -1.45 : -0.94,
    top = estate ? 1.58 : 1.455;
  const profile = [
    [estate ? -1.92 : -1.79, 1.02, 0.79],
    [rear - 0.17, top - 0.095, 0.695],
    [rear, top - 0.032, 0.66],
    [-0.55, top, 0.648],
    [0.06, top - 0.018, 0.65],
    [0.25, top - 0.055, 0.667],
    [1.04, 1.0, 0.8],
    [1.09, 0.96, 0.805],
  ];
  const glass = loft(
    profile.map(([x, y, w]) =>
      mirror([
        [x, 0.943, 0.816],
        [x, 0.99, 0.821],
        [x, Math.max(y - 0.055, 1), w + 0.05],
        [x, y, w],
        [x, y + 0.033, w * 0.72],
        [x, y + 0.047, 0.2],
      ]),
    ),
  );
  const roof = loft(
    profile.slice(1, 6).map(([x, y, w]) =>
      mirror([
        [x, y - 0.057, w + 0.058],
        [x, y + 0.012, w + 0.018],
        [x, y + 0.05, w * 0.75],
        [x, y + 0.069, 0.18],
      ]),
    ),
  );
  return { glass, roof, rear, top };
}

export const parkedCars = [
  // Bay, paint, estate body, direction, wheelbase scale.
  [1, 0xc5cccf, 1, 1, 1.05],
  [2, 0x24394e, 0, -1, 1],
  [4, 0x7b2221, 1, 1, 1.02],
  [8, 0xf1f0e9, 0, -1, 0.97],
  [9, 0x48515c, 1, 1, 1.06],
  [13, 0x184568, 0, 1, 0.98],
  [16, 0xd3d7d4, 1, -1, 1.01],
].map(([bay, color, type, dir, scale]) => ({ z: -36 + bay * 2.75 + 1.35, color, type, dir, scale }));

export function buildCars(scene) {
  const paint = new THREE.MeshStandardMaterial({ metalness: 0.48, roughness: 0.24 });
  const windowGlass = new THREE.MeshStandardMaterial({ metalness: 0.36, roughness: 0.12 });
  const plastic = new THREE.MeshStandardMaterial({ roughness: 0.68 });
  const alloy = new THREE.MeshStandardMaterial({ metalness: 0.7, roughness: 0.26 });
  const rubber = 0x16191e,
    chrome = 0xd3d6d3,
    trim = 0x20252b;
  const body = bodyShell(),
    block = roundedBlock();
  const styles = [canopy(false), canopy(true)];
  const tire = new THREE.TorusGeometry(0.263, 0.076, 10, 32);
  const hub = new THREE.CylinderGeometry(0.21, 0.21, 0.024, 28);
  const rim = new THREE.TorusGeometry(0.208, 0.013, 6, 28);
  const local = new THREE.Object3D(),
    car = new THREE.Object3D();
  const batches = new Map();
  function put(geometry, material, color, x, y, z, w = 1, h = 1, d = 1, rx = 0, ry = 0, rz = 0) {
    const key = geometry.id + '/' + material.id;
    if (!batches.has(key)) batches.set(key, { geometry, material, parts: [] });
    local.position.set(x, y, z);
    local.scale.set(w, h, d);
    local.rotation.set(rx, ry, rz);
    local.updateMatrix();
    batches.get(key).parts.push({ color, matrix: new THREE.Matrix4().multiplyMatrices(car.matrix, local.matrix) });
  }
  function wheels(side) {
    for (const x of axles) {
      const z = 0.81 * side;
      put(tire, plastic, rubber, x, 0.34, z, 1, 1, 1.47);
      put(hub, plastic, 0x303337, x, 0.34, 0.893 * side, 1, 1, 1, Math.PI / 2);
      put(rim, alloy, chrome, x, 0.34, 0.91 * side);
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI) / 5;
        put(block, alloy, chrome, x, 0.34, 0.911 * side, 0.4, 0.032, 0.014, 0, 0, a);
      }
      put(hub, alloy, 0x888d92, x, 0.34, 0.92 * side, 0.23, 1, 0.23, Math.PI / 2);
    }
  }
  function details(side, color, style) {
    const { top, rear } = style;
    // A-, B- and C-pillars, mirror, handles and door sills.
    const pillar = (x1, x2, material, tint, w) => {
      const dy = top - 1.02,
        dz = -side * 0.134;
      put(
        block,
        material,
        tint,
        (x1 + x2) / 2,
        (top + 0.935) / 2,
        side * 0.773,
        w,
        Math.hypot(x2 - x1, dy, dz) + 0.06,
        0.07,
        Math.atan2(dz, dy),
        0,
        -Math.atan2(x2 - x1, Math.hypot(dy, dz)),
      );
    };
    pillar(1.035, 0.22, paint, color, 0.08);
    pillar(-0.22, -0.31, plastic, trim, 0.11);
    pillar(rear - 0.39, rear, paint, color, 0.16);
    put(block, alloy, chrome, -0.35, 0.977, side * 0.828, 2.69, 0.025, 0.036);
    put(block, alloy, chrome, 0, 0.26, side * 0.891, 1.8, 0.024, 0.018);
    put(block, plastic, trim, 0.72, 1.055, side * 0.9, 0.15, 0.055, 0.21);
    put(block, paint, color, 0.72, 1.102, side * 0.986, 0.18, 0.108, 0.17);
    put(block, plastic, rubber, 0, 0.184, side * 0.863, 1.96, 0.075, 0.065);
    for (const x of [-1.13, -0.11]) put(block, alloy, chrome, x, 0.843, side * 0.908, 0.18, 0.035, 0.035);
    put(block, plastic, 0x202632, -0.224, 0.566, side * 0.893, 0.009, 0.64, 0.014);
    // Split lights wrapping around the corners.
    for (const front of [-1, 1]) {
      const head = front === 1;
      const x = front * 2.164,
        y = head ? 0.653 : 0.756;
      const angle = front * side * 0.17;
      put(block, plastic, trim, x, y, side * 0.55, 0.119, 0.14, 0.434, 0, angle);
      put(
        block,
        alloy,
        head ? 0xe1edf0 : 0xa70916,
        x + front * 0.034,
        y,
        side * 0.55,
        0.104,
        0.114,
        0.401,
        0,
        angle,
      );
      put(
        block,
        plastic,
        head ? 0xf9ffff : 0xff3933,
        x + front * 0.09,
        y + 0.016,
        side * 0.55,
        0.015,
        0.022,
        0.337,
        0,
        angle,
      );
    }
    wheels(side);
  }
  for (const { z, color, type, dir, scale } of parkedCars) {
    car.position.set(52, PARKING.height, z);
    car.rotation.y = dir === 1 ? 0 : Math.PI;
    car.scale.set(scale, 1, 1);
    car.updateMatrix();
    addBox(52 - 2.2 * scale, z - 0.93, 52 + 2.2 * scale, z + 0.93, PARKING.height + styles[type].top + 0.07);
    put(body, paint, color, 0, 0, 0);
    put(styles[type].glass, windowGlass, 0x203340, 0, 0, 0);
    put(styles[type].roof, paint, color, 0, 0, 0);
    put(block, plastic, trim, -2.2, 0.25, 0, 0.065, 0.164, 1.32);
    put(block, plastic, trim, -2.209, 0.78, 0, 0.055, 0.034, 1.28);
    put(block, alloy, chrome, -2.213, 0.827, 0, 0.039, 0.018, 1.24);
    put(block, plastic, rubber, 2.2, 0.48, 0, 0.045, 0.29, 1.12);
    for (let i = 0; i < 4; i++) put(block, alloy, 0x535a62, 2.226, 0.39 + i * 0.055, 0, 0.014, 0.015, 1.01);
    for (const side of [-1, 1]) {
      details(side, color, styles[type]);
      put(block, plastic, trim, side * 2.122, 0.238, 0, 0.16, 0.11, 1.48);
      put(block, plastic, trim, side * 2.222, side === 1 ? 0.48 : 0.65, 0, 0.048, 0.154, 0.481);
      put(block, plastic, 0xf2f1e9, side * 2.25, side === 1 ? 0.48 : 0.65, 0, 0.018, 0.117, 0.43);
    }
  }
  for (const { geometry, material, parts } of batches.values()) {
    const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
    parts.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, new THREE.Color(color));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }
  return [paint, windowGlass, alloy];
}

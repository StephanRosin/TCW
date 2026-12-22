import * as THREE from 'three';
import {
  CLUB_ROUTE,
  GARDEN,
  GROTTO_WALK,
  PARKING,
  PRACTICE,
  STAND,
  addBox,
  groundHeight,
  lawnHeight,
} from './collision.js';
import { ENC, netMesh } from './tennis.js';
import { pbr } from './textures.js';

const steel = 0x24433c;

// The visible slope and the walking surface use the same heights.
export function buildParkingAccess(scene, box) {
  const { maxX, minZ, maxZ, h } = GROTTO_WALK;
  const length = PARKING.rampEnd - maxX;
  const depth = maxZ - minZ;
  const geometry = new THREE.BoxGeometry(length, h, depth);
  const vertices = geometry.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    if (vertices.getX(i) > 0 && vertices.getY(i) > 0) vertices.setY(i, PARKING.height - h / 2);
  }
  geometry.computeVertexNormals();
  const ramp = new THREE.Mesh(geometry, pbr({ dir: 'assets/textures/paving', repeat: [1.6, 1], color: 0xfff4e1 }));
  ramp.position.set(maxX + length / 2, h / 2, PARKING.z);
  ramp.receiveShadow = true;
  scene.add(ramp);
  for (const z of [minZ, maxZ]) {
    addBox(maxX, z - 0.05, PARKING.rampEnd, z + 0.05, h + 0.86);
    for (let i = 0; i <= 4; i++) {
      const x = maxX + (length * i) / 4;
      box(x, groundHeight(x, PARKING.z), z, 0.065, 0.86, 0.065, steel);
    }
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(Math.hypot(length, h - PARKING.height), 0.075, 0.075),
      new THREE.MeshStandardMaterial({ color: steel }),
    );
    rail.position.set(maxX + length / 2, (h + PARKING.height) / 2 + 0.86, z);
    rail.rotation.z = Math.atan2(PARKING.height - h, length);
    scene.add(rail);
  }
  buildTrail(scene);
}

// Small red wayfinding dots with a light rim for contrast in shade.
function buildTrail(scene) {
  const stamps = [];
  const stamp = new THREE.Object3D();
  for (let i = 1; i < CLUB_ROUTE.length; i++) {
    const [x, z] = CLUB_ROUTE[i - 1];
    const [endX, endZ] = CLUB_ROUTE[i];
    const steps = Math.round(Math.hypot(endX - x, endZ - z) / 1.28);
    for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
      const px = x + ((endX - x) * j) / steps;
      const pz = z + ((endZ - z) * j) / steps;
      stamp.position.set(px, groundHeight(px, pz) + 0.023, pz);
      const slope = (groundHeight(px + 0.1, pz) - groundHeight(px - 0.1, pz)) / 0.2;
      stamp.rotation.set(-Math.PI / 2, 0, Math.atan(slope), 'ZXY');
      stamp.updateMatrix();
      stamps.push(stamp.matrix.clone());
    }
  }
  for (const [geometry, color] of [
    [new THREE.CircleGeometry(0.135, 24), 0xef283b],
    [new THREE.RingGeometry(0.135, 0.158, 24), 0xfff5dc],
  ]) {
    const dots = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshBasicMaterial({ color, toneMapped: false }),
      stamps.length,
    );
    stamps.forEach((matrix, index) => dots.setMatrixAt(index, matrix));
    scene.add(dots);
  }
}

function buildLawn(scene) {
  const width = GARDEN.maxX - GARDEN.minX;
  const depth = GARDEN.maxZ - GARDEN.minZ;
  const lawn = new THREE.PlaneGeometry(width, depth, width * 2, depth * 2);
  lawn.rotateX(-Math.PI / 2);
  lawn.translate(GARDEN.minX + width / 2, 0, GARDEN.minZ + depth / 2);
  const vertices = lawn.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    vertices.setY(i, lawnHeight(vertices.getX(i), vertices.getZ(i)));
  }
  lawn.computeVertexNormals();
  const grass = new THREE.Mesh(
    lawn,
    pbr({ dir: 'assets/textures/grass', color: 0xb5dd80, repeat: [width / 6, depth / 6] }),
  );
  grass.receiveShadow = true;
  scene.add(grass);
}

function buildStand(box) {
  const { rows, run, rise, frontX, minZ, maxZ } = STAND;
  for (let i = 0; i < rows; i++) {
    const x = frontX - (i + 0.5) * run;
    const z = (minZ + maxZ) / 2;
    const top = (i + 1) * rise;
    box(x, 0, z, run, top - 0.08, maxZ - minZ, 0xa49581);
    box(x, top - 0.08, z, run, 0.08, maxZ - minZ, 0xb28559);
  }
}

function buildBoccia(scene, box) {
  const x = -63,
    z = -7,
    w = 3.7,
    length = 19,
    y = GARDEN.h;
  box(x, y, z, w, 0.025, length, 0xd6bc94);
  for (const side of [-1, 1]) {
    box(x + side * (w / 2 + 0.08), y, z, 0.16, 0.16, length + 0.32, 0x81543b);
    box(x, y, z + side * (length / 2 + 0.08), w, 0.16, 0.16, 0x81543b);
    box(x, y + 0.025, z + side * 6.5, w, 0.008, 0.045, 0xf5eee1);
  }
  // Pallino and two pairs of bocce on the gravel.
  for (const [dx, dz, color, radius] of [
    [0.15, 5.9, 0xffefc8, 0.035],
    [0.45, 5.7, 0xbf4238, 0.065],
    [-0.6, 4.8, 0xbf4238, 0.065],
    [-0.2, 6.1, 0x285f73, 0.065],
    [0.8, 6.7, 0x285f73, 0.065],
  ]) {
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 12, 8),
      new THREE.MeshStandardMaterial({ color }),
    );
    ball.position.set(x + dx, y + 0.025 + radius, z + dz);
    ball.castShadow = true;
    scene.add(ball);
  }
}

export function buildGarden(scene, box, solid) {
  buildLawn(scene);
  buildStand(box);
  buildBoccia(scene, box);
  const { minX, maxX, minZ, maxZ, h, gate } = PRACTICE;
  const width = maxX - minX,
    depth = maxZ - minZ;
  const cx = (minX + maxX) / 2,
    cz = (minZ + maxZ) / 2;
  box(cx, h - 0.015, cz, width, 0.03, depth, 0x227eb1);

  // The wall has a single service target on the blue surface, without a net.
  for (const z of [cz - 4.1, cz + 4.1]) box(minX + 6.25, h + 0.016, z, 12.5, 0.008, 0.05, 0xe2e9e6);
  box(minX + 3.35, h + 0.016, cz, 6.7, 0.008, 0.05, 0xe2e9e6);
  for (const x of [minX + 6.7, minX + 12.5]) box(x, h + 0.016, cz, 0.05, 0.008, 8.2, 0xe2e9e6);

  // Rebound wall at the wooded end with a stripe at net height.
  solid(minX + 0.16, h, cz, 0.32, 3.65, depth, 0x185880);
  box(minX + 0.34, h + 0.91, cz, 0.05, 0.07, depth, 0xfafafa);
  box(minX + 0.16, h + 3.65, cz, 0.4, 0.08, depth + 0.1, steel);
  for (let i = 0; i <= 4; i++) solid(minX - 0.08, h, minZ + 0.1 + (i * (depth - 0.2)) / 4, 0.2, 3.65, 0.16, steel);

  function fence(x1, z1, x2, z2, height, base = h) {
    const length = Math.hypot(x2 - x1, z2 - z1);
    const mesh = netMesh(length, height);
    mesh.position.set((x1 + x2) / 2, base + height / 2, (z1 + z2) / 2);
    if (x1 === x2) mesh.rotation.y = Math.PI / 2;
    scene.add(mesh);
    const segments = Math.ceil(length / 2.4);
    for (let i = 0; i <= segments; i++) {
      box(x1 + ((x2 - x1) * i) / segments, base, z1 + ((z2 - z1) * i) / segments, 0.07, height, 0.07, steel);
    }
    box(mesh.position.x, base + height - 0.05, mesh.position.z, x2 - x1 + 0.055, 0.05, z2 - z1 + 0.055, steel);
    addBox(x1 - 0.035, z1 - 0.035, x2 + 0.035, z2 + 0.035, base + height);
  }
  for (const z of [minZ, maxZ]) fence(minX + 0.32, z, maxX, z, 1.5);
  // Both ends of the low terrace-facing fence stay open.
  fence(maxX, minZ + gate, maxX, maxZ - gate, 0.8);

  // Carry the top of the court fence straight across the bank, then turn
  // along the forest edge to the back corner of the rebound wall.
  fence(minX, ENC.maxZ, ENC.minX, ENC.maxZ, ENC.fenceHeight, 0);
  fence(minX, maxZ, minX, ENC.maxZ, ENC.fenceHeight, 0);

  const seat = GARDEN.h;
  solid(-63, seat, -21, 3, 0.42, 0.65, 0x8a5a33);
  for (let j = 0; j < 3; j++) box(-63, seat + 0.42, -21.2 + j * 0.23, 3.1, 0.07, 0.2, 0xbd905a);
}

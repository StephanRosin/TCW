import * as THREE from 'three';
import { loadTex } from './textures.js';
import { parkedCars } from './vehicles.js';
import { addBox, groundHeight, SHRUBS } from './collision.js';

// Fixed seed: trees stay in the same places on a return visit.
function randomSource() {
  let state = 1979;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function foliageTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const random = randomSource();
  // A spray is made of clusters of individual leaves, with gaps between
  // the outer twigs. Dark undergrowth and pale tips give each spray depth.
  for (let i = 0; i < 116; i++) {
    const angle = i * 2.4;
    const radius = Math.sqrt(random()) * (88 + 13 * Math.sin(angle * 5));
    const x = 128 + radius * Math.cos(angle),
      y = 128 + radius * Math.sin(angle);
    const shade = 35 + random() * 36;
    for (let j = 0; j < 16; j++) {
      const a = angle + j * 2.4,
        d = random() * 25;
      const light = shade + d * 0.9 + random() * 14;
      ctx.fillStyle = 'hsl(68, 16%, ' + light + '%)';
      ctx.beginPath();
      ctx.ellipse(
        x + Math.cos(a) * d,
        y + Math.sin(a) * d,
        2.4 + random() * 3.8,
        1.35 + random() * 1.9,
        a + 0.42,
        0,
        2 * Math.PI,
      );
      ctx.fill();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function batch(scene, geometry, material, shadows = true) {
  const matrices = [],
    colors = [];
  const transform = new THREE.Object3D();
  function add(x, y, z, w, h, d, color, rx = 0, ry = 0, rz = 0) {
    transform.position.set(x, y, z);
    transform.scale.set(w, h, d);
    transform.rotation.set(rx, ry, rz, 'YXZ');
    transform.updateMatrix();
    matrices.push(transform.matrix.clone());
    colors.push(new THREE.Color(color));
  }
  function finish() {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, colors[i]);
    });
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
  return { add, finish };
}

function shadeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  const stops = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  stops.addColorStop(0, 'rgba(20,25,12,.58)');
  stops.addColorStop(0.5, 'rgba(20,25,12,.26)');
  stops.addColorStop(1, 'rgba(20,25,12,0)');
  g.fillStyle = stops;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

export function buildPark(scene) {
  const rnd = randomSource();
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const tau = Math.PI * 2;
  const matte = new THREE.MeshLambertMaterial();
  const stems = batch(
    scene,
    new THREE.CylinderGeometry(0.54, 1, 1, 10),
    new THREE.MeshLambertMaterial({
      map: loadTex('assets/textures/wood/diff.jpg', { repeat: [2, 2], srgb: true }),
    }),
  );
  const flowers = batch(scene, new THREE.SphereGeometry(1, 5, 4), matte, false);
  function blossom(x, y, z, rx, ry, rz, color) {
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4;
      flowers.add(
        x + Math.cos(a) * rx * 0.6,
        y + Math.sin(a) * ry * 0.6,
        z + rz * i * 0.085,
        rx * 0.53,
        ry * 0.53,
        rz * 0.54,
        color,
      );
    }
  }
  const crowns = batch(scene, new THREE.IcosahedronGeometry(1, 0), matte);
  const shade = batch(
    scene,
    new THREE.PlaneGeometry(),
    new THREE.MeshBasicMaterial({
      map: shadeTexture(),
      transparent: true,
      depthWrite: false,
    }),
    false,
  );
  // Scatter sprays around the outside of each crown. Their curved normals soften
  // the join between the silhouettes and the solid, shadow-casting inner branches.
  const spray = new THREE.PlaneGeometry(1, 1, 2, 2);
  const { position, normal } = spray.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i);
    normal.setXYZ(i, x, y, 0.68);
    position.setZ(i, -0.44 * (x * x + y * y));
  }
  const leaves = batch(
    scene,
    spray,
    new THREE.MeshLambertMaterial({
      map: foliageTexture(),
      alphaTest: 0.27,
      side: THREE.DoubleSide,
    }),
    false,
  );
  const palette = [0x476b39, 0x607744, 0x6e843f, 0x577b3e, 0x477339, 0x405c36, 0x758e48, 0x81964c, 0x46663a];
  function crown(x, y, z, r, color, detail) {
    crowns.add(
      x,
      y,
      z,
      r * 0.64,
      r * 0.67,
      r * 0.64,
      new THREE.Color(color).multiplyScalar(0.52),
      rnd(),
      rnd() * tau,
    );
    for (let j = 0; j < detail; j++) {
      const a = j * 2.4 + rnd() * 0.3;
      const h = 1 - (2 * (j + 0.5)) / detail;
      const w = Math.sqrt(1 - h * h);
      const s = r * (1.27 + rnd() * 0.47);
      const tint = new THREE.Color(color).multiplyScalar(1.15 + h * 0.51);
      leaves.add(
        x + Math.cos(a) * w * r * 0.9,
        y + h * r * 0.86,
        z + Math.sin(a) * w * r * 0.9,
        s,
        s,
        s,
        tint,
        -h * 1.25,
        Math.PI / 2 - a,
        rnd() * tau,
      );
    }
  }
  function tree(x, z, size) {
    const base = groundHeight(x, z),
      color = pick(palette);
    const r = size * 0.29;
    const close = Math.abs(x) < 82 && z > -82 && z < 60;
    const bark = pick([0xb3a393, 0xb1a496, 0xd1c5b9]);
    stems.add(x, base + size * 0.36, z, size * 0.025, size * 0.72, size * 0.025, bark);
    if (close) {
      shade.add(x, base + 0.05, z, 3.8 * r, 3.8 * r, 1, 0xffffff, -Math.PI / 2);
      addBox(x - size * 0.024, z - size * 0.024, x + size * 0.024, z + size * 0.024);
    }
    const offset = rnd() * tau;
    const n = close ? 6 : 4;
    for (let k = 0; k < n; k++) {
      const a = k * 2.4 + offset;
      const h = k / n;
      const rr = r * (1 - h * 0.73);
      const dx = rr * Math.cos(a),
        dz = rr * Math.sin(a);
      const height = base + size * (0.5 + h * 0.43);
      if (close)
        stems.add(
          x + dx * 0.49,
          height - size * 0.125,
          z + dz * 0.49,
          r * 0.042,
          Math.hypot(rr, size * 0.29),
          r * 0.042,
          bark,
          0,
          -a,
          -Math.atan2(rr, size * 0.29),
        );
      const tint = new THREE.Color(color).multiplyScalar(0.77 + h * 0.51);
      crown(x + dx, height, z + dz, r * (0.68 + rnd() * 0.32), tint, close ? 16 : 6);
    }
  }
  for (let z = -122; z <= 118; z += 7) {
    for (let x = -145; x <= 145; x += 7) {
      const px = x + rnd() * 6,
        pz = z + rnd() * 6;
      if (
        (px > -75 && px < 71 && pz > -56 && pz < 27) ||
        (px > 70 && px < 82 && pz > -2 && pz < 19) ||
        Math.abs(px - 62) < 5 ||
        (pz < -52 && pz > -82 && px > -44 && px < 18) ||
        (pz > -79 && pz < -54 && px < -4 && Math.abs(pz + 72 + (px + 5) * 0.09) < 3)
      )
        continue;
      const height = pz > 25 && pz < 50 ? 6 + rnd() * 5 : 11 + rnd() * 13;
      tree(px, pz, height);
    }
  }
  for (const [x, z, h] of [
    [-49, -19, 7],
    [-72, -14, 6],
    [-68, -19, 7],
    [-74, -34, 14],
    [-57, -46, 13],
    [-21, -52, 14],
    [6, -45, 12],
    [10, -37, 10],
    [39, -41, 13],
    [45, -26, 10],
    [53, -42, 14],
    [-51, 9, 11],
    [52, 16, 10],
    [-44.5, -22, 6.2],
    [6, -31, 6.8],
    [-72, 1, 7.5],
  ])
    tree(x, z, h);

  // Narrow conifers break the rounded tree line behind the courts.
  for (const [x, z, h] of [
    [-52, 30, 16],
    [-78, 12, 22],
    [-74, 22, 16],
    [48, 34, 24],
    [-17, 35, 17],
    [13, 35, 18],
    [16, 37, 15],
    [41, -52, 22],
    [-12, -58, 21],
    [-34, -56, 18],
    [64, -47, 23],
  ]) {
    const base = groundHeight(x, z);
    stems.add(x, base + h * 0.48, z, 0.32, h * 0.96, 0.32, 0x564533);
    for (let i = 0; i < 14; i++) {
      const r = h * (0.07 - i * 0.0041) * (1 + 0.13 * Math.sin(i * 7.71 + x));
      for (let j = 0; j < 5; j++) {
        const a = ((j + rnd() * 0.38) * tau) / 5;
        const dx = r * Math.cos(a),
          dz = r * Math.sin(a),
          y = base + h * (0.24 + i * 0.055) + Math.sin(a * 8) * r * 0.31;
        const tint = pick([0x2f5635, 0x3c583b, 0x43613d, 0x365239]);
        crowns.add(x + dx, y, z + dz, 1.25 * r, r * 0.45, 0.64 * r, tint, 0, -a, -0.22);
        const tilt = rnd();
        for (let k = 0; k < 3; k++) {
          const extent = 0.75 + k * 0.51;
          leaves.add(
            x + dx * extent,
            y - 0.24 * k * r,
            z + dz * extent,
            r * 2.35,
            r * 1.57,
            r,
            tint,
            -0.79,
            Math.PI / 2 - a,
            tilt - 0.55,
          );
        }
      }
    }
  }
  tree(3.5, -22, 8.75);
  for (let i = 0; i < 32; i++) crown(-2 + i * 0.36, 2.25, -22 - rnd() * 0.6, 0.95, pick(palette), 10);
  for (let i = 0; i < 46; i++) crown(-12, 5.1, -35.6 + i * 0.31, 0.39 + rnd() * 0.21, pick(palette), 8);
  for (const x of [15.5, 20, 24.5, 29, 33.5, 38]) {
    for (let j = 0; j < 15; j++) {
      const px = x - 1.6 + j * 0.23;
      crown(px, 2.23, -21.6, 0.42, 0x457738, 5);
      blossom(px, 2.54 + rnd() * 0.17, -21.56, 0.13, 0.16, 0.13, pick([0xca3864, 0xf8f2e1, 0xff6633]));
    }
  }
  for (let i = 0; i < 90; i++) {
    const x = rnd() * 98 - 49;
    crown(x, 1.5, 26 + rnd() * 3, 1.25 + rnd() * 2, pick(palette), 7);
  }
  for (let x = -46; x <= 46; x += 0.8) {
    crown(x, 0.75, 24.6 + rnd(), 0.76 + rnd(), pick(palette), 6);
    if (x > -26 && x < -13) crown(x, 1.93, -21.18, 0.4, pick(palette), 8);
  }
  for (const x of [15, 18, 24, 27.5, 32.5]) {
    const z = x > 25 ? -33.21 : -35.35;
    for (let i = 0; i < 8; i++) {
      const px = x - 0.59 + i * 0.17;
      crown(px, 2.38, z, 0.23, 0x386033, 5);
      blossom(px, 2.56 + rnd() * 0.13, z, 0.117, 0.118, 0.123, pick([0xe84353, 0xfff7ed]));
    }
  }
  for (const x of [-54, -50, -46, -42, -38, -26, -22, -18, -10, -2]) {
    for (let i = 0; i < 12; i++) {
      const px = x - 1.37 + i * 0.25;
      crown(px, 2.52, -35.5, 0.22, 0x497135, 4);
      blossom(px, 2.71 + rnd() * 0.1, -35.48, 0.12, 0.12, 0.13, pick([0xde4141, 0xff7051, 0xffefda]));
    }
  }
  for (let i = 0; i < 185; i++) {
    const x = rnd() * 137 - 74,
      z = rnd() * 7 - 56;
    if (Math.abs(x + 4) > 4) crown(x, groundHeight(x, z) + 1, z, 1 + rnd() * 2, pick(palette), 7);
  }
  for (const [x, z, w, d] of [
    [-24, -36, 65, 6],
    [24, -35, 26, 9],
    [-19, -30, 20, 6],
    [-38, -31, 6, 5],
  ]) {
    shade.add(x, 1.54, z, w, d, 1, 0xffffff, -Math.PI / 2);
  }
  for (const x of [-31.2, -15.6, 0, 15.6, 31.2, 46.6]) shade.add(x, 0.045, 0, 3.5, 5, 1, 0xffffff, -Math.PI / 2);
  // Two staggered rows fill the whole bed without crowding the marked path.
  for (let row = 0; row < 2; row++) {
    const z = SHRUBS.minZ + 0.8 + row * 1.4;
    for (let x = SHRUBS.minX + 0.65 + row * 0.45; x < SHRUBS.maxX - 0.45; x += 0.94) {
      const size = 0.89 + rnd() * 0.22;
      crown(x, groundHeight(x, z) + 0.46, z, size, pick(palette), 10);
    }
  }
  // Flower beds frame the bench and leave a clear strip by the practice gates.
  for (const start of [-69, -60]) {
    for (let i = 0; i < 16; i++) {
      const x = start + i * 0.27,
        z = -21.5 - rnd() * 0.35;
      const base = groundHeight(x, z);
      crown(x, base + 0.3, z, 0.52, pick(palette), 6);
      blossom(x, base + 0.7 + rnd() * 0.13, z, 0.12, 0.12, 0.12, pick([0xffefd6, 0xe75b77, 0xdbb2ee]));
    }
  }
  // Low scrub beneath taller trunks hides the distant ground-plane edge.
  for (let i = 0; i < 155; i++) {
    const x = -108 + rnd() * 206;
    const z = -83 - rnd() * 20;
    if (x > 54 && x < 69) continue;
    crown(x, groundHeight(x, z) + 1.2, z, 1.5 + rnd() * 2.3, pick(palette), 7);
  }
  // Contact shade beneath vehicles and café seating.
  for (const { z } of parkedCars) shade.add(52, 0.082, z, 6.5, 3.05, 1, 0xffffff, -Math.PI / 2);
  for (const x of [14, 20, 27, 34])
    for (const z of [-31.35, -27.3]) shade.add(x, 1.526, z, 3.6, 3.6, 1, 0xffffff, -Math.PI / 2);
  for (const x of [16, 24, 32]) shade.add(x, 1.526, -23.5, 3.6, 3.6, 1, 0xffffff, -Math.PI / 2);
  flowers.finish();
  stems.finish();
  crowns.finish();
  leaves.finish();
  shade.finish();
}

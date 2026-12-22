import * as THREE from 'three';
import { PLATEAU, LAWN, PARKING, GROTTO_WALK, addBox, groundHeight } from './collision.js';
import { buildGarden, buildParkingAccess } from './grounds.js';
import { loadTex, pbr, surfaceTexture } from './textures.js';

// Coordinates in metres. The six courts run west to east; the terrace faces +Z.
// Group the many repeated details by material, including differently coloured timber.
export function buildSite(scene) {
  // Assign finishes directly when creating parts. A plain colour uses the default batch.
  const plain = [],
    glass = [],
    asphalt = [],
    timber = [],
    walls = [],
    tiles = [];
  const windowPane = { batch: glass };
  const road = { batch: asphalt };
  const facade = { batch: walls };
  const clay = { batch: tiles };
  const spruce = 0x234f47,
    trim = 0xe7dfc4,
    iron = 0x283a39;
  const y = PLATEAU.h;
  function box(x, base, z, w, h, depth, color, rx = 0, ry = 0) {
    const obj = new THREE.Object3D();
    obj.position.set(x, base + h / 2, z);
    obj.rotation.set(rx, ry, 0, 'YXZ');
    obj.scale.set(w, h, depth);
    obj.updateMatrix();
    const parts = color.batch ?? plain;
    parts.push({ matrix: obj.matrix, color: color.batch ? (color.tint ?? 0xffffff) : color });
  }
  function solid(x, base, z, w, h, depth, color) {
    box(x, base, z, w, h, depth, color);
    addBox(x - w / 2, z - depth / 2, x + w / 2, z + depth / 2, base + h);
  }
  function sign(x, height, z, width, text) {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 160;
    const g = c.getContext('2d');
    g.fillStyle = '#153c37';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff8da';
    g.strokeStyle = '#ebb877';
    g.lineWidth = 4;
    g.strokeRect(9, 9, 1006, 142);
    g.font = 'bold 86px Georgia';
    g.textAlign = 'center';
    g.fillText(text, 512, 110, 952);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(width, width / 6.4),
      new THREE.MeshBasicMaterial({ map }),
    );
    board.position.set(x, height, z);
    scene.add(board);
  }

  // Low standing-seam metal roof and timber fins of the long clubhouse.
  solid(-27, 0, -40.3, 60, y + 3.53, 8.6, { batch: timber, tint: 0xab9481 });
  box(-27, y + 3.81, -40.3, 61, 0.26, 10.1, 0xc8ccc4, 0.065);
  for (let i = 0; i <= 100; i++) box(-57.5 + i * 0.61, y + 4.06, -40.3, 0.045, 0.055, 10.1, 0x899695, 0.065);
  box(-27, y + 3.43, -35.24, 61, 0.26, 0.18, 0xbfc7c5);
  for (let i = 0; i < 300; i++)
    box(-56.9 + i * 0.2, y, -35.96, 0.105, 3.28, 0.12, { batch: timber, tint: i % 4 === 0 ? 0xfff3df : 0xe4d7c8 });
  for (let x = -54; x < 2; x += 4) {
    if (x === -14 || x === -34) continue;
    const door = x === -30 || x === -6;
    const sill = door ? 0.02 : 1.03;
    box(x, y + sill, -35.85, 3, 2.72 - sill, 0.14, windowPane);
    for (const dx of [-1.5, 0, 1.5]) box(x + dx, y + sill, -35.75, 0.08, 2.75 - sill, 0.1, trim);
    box(x, y + sill - 0.02, -35.76, 3.2, 0.09, 0.26, trim);
    box(x, y + 2.68, -35.76, 3.2, 0.08, 0.15, trim);
    box(x, y + 2.27, -35.76, 3, 0.04, 0.09, 0x9db4af);
    if (door) {
      box(x + 0.22, y + 0.82, -35.63, 0.045, 0.55, 0.046, iron);
      for (const height of [0.83, 1.31]) box(x + 0.22, y + height, -35.69, 0.044, 0.046, 0.15, iron);
    }
    if (!door) box(x, y + 0.64, -35.72, 3, 0.3, 0.38, 0x995836);
  }
  sign(-24, y + 2.03, -35.57, 6.1, 'TC WAIDBERG');
  const logo = new THREE.Mesh(
    new THREE.CircleGeometry(0.85, 48),
    new THREE.MeshBasicMaterial({
      map: loadTex('assets/logos/tcw-logo.jpg', { srgb: true }),
      toneMapped: false,
    }),
  );
  logo.position.set(-34, y + 1.95, -35.67);
  scene.add(logo);

  // Two intersecting tiled roof ridges, with a proper gable at each end.
  function roof(cx, cz, width, depth, eaves, rise, cross) {
    const run = depth / 2 + 0.65;
    const length = Math.hypot(run, rise);
    const slope = Math.atan2(rise, run);
    const angle = cross ? Math.PI / 2 : 0;
    const point = (u, v) => (cross ? [cx + v, cz - u] : [cx + u, cz + v]);
    const shape = new THREE.Shape();
    shape.moveTo(-run, 0);
    shape.lineTo(0, rise);
    shape.lineTo(run, 0);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    geo.translate(0, 0, -width / 2);
    const gable = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xe6ca9e }));
    gable.rotation.y = angle + Math.PI / 2;
    gable.position.set(cx, eaves, cz);
    gable.castShadow = gable.receiveShadow = true;
    scene.add(gable);
    for (const side of [-1, 1]) {
      const [x, z] = point(0, (side * run) / 2);
      box(x, eaves + rise / 2 - 0.08, z, width + 1.25, 0.22, length, clay, side * slope, angle);
    }
    // Slim copper gutters and downpipes under the eaves.
    for (const side of [-1, 1]) {
      const [x, z] = point(0, side * run);
      box(x, eaves - 0.1, z, width + 1.3, 0.13, 0.16, 0x63453a, 0, angle);
    }
    box(cx, eaves + rise, cz, width + 1.4, 0.22, 0.3, 0x884328, 0, angle);
  }
  solid(24, y, -40.8, 22, 4.65, 10.4, facade);
  roof(24, -40.8, 22, 10.4, y + 4.65, 2.95, false);
  solid(29.8, y, -38, 9, 5, 9, facade);
  roof(29.8, -38, 9, 9, y + 5, 3.45, true);
  for (const x of [13.13, 34.84]) box(x, y, -35.45, 0.105, 4.72, 0.115, 0x63453a);
  for (const side of [-1, 1]) {
    const x = 24 + side * 11;
    for (const z of [-39, -42.4]) {
      box(x, y + 1, z, 0.13, 1.8, 1.32, windowPane);
      for (const dz of [-0.66, 0, 0.66]) box(x + side * 0.09, y + 1, z + dz, 0.06, 1.8, 0.063, trim);
      for (const dy of [1, 2.3, 2.8]) box(x + side * 0.09, y + dy, z, 0.06, 0.06, 1.4, trim);
      box(x + side * 0.13, y + 0.86, z, 0.29, 0.14, 1.59, trim);
    }
  }
  box(18, y + 4, -42, 1, 4.1, 1, 0xf3deb5);
  box(18, y + 8.1, -42, 1.3, 0.22, 1.3, 0x583728);
  for (const x of [15, 18, 21, 24, 27.5, 30, 32.5]) {
    const z = x > 25 ? -33.45 : -35.55;
    const sill = x === 21 || x === 30 ? 0 : 0.86;
    box(x, y + sill, z, 1.32, 2.72 - sill, 0.13, windowPane);
    if (sill > 0) box(x, y + 0.54, z + 0.15, 1.5, 0.31, 0.37, 0x884a31);
    box(x, y + sill, z + 0.08, 0.058, 2.72 - sill, 0.06, trim);
    box(x, y + 2.16, z + 0.08, 1.38, 0.055, 0.065, trim);
    for (const side of [-1, 1]) box(x + side * 0.94, y + sill, z + 0.06, 0.48, 2.7 - sill, 0.17, spruce);
    for (const side of [-1, 1]) {
      for (let k = 0; k < (sill ? 12 : 18); k++)
        box(x + side * 0.94, y + sill + 0.042 + 0.144 * k, z + 0.15, 0.416, 0.065, 0.053, 0x345940, 0.42);
    }
    box(x, y + 2.98, z + 0.52, 2.54, 0.12, 1.32, spruce, 0.28);
    for (let i = -3; i <= 3; i++) box(x + i * 0.36, y + 3.085, z + 0.52, 0.14, 0.034, 1.32, 0xeee4c5, 0.28);
    box(x, y + 2.64, z + 1.13, 2.54, 0.24, 0.06, spruce);
    for (let i = -3; i <= 3; i++) box(x + i * 0.36, y + 2.64, z + 1.17, 0.14, 0.24, 0.034, 0xeee4c5);
  }
  for (const x of [28.3, 31.3]) {
    box(x, y + 5.17, -33.46, 1.25, 1.1, 0.21, iron);
    box(x, y + 5.17, -33.31, 0.055, 1.1, 0.07, trim);
    box(x, y + 5.7, -33.31, 1.24, 0.055, 0.07, trim);
    for (const dx of [-0.9, 0.9]) box(x + dx, y + 5.17, -33.46, 0.44, 1.1, 0.24, spruce);
  }
  for (const x of [25.45, 34.15]) box(x, y, -33.42, 0.17, 4.97, 0.18, 0x754633);
  box(29.8, y + 4.9, -33.4, 9.84, 0.22, 0.35, 0x693924);
  for (const side of [-1, 1])
    box(29.8 + side * 2.58, y + 6.64, -33.04, 0.18, 0.21, 6.25, 0x713d28, side * 0.59, Math.PI / 2);
  sign(19.5, y + 3.96, -35.55, 6.1, 'TESSIN GROTTO');
  // Timber lintels and small brass luminaires below the clubhouse eaves.
  for (let x = -52; x <= 0; x += 4) {
    box(x, y + 2.39, -35.71, 0.2, 0.28, 0.19, 0x3d3832);
    box(x, y + 2.46, -35.6, 0.15, 0.15, 0.05, 0xffde85);
  }
  // Low gravel border and planted strip along the spectator side.
  box(0, 0.002, -19.4, 97.5, 0.02, 2.76, 0xb2a28e);

  for (const x of [-24, -18]) {
    const benchY = LAWN.h;
    solid(x, benchY, -19.4, 2.9, 0.38, 0.53, { batch: timber });
    box(x, benchY + 0.38, -19.4, 3, 0.09, 0.59, 0xb08360);
  }
  // Planters and awning at the edge of the dining terrace.
  for (const x of [15.5, 20, 24.5, 29, 33.5, 38]) {
    solid(x, y, -21.6, 3.6, 0.6, 0.7, 0x9b6643);
    box(x, y + 0.6, -21.6, 3.65, 0.09, 0.78, 0xcc9265);
  }
  for (const x of [-10, -5, 1, 6, 10]) box(x, y, -35.95, 0.13, 3.44, 0.2, 0x392920);
  buildGarden(scene, box, solid);
  buildParkingAccess(scene, box);
  // Woodland footpath, junction above the clubhouse and roadside parking to the east.
  function hillsidePath(x, z, x2, z2, width, color) {
    const length = Math.hypot(x2 - x, z2 - z);
    const angle = Math.atan2(x2 - x, z2 - z);
    const strip = new THREE.PlaneGeometry(width, length, 1, Math.ceil(length));
    strip.rotateX(-Math.PI / 2);
    strip.rotateY(angle);
    strip.translate((x + x2) / 2, 0, (z + z2) / 2);
    const points = strip.attributes.position;
    for (let i = 0; i < points.count; i++) {
      points.setY(i, groundHeight(points.getX(i), points.getZ(i)) + 0.055);
    }
    strip.computeVertexNormals();
    const pathMesh = new THREE.Mesh(strip, new THREE.MeshStandardMaterial({ color }));
    pathMesh.receiveShadow = true;
    scene.add(pathMesh);
  }
  const gravel = 0xb29e7d;
  box(-4, 0, 21, 192, 0.038, 2.85, gravel);
  hillsidePath(-3, -44, -5, -72, 3.3, gravel);
  hillsidePath(-5, -72, -86, -65, 3.3, gravel);
  hillsidePath(-5, -72, 34, -104, 3.3, gravel);
  box(62, 0, -2.5, 7.5, 0.038, 275, road);
  const paint = 0xf3d67b;
  const { minX, maxX, minZ, maxZ, height } = PARKING;
  box((minX + maxX) / 2, 0, (minZ + maxZ) / 2, maxX - minX, height, maxZ - minZ, road);
  // At the end of the courts a second row of bays faces the turning area.
  box((maxX + 79) / 2, 0, 8.5, 79 - maxX, height, 15, road);
  for (let i = 0; i <= 5; i++) box(65 + i * 2.65, height, 13, 0.09, 0.012, 5.3, paint);
  box(71.625, height, 10.35, 13.35, 0.012, 0.09, paint);
  box(71.625, height, 15.65, 13.35, 0.012, 0.09, paint);
  for (let i = 0; i < 18; i++) {
    const z = -36 + i * 2.75;
    if (z >= GROTTO_WALK.minZ && z <= GROTTO_WALK.maxZ) continue;
    box(51.8, height, z, 5.2, 0.02, 0.085, paint);
  }
  const pane = new THREE.MeshStandardMaterial({ color: 0x526570, metalness: 0.71, roughness: 0.092 });
  const textured = (list, material, cast = true) => {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, list.length);
    list.forEach(({ matrix, color }, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, new THREE.Color(color));
    });
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    scene.add(mesh);
  };
  textured(plain, new THREE.MeshStandardMaterial({ roughness: 0.78 }));
  textured(glass, pane, false);
  textured(timber, pbr({ dir: 'assets/textures/wood', color: 0xffe7c7, repeat: [1, 2], normalScale: 0.45 }));
  textured(walls, new THREE.MeshStandardMaterial({ color: 0xefd8ad, roughness: 0.88 }));
  textured(asphalt, new THREE.MeshStandardMaterial({ map: surfaceTexture('asphalt'), roughness: 0.94 }), false);
  const tile = surfaceTexture('tile');
  textured(tiles, new THREE.MeshStandardMaterial({ map: tile, bumpMap: tile, bumpScale: 0.022, roughness: 0.84 }));
  return pane;
}

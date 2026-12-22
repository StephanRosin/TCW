import * as THREE from 'three';
import { addBox, COURT_ONE, SHRUBS, GARDEN, PLATEAU, RAMPS, LAWN, LAWN_STAIR, GROTTO_WALK } from './collision.js';
import { pbr } from './textures.js';

export const wood = (c = 0x8a5a33) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0 });
export const metalDark = new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.5, metalness: 0.6 });

/** A simple café table (round top on a stem). Returns world position of the top. `r` is the tabletop radius. */
export function buildTable(scene, x, z, color = 0xf3f1ea, y = 0, r = 0.42) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const topMat = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.1 });
  const top = new THREE.Mesh(new THREE.CylinderGeometry(r, r-.012, 0.038, 40), topMat);
  top.position.y = 0.72; top.castShadow = true; g.add(top);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.72, 10), metalDark);
  stem.position.y = 0.36; g.add(stem);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.67, r * 0.71, 0.04, 14), metalDark);
  foot.position.y = 0.02; g.add(foot);
  scene.add(g);
  addBox(x - r, z - r, x + r, z + r);
  return new THREE.Vector3(x, y + 0.72, z);
}

/** A rectangular café table (wood top on 4 legs). `w` = X extent, `d` = Z extent. */
export function buildRectTable(scene, x, z, w = 0.8, d = 1.6, color = 0xf3f1ea, y = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const topMat = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.1 });
  const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), topMat);
  top.position.y = 0.72; top.castShadow = true; g.add(top);
  const legH = 0.72, inset = 0.08;
  for (const [lx, lz] of [
    [-w / 2 + inset, -d / 2 + inset], [w / 2 - inset, -d / 2 + inset],
    [-w / 2 + inset, d / 2 - inset], [w / 2 - inset, d / 2 - inset],
  ]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, legH, 8), metalDark);
    leg.position.set(lx, legH / 2, lz); leg.castShadow = true; g.add(leg);
  }
  scene.add(g);
  addBox(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
  return new THREE.Vector3(x, y + 0.72, z);
}

/** Open slats and a slightly reclined back on a tubular café chair. */
export function buildChair(scene, x, z, rotY = 0, color = 0x3a4a5a, y = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  const frame = new THREE.MeshStandardMaterial({color, roughness: 0.49, metalness: 0.25});
  function piece(geo, mat, px, py, pz, tilt) {
    const part = new THREE.Mesh(geo, mat);
    part.position.set(px, py, pz);
    part.rotation.x = tilt;
    part.castShadow = part.receiveShadow = true;
    g.add(part);
  }
  const slat = new THREE.BoxGeometry(.425, .024, .076);
  for (let i = 0; i < 5; i++) piece(slat, frame, 0, .45, i*.087-.174, -.04);
  for (let i = 0; i < 3; i++) piece(slat, frame, 0, .67+i*.09, -.22-i*.019, Math.PI/2-.19);
  for(const dx of [-.193,.193]) {
    piece(new THREE.CylinderGeometry(.015,.012,.47,8),metalDark,dx,.233,.186,-.14);
    piece(new THREE.CylinderGeometry(.015,.012,.47,8),metalDark,dx,.233,-.19,.14);
    piece(new THREE.CylinderGeometry(.016,.016,.47,8),metalDark,dx,.66,-.22,-.22);
    piece(new THREE.BoxGeometry(.028,.036,.42),metalDark,dx,.42,0,0);
  }
  scene.add(g);
}

// Sewn fabric panels. The fabric hangs slightly between the ribs at the hem.
function canopyGeometry(radius) {
  const geometry = new THREE.BufferGeometry();
  const points=[], triangles=[];
  const sections = 8, segments = 6;
  for(let i=0; i<sections; i++){
    const a=Math.PI*2*i/sections,b=Math.PI*2*(i+1)/sections;
    const base=points.length/3;
    for(let j=0;j<=segments;j++){
      const t=j/segments, sag=Math.sin(t*Math.PI);
      const x=radius*THREE.MathUtils.lerp(Math.cos(a),Math.cos(b),t);
      const z=radius*THREE.MathUtils.lerp(Math.sin(a),Math.sin(b),t);
      for (const [r,h] of [[0,.59],[.28,.355],[.72,.115],[1,0],[1,.036*sag-.147]]) {
        points.push(r*x,h-sag*r*.048,r*z);
      }
      if(j===0)continue;
      for(let k=0;k<4;k++){
        const v=base+j*5+k;
        triangles.push(v-5,v,v+1,v-5,v+1,v-4);
      }
    }
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return geometry;
}
const canopies = new Map();
export function buildUmbrella(scene, x, z, color, y = 0, radius = 1.48) {
  const rim = radius > 2 ? 2.55 : 2.04;
  if(!canopies.has(radius))canopies.set(radius,canopyGeometry(radius));
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(.034,.042,rim+.66,12),wood(0x654737));
  pole.position.set(x,y+(rim+.66)/2,z);
  const roof = new THREE.Mesh(canopies.get(radius),new THREE.MeshStandardMaterial({color,side:THREE.DoubleSide,roughness:.96}));
  roof.position.set(x,y+rim,z);
  roof.castShadow=roof.receiveShadow=true;
  const cap=new THREE.Mesh(new THREE.SphereGeometry(.065,10,8),metalDark);
  cap.position.set(x,y+rim+.623,z);
  scene.add(pole,roof,cap);
  const ribGeo = new THREE.CylinderGeometry(.012,.015,Math.hypot(radius,.27),6);
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4;
    const rib = new THREE.Mesh(ribGeo,metalDark);
    rib.position.set(x+radius*.5*Math.cos(a),y+rim+.102,z+radius*.5*Math.sin(a));
    rib.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),new THREE.Vector3(radius*Math.cos(a),-.27,radius*Math.sin(a)).normalize());
    scene.add(rib);
  }
  addBox(x-.08,z-.08,x+.08,z+.08);
}

export function buildBenchBackless(scene, x, z, rotY = 0, y = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  const m = wood(0x9a6a3f);
  for (let i = 0; i < 3; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 0.12), m);
    slat.position.set(0, 0.45, -0.18 + i * 0.16); slat.castShadow = true; g.add(slat);
  }
  for (const lx of [-0.8, 0.8]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, 0.4), wood(0x6f4a2a));
    leg.position.set(lx, 0.225, -0.1); g.add(leg);
  }
  scene.add(g);
  // Local footprint half-extents (X=0.9, Z=0.3) rotated by rotY into an axis-aligned box.
  const halfX = Math.abs(0.9 * Math.cos(rotY)) + Math.abs(0.3 * Math.sin(rotY));
  const halfZ = Math.abs(0.9 * Math.sin(rotY)) + Math.abs(0.3 * Math.cos(rotY));
  addBox(x - halfX, z - halfZ, x + halfX, z + halfZ, y + 0.48);   // Sitzhöhe: Ball kann auf der Bank landen
}

/** Kopfzeilen-Textur „TCW | Gast" für den Zählapparat (weiss auf dunkel). */
function scoreboardLabelTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 82;
  const g = c.getContext('2d');
  g.fillStyle = '#161a20'; g.fillRect(0, 0, 512, 82);
  g.font = 'bold 46px Arial'; g.textBaseline = 'middle'; g.textAlign = 'center';
  g.fillStyle = '#ffffff';
  g.fillText('TCW', 135, 44);
  g.fillText('Gast', 377, 44);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/**
 * Tennis-Zählapparat neben der Bank (Referenz: Abakus-Zähler): 1.8-m-Pfosten mit
 * einer Kopfzeile „TCW | Gast" und darunter zwei Kugelbalken – durch jeden läuft
 * ein Draht mit Schiebekugeln, der an beiden Enden herausragt. Kugeln zur Mitte
 * geschoben: links rot (TCW), rechts gelb (Gast). Unten 6 (Spiele), oben 2 (Sätze).
 */
export function buildScoreboard(scene, x, z, rotY = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  scene.add(g);

  const metalMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.7, roughness: 0.4 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.6, metalness: 0.2 });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf2b100, roughness: 0.4 });
  const red = new THREE.MeshStandardMaterial({ color: 0xd12f2f, roughness: 0.4 });
  const beadGeo = new THREE.SphereGeometry(0.045, 14, 10);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.4, 10), metalMat);
  post.position.set(0, 1.2, 0); post.castShadow = true; g.add(post);

  const beamW = 1.5, beamH = 0.16, beamD = 0.14;

  // Kopfzeile „TCW | Gast" oben über den beiden Kugelbalken.
  const headerH = 0.24, headerY = 2.26;
  const header = new THREE.Mesh(new THREE.BoxGeometry(beamW, headerH, 0.05), darkMat);
  header.position.set(0, headerY, 0); header.castShadow = true; g.add(header);
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(beamW, headerH),
    new THREE.MeshBasicMaterial({ map: scoreboardLabelTexture(), toneMapped: false }),
  );
  label.position.set(0, headerY, 0.027); g.add(label);

  const buildBeam = (y, perSideCount) => {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(beamW, beamH, beamD), darkMat);
    beam.position.set(0, y, 0); beam.castShadow = true; g.add(beam);

    const beadZ = beamD / 2 + 0.03, wireLen = beamW + 0.5;
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, wireLen, 6), metalMat);
    wire.rotation.z = Math.PI / 2; wire.position.set(0, y, beadZ); g.add(wire);
    for (const ex of [-wireLen / 2, wireLen / 2]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), metalMat);
      cap.position.set(ex, y, beadZ); g.add(cap);
    }

    // Kugeln zur Mitte geschoben: links rot (TCW), rechts gelb (Gast).
    const spacing = 0.095, gapMid = 0.06;
    for (let b = 0; b < perSideCount; b++) {
      const left = new THREE.Mesh(beadGeo, red);
      left.position.set(-gapMid - b * spacing, y, beadZ); left.castShadow = true; g.add(left);
      const right = new THREE.Mesh(beadGeo, yellow);
      right.position.set(gapMid + b * spacing, y, beadZ); right.castShadow = true; g.add(right);
    }
  };

  buildBeam(2.02, 2);  // oberer Balken (Sätze): 2 Kugeln pro Seite
  buildBeam(1.78, 6);  // unterer Balken (Spiele): 6 Kugeln pro Seite
}

/**
 * The raised terrace plateau north of the courts (deepened): a solid
 * platform (+1.5 m) carrying the clubhouse, entrance portal and terrace
 * furniture. Its south edge has a concrete retaining wall with a low hedge
 * on top, except in the RAMPS X-range where sitting steps (grandstand)
 * lead down to ground level — the walkable ramp aligned with the west
 * north-fence gate; `groundHeight()` in collision.js provides the smooth Y
 * ramp players actually walk on. The west side connects to the garden,
 * and the Grotto promenade reaches the parking aisle via a ramp.
 */
export function buildTerracePlateau(scene) {
  const p = PLATEAU;
  const deckH = p.h;                 // 1.5
  const cx = (p.minX + p.maxX) / 2;
  const cz = (p.minZ + p.maxZ) / 2;
  const width = p.maxX - p.minX;
  const depth = p.maxZ - p.minZ;

  // --- Top deck: paving over the whole plateau -----------------------------
  const pavingTop = pbr({ dir: 'assets/textures/paving', color: 0xfff4e1, repeat: [18, 9], roughness: 0.95 });
  const concreteSide = pbr({ dir: 'assets/textures/concrete', color: 0xede6d3, repeat: [20, 1.5], roughness: 0.9 });

  const deckGeo = new THREE.BoxGeometry(width, deckH, depth);
  // Face order: +x, -x, +y (top), -y (bottom), +z, -z
  const deck = new THREE.Mesh(deckGeo, [concreteSide, concreteSide, pavingTop, concreteSide, concreteSide, concreteSide]);
  deck.position.set(cx, deckH / 2, cz);
  deck.castShadow = true; deck.receiveShadow = true;
  scene.add(deck);

  const wallMat = pbr({ dir: 'assets/textures/concrete', color: 0xede6d3, repeat: [8, 1], roughness: 0.9 });
  const hedgeMat = new THREE.MeshStandardMaterial({ color: 0x3d6b2e, roughness: 1 });
  const hedgeH = 0.5, hedgeDepth = 0.5;
  // The paved terrace reaches the fence at court 1. Courts 3 and 4 have
  // a planted bed at the same elevation instead of a lower seating strip.
  function extendDeck(edge, surface) {
    const w = edge.maxX - edge.minX;
    const d = edge.maxZ - p.maxZ;
    const extension = new THREE.Mesh(
      new THREE.BoxGeometry(w, deckH, d),
      [concreteSide, concreteSide, surface, concreteSide, concreteSide, concreteSide]
    );
    extension.position.set(edge.minX + w / 2, deckH / 2, p.maxZ + d / 2);
    extension.castShadow = true;
    extension.receiveShadow = true;
    scene.add(extension);
  }
  extendDeck(COURT_ONE, pbr({ dir: 'assets/textures/paving', color: 0xfff4e1, repeat: [3, 1] }));
  addBox(COURT_ONE.maxX - 0.08, p.maxZ, COURT_ONE.maxX, COURT_ONE.maxZ, deckH);
  extendDeck(SHRUBS, hedgeMat);
  addBox(SHRUBS.minX, SHRUBS.minZ, SHRUBS.maxX, SHRUBS.maxZ, deckH + 1.25);

  // Stop at the end of the hedge. The promenade continues east onto the ramp.
  const eastWallH = deckH;
  const eastMinZ = p.minZ, eastMaxZ = GROTTO_WALK.minZ;
  const eastDepth = eastMaxZ - eastMinZ, eastCz = (eastMinZ + eastMaxZ) / 2;
  const eastWall = new THREE.Mesh(new THREE.BoxGeometry(0.3, eastWallH, eastDepth), wallMat);
  eastWall.position.set(p.maxX, eastWallH / 2, eastCz);
  eastWall.castShadow = true; eastWall.receiveShadow = true;
  scene.add(eastWall);
  addBox(p.maxX - 0.3, eastMinZ, p.maxX + 0.35, eastMaxZ);

  const eastHedge = new THREE.Mesh(new THREE.BoxGeometry(0.5, hedgeH, depth), hedgeMat);
  eastHedge.position.set(p.maxX, eastWallH + hedgeH / 2, cz);
  eastHedge.castShadow = true; eastHedge.receiveShadow = true;
  scene.add(eastHedge);

  // The walkway continues from the planted strip to the parking ramp.
  extendDeck(GROTTO_WALK, pbr({ dir: 'assets/textures/paving', color: 0xfff4e1, repeat: [7, 1] }));
  addBox(GROTTO_WALK.minX, GROTTO_WALK.maxZ - 0.15, GROTTO_WALK.maxX, GROTTO_WALK.maxZ + 0.15);

  // The west side joins the lawn all the way from the clubhouse to the hedge.
  addBox(p.minX - 0.3, p.minZ, p.minX + 0.3, -36);
  addBox(p.minX, p.minZ - 0.3, p.maxX, p.minZ + 0.3);

  // --- Main staircase (the single RAMPS zone) ------------------------------
  const woodMat = pbr({ dir: 'assets/textures/wood', color: 0x8a5a33, repeat: [6, 1], roughness: 0.85 });
  const stepHeights = [1.375, 1.125, 0.875, 0.625, 0.375, 0.125];
  const stepDepth = 0.4, stepH = 0.25;

  for (const ramp of RAMPS) {
    const w = ramp.maxX - ramp.minX;
    const rampCx = (ramp.minX + ramp.maxX) / 2;
    stepHeights.forEach((topY, i) => {
      const stepZ = p.maxZ + stepDepth / 2 + i * stepDepth;  // -20.8, -20.4, ..., -18.8
      const step = new THREE.Mesh(new THREE.BoxGeometry(w, stepH, stepDepth), woodMat);
      step.position.set(rampCx, topY - stepH / 2, stepZ);
      step.castShadow = true; step.receiveShadow = true;
      scene.add(step);
    });
  }

  // Handrails both sides of the staircase, following the slope from the
  // terrace top (z=-21, y=1.5) down to ground (z=-18.6, y=0). Colliders hug
  // both rail lines so the player can't fall off the side of the stairs.
  buildStairRailing(scene, RAMPS[0].minX - 0.1, RAMPS[0].maxX + 0.1, p.maxZ, p.maxZ + p.stepDepth, p.h, 0);

  // --- Half-height lawn terrace (between the main stairs and the entrance
  // wall): a lower deck at LAWN.h (0.75) whose north face is simply the
  // exposed lower half of the main deck's own south face (the deck box
  // already runs the full 1.5 m down to ground) — the lawn platform covers
  // the bottom half of that face, leaving a 0.75 m "cliff" above the lawn
  // that the terrace-edge hedge below sits on top of. -----------------------
  {
    const grassTop = pbr({ dir: 'assets/textures/grass', color: 0x5a8a3c, repeat: [6, 1], roughness: 1 });
    const lw = LAWN.maxX - LAWN.minX, lcx = (LAWN.minX + LAWN.maxX) / 2;
    const ld = LAWN.maxZ - LAWN.minZ, lcz = (LAWN.minZ + LAWN.maxZ) / 2;
    const lawn = new THREE.Mesh(
      new THREE.BoxGeometry(lw, LAWN.h, ld),
      [concreteSide, concreteSide, grassTop, concreteSide, concreteSide, concreteSide]
    );
    lawn.position.set(lcx, LAWN.h / 2, lcz);
    lawn.castShadow = true; lawn.receiveShadow = true;
    scene.add(lawn);

    // South retaining edge (drop to ground level) — the lawn box's own
    // south face already reads as the wall; just add the fall collider.
    addBox(LAWN.minX, LAWN.maxZ - 0.15, LAWN.maxX, LAWN.maxZ + 0.15);

    // East cap where the lawn meets the entrance-wall line (x=-12): a small
    // concrete end-wall + hedge on top, closing the lawn off from the
    // full-height ground east of the entrance wall, plus a fall collider.
    const capWall = new THREE.Mesh(new THREE.BoxGeometry(0.3, LAWN.h, ld), wallMat);
    capWall.position.set(LAWN.maxX, LAWN.h / 2, lcz);
    capWall.castShadow = true; capWall.receiveShadow = true;
    scene.add(capWall);
    const capHedge = new THREE.Mesh(new THREE.BoxGeometry(0.5, hedgeH, ld), hedgeMat);
    capHedge.position.set(LAWN.maxX, LAWN.h + hedgeH / 2, lcz);
    capHedge.castShadow = true; capHedge.receiveShadow = true;
    scene.add(capHedge);
    addBox(LAWN.maxX - 0.15, LAWN.minZ, LAWN.maxX + 0.2, LAWN.maxZ);

    // Terrace-edge hedge above the lawn (continuation of the terrace-edge
    // hedge line), continuous except the small hedge-gap passage (LAWN_STAIR).
    const hedgeSegs = [
      { minX: LAWN.minX, maxX: LAWN_STAIR.minX },
      { minX: LAWN_STAIR.maxX, maxX: LAWN.maxX },
    ];
    for (const seg of hedgeSegs) {
      const segW = seg.maxX - seg.minX;
      if (segW <= 0) continue;
      const segCx = (seg.minX + seg.maxX) / 2;
      const hedge = new THREE.Mesh(new THREE.BoxGeometry(segW, hedgeH, hedgeDepth), hedgeMat);
      hedge.position.set(segCx, deckH + hedgeH / 2, p.maxZ);
      hedge.castShadow = true; hedge.receiveShadow = true;
      scene.add(hedge);
      addBox(seg.minX, p.maxZ - 0.3, seg.maxX, p.maxZ + 0.15);
    }

    // Small stair through the hedge gap (no railing): 3 wood treads from the
    // terrace top down to the lawn, matching the LAWN_STAIR ramp in
    // groundHeight() exactly (same lerp formula) so the visual steps line
    // up with what the player actually walks on.
    const sw = LAWN_STAIR.maxX - LAWN_STAIR.minX, scx = (LAWN_STAIR.minX + LAWN_STAIR.maxX) / 2;
    for (let i = 0; i < 3; i++) {
      const z = p.maxZ + stepDepth / 2 + i * stepDepth;          // -20.8, -20.4, -20.0
      const topY = p.h + ((z - p.maxZ) / 1.2) * (LAWN.h - p.h);   // same lerp as groundHeight()
      const step = new THREE.Mesh(new THREE.BoxGeometry(sw, stepH, stepDepth), woodMat);
      step.position.set(scx, topY - stepH / 2, z);
      step.castShadow = true; step.receiveShadow = true;
      scene.add(step);
    }
  }
}

/**
 * Simple sloped handrails on both sides of the main staircase: posts + a
 * single top rail following the slope from the terrace top (`zTop`/`yTop`)
 * down to ground level (`zBottom`/`yBottom`), plus a thin fall collider
 * along each rail line so the player can't step off the side of the stairs.
 */
function buildStairRailing(scene, xLeft, xRight, zTop, zBottom, yTop, yBottom) {
  const dz = zBottom - zTop, dy = yBottom - yTop;
  const len = Math.hypot(dz, dy);
  const dir = new THREE.Vector3(0, dy, dz).normalize();
  const postCount = 5;
  const railH = 0.9;

  for (const x of [xLeft, xRight]) {
    for (let i = 0; i <= postCount; i++) {
      const t = i / postCount;
      const z = zTop + t * dz;
      const y = yTop + t * dy;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, railH, 8), metalDark);
      post.position.set(x, y + railH / 2, z);
      post.castShadow = true;
      scene.add(post);
    }
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, len), metalDark);
    rail.position.set(x, (yTop + yBottom) / 2 + railH, (zTop + zBottom) / 2);
    rail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    scene.add(rail);

    addBox(x - 0.08, Math.min(zTop, zBottom), x + 0.08, Math.max(zTop, zBottom));
  }
}

/**
 * A slatted wooden pergola (posts + beams + slats only, no greenery), built
 * as a group so it can be dropped onto the plateau (`y` = base offset, e.g.
 * PLATEAU.h).
 */
function buildPergola(scene, cx, cz, w, d, y = 0) {
  const g = new THREE.Group();
  g.position.set(cx, y, cz);
  scene.add(g);

  const postMat = wood(0x8a5a33);
  const beamMat = wood(0x9a6a40);
  const hw = w / 2, hd = d / 2, top = 2.6;

  // Corner + mid posts (world-space colliders; the meshes hang off the group).
  for (const px of [-hw, 0, hw]) {
    for (const pz of [-hd, hd]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, top, 10), postMat);
      post.position.set(px, top / 2, pz);
      post.castShadow = true; g.add(post);
      addBox(cx + px - 0.15, cz + pz - 0.15, cx + px + 0.15, cz + pz + 0.15);
    }
  }
  // Perimeter beams (long axis)
  for (const pz of [-hd, hd]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w, 0.14, 0.14), beamMat);
    beam.position.set(0, top, pz); beam.castShadow = true; g.add(beam);
  }
  // Cross slats
  const n = Math.floor(w / 0.5);
  for (let i = 0; i <= n; i++) {
    const x = -hw + (i / n) * w;
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, d + 0.2), beamMat);
    slat.position.set(x, top + 0.08, 0); slat.castShadow = true; g.add(slat);
  }

  return g;
}

/**
 * A simple wooden railing (posts + 2 rails) with a thin collider behind it —
 * used as the barrier at the plateau's north edge, behind the clubhouse.
 */
function buildRailing(scene, minX, maxX, z, baseY) {
  const postMat = wood(0x6b4a2e);
  const railMat = wood(0x8a5a33);
  const span = maxX - minX;
  const n = Math.max(1, Math.round(span / 3));
  const railH = 1.0;

  for (let i = 0; i <= n; i++) {
    const x = minX + (i / n) * span;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, railH, 8), postMat);
    post.position.set(x, baseY + railH / 2, z);
    post.castShadow = true; scene.add(post);
  }
  for (const ry of [0.5, 1.0]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(span, 0.08, 0.08), railMat);
    rail.position.set((minX + maxX) / 2, baseY + ry, z);
    scene.add(rail);
  }
  addBox(minX, z - 0.3, maxX, z + 0.3);
}

/** Timber pergola, seating and bar in front of the clubhouse. */
export function buildClubhouse(scene) {
  const p = PLATEAU;
  const baseY = p.h;
  buildPergola(scene, -21, -30, 15, 4.5, baseY);

  // --- Terrace furniture, laid out per the TCWLayout2 sketch --------------
  const chairColor = 0x3a4a5a;

  // Bar, NE corner against the clubhouse front: a walk-in niche. The bar
  // wall stands full clubhouse height (dark wood-slat facade, matching the
  // building) and hides the counter + fridges from the terrace; staff walk
  // in from a clear aisle behind the equipment (between it and the
  // clubhouse front at z=-36) rather than serving over the wall.
  {
    const wallMinX = -19, wallMaxX = -12.4;
    const wallW = wallMaxX - wallMinX, wallCx = (wallMinX + wallMaxX) / 2;
    const wallZ = -33.8, wallH = 3.6, wallThickness = 0.12;
    const barWallMat = pbr({ dir: 'assets/textures/wood', color: 0xb0925f, repeat: [2, 1.5], roughness: 0.85 });
    const barWall = new THREE.Mesh(new THREE.BoxGeometry(wallW, wallH, wallThickness), barWallMat);
    barWall.position.set(wallCx, baseY + wallH / 2, wallZ);
    barWall.castShadow = true; barWall.receiveShadow = true;
    scene.add(barWall);
    addBox(wallMinX, wallZ - 0.1, wallMaxX, wallZ + 0.1);

    // Equipment (counter + fridges) hugs the wall's north face; a ~1.4 m
    // aisle stays clear between the equipment and the clubhouse front.
    const equipZ = wallZ - wallThickness / 2 - 0.35;   // -34.21, depth-0.7 centred against the wall face

    const counterMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.35, metalness: 0.85 });
    const counterW = 5, counterD = 0.65, counterH = 0.9;
    // Shifted 1.4 m west of the wall's own centre (was -15) so the spare
    // room the fridges need is now on the EAST end of the counter instead
    // of the west end — this is what makes the tap/fridge swap below fit
    // inside the wall footprint (wallMinX -19..wallMaxX -12.4) without the
    // fridges poking out past the wall into the arch passage.
    const counterCx = -16.4;
    const counter = new THREE.Mesh(new THREE.BoxGeometry(counterW, counterH, counterD), counterMat);
    counter.position.set(counterCx, baseY + counterH / 2, equipZ);
    counter.castShadow = true; counter.receiveShadow = true;
    scene.add(counter);
    addBox(counterCx - counterW / 2, equipZ - counterD / 2, counterCx + counterW / 2, equipZ + counterD / 2);

    // Beer tap — chrome column + angled spout + drip tray, west third of the
    // counter, spout overhanging the aisle (north) side.
    const tapX = counterCx - counterW / 2 + counterW / 6;
    const tapMat = new THREE.MeshStandardMaterial({ color: 0xd7dbe0, roughness: 0.15, metalness: 0.95 });
    const tapZ = equipZ - counterD / 2 + 0.08;
    const tapBase = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.04, 12), tapMat);
    tapBase.position.set(tapX, baseY + counterH + 0.02, tapZ);
    scene.add(tapBase);
    const tapCol = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.25, 10), tapMat);
    tapCol.position.set(tapX, baseY + counterH + 0.165, tapZ);
    scene.add(tapCol);
    const tapHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.18, 8), tapMat);
    tapHandle.position.set(tapX, baseY + counterH + 0.31, tapZ - 0.05);
    tapHandle.rotation.x = -Math.PI / 3;
    scene.add(tapHandle);
    const drip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.1), metalDark);
    drip.position.set(tapX, baseY + counterH + 0.01, tapZ - 0.06);
    scene.add(drip);

    // 2 fridges beside the counter (east end), hugging the same wall face;
    // fronts face the aisle (north) so staff can load them from behind.
    const fridgeMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.4, metalness: 0.2 });
    const doorMat = new THREE.MeshStandardMaterial({ color: 0xd0d0cc, roughness: 0.3, metalness: 0.3 });
    const fridgeW = 0.7, fridgeD = 0.7, fridgeH = 1.8;
    for (const fx of [counterCx + counterW / 2 + fridgeW / 2, counterCx + counterW / 2 + fridgeW * 1.5]) {
      const fridge = new THREE.Mesh(new THREE.BoxGeometry(fridgeW, fridgeH, fridgeD), fridgeMat);
      fridge.position.set(fx, baseY + fridgeH / 2, equipZ);
      fridge.castShadow = true; fridge.receiveShadow = true;
      scene.add(fridge);
      const door = new THREE.Mesh(new THREE.PlaneGeometry(fridgeW - 0.08, fridgeH - 0.1), doorMat);
      door.position.set(fx, baseY + fridgeH / 2, equipZ - fridgeD / 2 - 0.01);
      door.rotation.y = Math.PI;
      scene.add(door);
      addBox(fx - fridgeW / 2, equipZ - fridgeD / 2, fx + fridgeW / 2, equipZ + fridgeD / 2);
    }
  }

  // 4 rectangular tables (1.6 x 0.8, long axis along Z) in a row, 2 chairs
  // on each long side (east + west), all facing the table.
  for (const tx of [-15, -19, -23, -27]) {
    buildRectTable(scene, tx, -30, 0.8, 1.6, 0xf3f1ea, baseY);
    for (const tz of [-30.45, -29.55]) {
      buildChair(scene, tx - 0.7, tz, Math.PI / 2, chairColor, baseY);   // west side, faces east
      buildChair(scene, tx + 0.7, tz, -Math.PI / 2, chairColor, baseY);  // east side, faces west
    }
  }

  // 1 round table (r ~0.8) with 6 chairs arranged radially around it, under
  // a large parasol (pole offset 1.1 m west of the table centre so it reads
  // naturally and clears both the table and the chairs).
  {
    const rx = -38, rz = -31, tableR = 0.8, chairDist = tableR + 0.55;
    buildTable(scene, rx, rz, 0xf3f1ea, baseY, tableR);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const cxp = rx + Math.sin(a) * chairDist;
      const czp = rz + Math.cos(a) * chairDist;
      buildChair(scene, cxp, czp, a + Math.PI, chairColor, baseY);   // faces back toward the table centre
    }
    buildUmbrella(scene, rx - 1.1, rz, 0xffecc0, baseY, 2.85);
  }

  // Two facing benches and a table on the terrace above court 1.
  buildRectTable(scene, -39, -21.4, 0.85, 1.95, 0xbf9167, baseY);
  for (const dx of [-1, 1]) buildBenchBackless(scene, -39 + dx, -21.4, Math.PI / 2, baseY);
  for (const x of [-24, -19]) buildUmbrella(scene, x, -19.49, 0xd73557, LAWN.h, 1.21);
  buildUmbrella(scene, -58, -10, 0xffeacb, GARDEN.h, 2.9);
  buildRailing(scene, p.minX, p.maxX, -44, baseY);
}

/** Grotto terrace facing the upper three courts. */
export function buildRestaurant(scene) {
  const baseY = PLATEAU.h;
  // Leave the west end of the low wall open for the turn towards the clubhouse.
  {
    const left = 13.45, right = 44, depth = 0.25, height = 0.8, sink = 0.1;
    const z = GROTTO_WALK.minZ;
    const material = pbr({ dir: 'assets/textures/concrete', color: 0xede6d3, repeat: [6, 1], roughness: 0.9 });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(right - left, height + sink, depth), material);
    wall.position.set((left + right) / 2, baseY + (height - sink) / 2, z);
    wall.castShadow = true;
    wall.receiveShadow = true;
    scene.add(wall);
    addBox(left, z - depth / 2, right, z + depth / 2, baseY + height);
  }

  // Restaurant terrace (x 10..40): enlarged with the walkway move — an
  // extra south row now fits between the original tables and the
  // Mäuerchen (z -35..-22.5 is the gained space), all still north of the
  // Mäuerchen (z=-21.5) so nothing pokes into the walkway.
  const chairColor = 0x3a4a5a;
  const northRowZ = -31.35, midRowZ = -27.3, southRowZ = -23.5;
  const cols = [14, 20, 27, 34];

  for (const x of cols) {
    for (const z of [northRowZ, midRowZ]) {
      buildTable(scene, x, z, 0xf3f1ea, baseY);
      buildChair(scene, x, z - 0.7, 0, chairColor, baseY);
      buildChair(scene, x, z + 0.7, Math.PI, chairColor, baseY);
      buildChair(scene, x - 0.7, z, Math.PI / 2, chairColor, baseY);
    }
  }
  for (const x of [16, 24, 32]) {
    buildTable(scene, x, southRowZ, 0xf3f1ea, baseY);
    buildChair(scene, x, southRowZ - 0.7, 0, chairColor, baseY);
    buildChair(scene, x, southRowZ + 0.7, Math.PI, chairColor, baseY);
    buildChair(scene, x - 0.7, southRowZ, Math.PI / 2, chairColor, baseY);
    buildChair(scene, x + 0.7, southRowZ, -Math.PI / 2, chairColor, baseY);
  }

  buildUmbrella(scene, 14, midRowZ, 0xffecc0, baseY);
  buildUmbrella(scene, 20, northRowZ, 0xffecc0, baseY);
  buildUmbrella(scene, 27, midRowZ, 0xffecc0, baseY);
  buildUmbrella(scene, 34, northRowZ, 0xffecc0, baseY);
  buildUmbrella(scene, 16, southRowZ, 0xffecc0, baseY);
  buildUmbrella(scene, 32, southRowZ, 0xffecc0, baseY);
}

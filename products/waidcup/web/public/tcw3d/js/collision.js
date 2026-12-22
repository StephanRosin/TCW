// Simple axis-aligned collision. All colliders are boxes in the XZ plane.
// The player is treated as a circle of a given radius and pushed out of any box it overlaps.

export const colliders = [];

// The clubhouse terrace is elevated above the courts.
export const PLATEAU = { minX: -48, maxX: 48, minZ: -48, maxZ: -21, h: 1.5, stepDepth: 2.4 };
// A single narrow staircase, aligned with the gate-to-court-1/2 corridor at
// x=-31.2 — the only place the full-height (1.5 m) terrace steps down to
// ground level. East of it (x -29.5..-12) the terrace steps down only half
// as far, onto the half-height lawn (see LAWN below); east of the lawn
// (x=-12..48, behind the entrance wall) the south edge is a continuous
// full-height retaining wall — see buildTerracePlateau, which derives its
// wall segments from these ranges.
export const RAMPS = [ { minX: -33, maxX: -29.5 } ];

// Half-height lawn terrace east of the main stairs: the plateau's south
// edge drops only 0.75 m here (instead of the full 1.5 m), down to a grass
// deck that runs alongside the main staircase before dropping the
// remaining 0.75 m to ground level at LAWN.maxZ.
export const LAWN = { minX: -29.5, maxX: -12, minZ: -21, maxZ: -18.6, h: 0.75 };
// Small hedge-gap stair down from the terrace onto the lawn (no railing) —
// a short lerp from PLATEAU.h to LAWN.h over the same 1.2 m the hedge gap
// spans, so the visual steps (buildTerracePlateau) line up with this ramp.
export const LAWN_STAIR = { minX: -28.2, maxX: -27.0 };

// The Grotto promenade runs at terrace height, sloping down to the parking aisle.
export const GROTTO_WALK = { minX: 10, maxX: PLATEAU.maxX, minZ: PLATEAU.maxZ, maxZ: -18.3, h: PLATEAU.h };
export const PARKING = { minX: 48.8, maxX: 58.8, minZ: -37, maxZ: 13, rampEnd: 54.5, height: 0.05, z: (GROTTO_WALK.minZ + GROTTO_WALK.maxZ) / 2 };
export const CLUB_ROUTE = [
  [56, PARKING.z], [12.1, PARKING.z], [12.1, -24], [-30, -24], [-30, -34.9],
];

// Height datum for the west side: top row of the spectator stand at court 1.
export const COURT_ONE = { minX: PLATEAU.minX, maxX: RAMPS[0].minX, maxZ: -18 };
export const SHRUBS = { minX: LAWN.maxX, maxX: GROTTO_WALK.minX, minZ: PLATEAU.maxZ, maxZ: -18 };
export const STAND = { fenceHeight: 0.8, rows: 5, rise: 0.4, run: 1, frontX: -49, minZ: -16.5, maxZ: 4.5 };
export const GARDEN = {
  minX: -75, maxX: PLATEAU.minX, minZ: -42, maxZ: 21,
  h: STAND.rows * STAND.rise,
};
export const PRACTICE = {
  minX: -70, maxX: -55.5, minZ: -34, maxZ: -24, h: GARDEN.h + 0.5, gate: 1.1,
};

const fraction = (value) => Math.max(0, Math.min(1, value));

export function lawnHeight(x, z) {
  // The lawn meets the rear of the stand, with a grass bank at each end.
  const acrossStand = fraction((STAND.frontX - x) / (STAND.run * STAND.rows));
  const garden = GARDEN.h * acrossStand;
  const rise = fraction((PLATEAU.minX - x) / (PLATEAU.minX - PRACTICE.maxX));
  const practice = PLATEAU.h + rise * (PRACTICE.h - PLATEAU.h);

  // Blend across the grass paths, without changing the height of the blue surface.
  const landing = PLATEAU.h + rise * (GARDEN.h - PLATEAU.h);
  const toGarden = fraction((z - PRACTICE.maxZ) / (PLATEAU.maxZ - PRACTICE.maxZ));
  const toStand = fraction((z - COURT_ONE.maxZ) / (STAND.minZ - COURT_ONE.maxZ));
  const approach = practice + toGarden * (landing - practice);
  const bank = Math.min(1, (x - GARDEN.minX) / 5, (z - GARDEN.minZ) / 6, (GARDEN.maxZ - z) / 3);
  return Math.max(0, bank) * (approach + toStand * (garden - approach));
}

// Approximate the uphill woodland behind the buildings. The court beds stay level.
// Taper back to street height on the parking side.
export function hillsideHeight(x, z) {
  const uphill = Math.max(0, -z - 40);
  const across = Math.max(0, Math.min(1, (56 - x) / 8, (x + 140) / 76));
  const rise = Math.min(1, uphill / 8) * PLATEAU.h;
  return across * (rise + Math.min(6, Math.max(0, uphill - 8) * 0.115));
}

export function groundHeight(x, z) {
  const p = PLATEAU;
  if (z < p.minZ) return hillsideHeight(x, z);
  if (z >= STAND.minZ && z <= STAND.maxZ && x < STAND.frontX && x >= STAND.frontX - STAND.rows * STAND.run) {
    return Math.ceil((STAND.frontX - x) / STAND.run) * STAND.rise;
  }
  if (x < p.minX && x >= GARDEN.minX && z >= GARDEN.minZ && z <= GARDEN.maxZ) {
    return Math.max(lawnHeight(x, z), hillsideHeight(x, z));
  }
  if (x > p.maxX && x <= PARKING.rampEnd && z >= GROTTO_WALK.minZ && z <= GROTTO_WALK.maxZ) {
    const t = (x - p.maxX) / (PARKING.rampEnd - p.maxX);
    return p.h + t * (PARKING.height - p.h);
  }
  if (x >= PARKING.minX && x <= PARKING.maxX && z >= PARKING.minZ && z <= PARKING.maxZ) return PARKING.height;
  if (x >= PARKING.maxX && x <= 79 && z >= 1 && z <= 16) return PARKING.height;
  if (x < p.minX || x > p.maxX) return hillsideHeight(x, z);
  if (z >= p.minZ && z <= p.maxZ) return p.h;

  if (z > p.maxZ && z <= COURT_ONE.maxZ && x <= COURT_ONE.maxX) return p.h;
  if (z > SHRUBS.minZ && z <= SHRUBS.maxZ && x >= SHRUBS.minX && x <= SHRUBS.maxX) return p.h;

  // Grotto walkway extension (checked before the ramp/lawn logic below —
  // its x-range (10..48) doesn't overlap RAMPS/LAWN anyway, but it's the
  // same south-of-the-plateau shape so it belongs alongside them).
  if (x >= GROTTO_WALK.minX && x <= GROTTO_WALK.maxX && z > GROTTO_WALK.minZ && z <= GROTTO_WALK.maxZ) {
    return GROTTO_WALK.h;
  }

  // Main staircase: full 1.5 -> 0 ramp, limited to the RAMPS x-range.
  if (z > p.maxZ && z <= p.maxZ + p.stepDepth) {
    const r = RAMPS[0];
    if (x >= r.minX && x <= r.maxX) {
      return p.h * (1 - (z - p.maxZ) / p.stepDepth);
    }
  }

  // Half-height lawn terrace (its own x/z strip, independent of RAMPS).
  if (x >= LAWN.minX && x <= LAWN.maxX && z > LAWN.minZ && z <= LAWN.maxZ) {
    if (x >= LAWN_STAIR.minX && x <= LAWN_STAIR.maxX && z <= -19.8) {
      const t = (z - LAWN.minZ) / 1.2;   // 0 at z=-21, 1 at z=-19.8
      return p.h + t * (LAWN.h - p.h);   // lerp 1.5 -> 0.75
    }
    return LAWN.h;
  }

  return 0;
}

/** Register an axis-aligned box collider (world coordinates). */
// `top` = Oberkante der Box (Default Infinity = volle Wand). Der Spieler
// (resolveCollisions) ignoriert `top`; nur die Ballphysik nutzt sie, damit
// niedrige Objekte (Netze, Bänke) überflogen werden können.
export function addBox(minX, minZ, maxX, maxZ, top = Infinity) {
  colliders.push({ minX, minZ, maxX, maxZ, top });
}

/** Add a thin wall between two points (only horizontal/vertical walls). */
export function addWall(x1, z1, x2, z2, thickness = 0.15) {
  const t = thickness / 2;
  addBox(
    Math.min(x1, x2) - t, Math.min(z1, z2) - t,
    Math.max(x1, x2) + t, Math.max(z1, z2) + t
  );
}

/**
 * Resolve the player position against all colliders.
 * Mutates `pos` (a THREE.Vector3) in place, only touching x and z.
 */
export function resolveCollisions(pos, radius) {
  for (const b of colliders) {
    // Closest point on the box to the circle centre.
    const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
    const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const distSq = dx * dx + dz * dz;

    if (distSq > radius * radius) continue;

    if (distSq > 1e-8) {
      // Outside the box but within radius: push straight out.
      const dist = Math.sqrt(distSq);
      const push = radius - dist;
      pos.x += (dx / dist) * push;
      pos.z += (dz / dist) * push;
    } else {
      // Centre is inside the box: push out along the axis of least penetration.
      const penLeft = pos.x - b.minX;
      const penRight = b.maxX - pos.x;
      const penFront = pos.z - b.minZ;
      const penBack = b.maxZ - pos.z;
      const minPen = Math.min(penLeft, penRight, penFront, penBack);
      if (minPen === penLeft) pos.x = b.minX - radius;
      else if (minPen === penRight) pos.x = b.maxX + radius;
      else if (minPen === penFront) pos.z = b.minZ - radius;
      else pos.z = b.maxZ + radius;
    }
  }
}

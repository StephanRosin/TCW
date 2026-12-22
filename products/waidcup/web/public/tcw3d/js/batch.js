import * as THREE from 'three';

// A chair has six meshes, and every fence post, roof slat and scoreboard bead
// used to cost its own draw call. Only combine identical static primitives.
// Run before adding the live displays, player and balls, which change at runtime.
export function batchFixtures(scene) {
  const batches = new Map();
  scene.updateMatrixWorld();
  scene.traverse((mesh) => {
    if (!mesh.isMesh || mesh.isInstancedMesh || mesh.children.length) return;
    const { material, geometry } = mesh;
    if (!material.isMeshStandardMaterial || material.map || material.transparent) return;
    if (!['CylinderGeometry', 'BoxGeometry', 'SphereGeometry', 'ConeGeometry'].includes(geometry.type)) return;
    const key = JSON.stringify([
      geometry.type,
      geometry.parameters,
      material.color.getHex(),
      material.emissive.getHex(),
      material.emissiveIntensity,
      material.metalness,
      material.roughness,
      material.side,
      mesh.castShadow,
      mesh.receiveShadow,
    ]);
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(mesh);
  });
  for (const parts of batches.values()) {
    if (parts.length < 3) continue;
    const first = parts[0];
    const batch = new THREE.InstancedMesh(first.geometry, first.material, parts.length);
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    parts.forEach((mesh, index) => {
      batch.setMatrixAt(index, mesh.matrixWorld);
      mesh.removeFromParent();
    });
    scene.add(batch);
  }
}

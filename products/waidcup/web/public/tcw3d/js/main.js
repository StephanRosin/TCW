import { batchFixtures } from './batch.js';
import { createViews } from './views.js';
import * as THREE from 'three';
import { createScene, createSky, createLights, createGround } from './world.js';
import { buildCourtRow } from './tennis.js';
import { buildTerracePlateau, buildClubhouse, buildRestaurant } from './props.js';
import { buildEntrance } from './entrance.js';
import { buildScreens } from './screens.js';
import { buildCars } from './vehicles.js';
import { buildSite } from './site.js';
import { buildPark } from './park.js';
import { createPlayer } from './player.js';
import { createBalls } from './balls.js';
import { groundHeight } from './collision.js';
import { initMusic } from './audio.js';

const app = document.getElementById('app');

// --- Renderer ---
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
// The site and sun are fixed. Only moving balls change, so they stay out of the static shadow map.
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.03;
app.appendChild(renderer.domElement);

// --- Scene / sky / lights / ground ---
const scene = createScene();
const sunDir = createSky(scene);
createLights(scene, sunDir);
createGround(scene);

// --- Camera ---
const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 1200);

// --- Facility ---
buildCourtRow(scene);
buildTerracePlateau(scene);
const panes = buildSite(scene);
const carFinishes = buildCars(scene);
buildClubhouse(scene);
buildRestaurant(scene);

// --- Entrance portal: stone arch, TCW logo, Waidcup poster, forecourt plaza ---
const { startPos, lookTarget } = buildEntrance(scene);
batchFixtures(scene);

// --- Standing screens on the tennis-club terrace (placeholder panels; ---
// wired up for the Waidcup host via window.__tcw.setScreen).
const screenPanels = buildScreens(scene);

// --- Forest ring ---
buildPark(scene);

// --- Player ---
const player = createPlayer(camera, renderer.domElement, startPos, lookTarget);
scene.add(camera);

// --- Ball werfen (linke Maustaste laden/loslassen) ---
const powerRing = document.getElementById('power-ring');
const balls = createBalls(scene, camera, powerRing);
const dom = renderer.domElement;
const isLocked = () => document.pointerLockElement === dom;
dom.addEventListener('mousedown', (e) => { if (e.button === 0 && isLocked()) balls.startCharge(); });
window.addEventListener('mouseup', (e) => { if (e.button === 0) balls.release(); });
// Ladung abbrechen (nicht werfen), wenn der Pointer-Lock verloren geht.
document.addEventListener('pointerlockchange', () => { if (!isLocked()) balls.cancel(); });
window.addEventListener('blur', () => balls.cancel());

// --- Terrace music: positional speaker on the bar wall, alternating tracks.
// Playback only starts on the "Rundgang" click (autoplay policy).
const music = location.pathname.includes('/tcw3d/') ? null : initMusic(camera, scene);

const views = createViews({camera,dom,player,startPos,lookTarget,music});
const loading = document.getElementById('loading');
// A single static capture of the grounds supplies reflections to paint, glass and rims.
THREE.DefaultLoadingManager.onLoad = () => {
  THREE.DefaultLoadingManager.onLoad = undefined;
  const reflection = new THREE.WebGLCubeRenderTarget(128);
  const probe = new THREE.CubeCamera(.5, 500, reflection);
  probe.position.set(1, 5, -27);
  probe.update(renderer, scene);
  for (const material of [panes, ...carFinishes]) {
    material.envMap = reflection.texture;
    material.envMapIntensity = material === panes ? 2.1 : 1.65;
    material.needsUpdate = true;
  }
  renderer.shadowMap.needsUpdate = true;
  views.invalidate();
};

// --- Resize ---
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  views.resize();
});

// Debug handle (harmless; handy for inspecting the scene from the console).
window.__tcw = { scene, camera, renderer, music: music?.audio };

window.__tcw.teleport = (x, z, yawDeg = 0) => {
  camera.position.set(x, 1.7 + groundHeight(x, z), z);
  camera.rotation.set(0, yawDeg * Math.PI / 180, 0);
  player.setView(x,z,yawDeg);
  views.teleport();
};

// --- Standing-screen API (for the Waidcup host) ----------------
// `screens[i]` is the panel Mesh (east -> west, i = 0..3). `setScreen(i, source)`
// accepts a THREE.Texture, HTMLCanvasElement, HTMLImageElement or
// HTMLVideoElement, wraps it in the right texture type, sets sRGB colour
// space, and assigns it to the panel's material map. The placeholder panel
// material is tinted dark (0x0d1420) so it reads as an "off" screen; since
// three.js multiplies map x color, a texture assigned without resetting the
// colour to white would render near-black. `setScreen(i, null)` clears the
// map and restores the dark placeholder. Textures created by setScreen
// itself (from a canvas/video/image source) are tracked via
// `panel.userData.ownedTexture` and disposed on the next call; a
// caller-supplied THREE.Texture is never disposed by this API.
window.__tcw.screens = screenPanels;
window.__tcw.setScreen = (i, source) => {
  views.invalidate();
  const panel = screenPanels[i];
  if (!panel) { console.warn(`setScreen: invalid screen index ${i}`); return; }

  // Dispose the previous texture only if setScreen created it itself.
  if (panel.userData.ownedTexture) panel.material.map?.dispose?.();
  panel.userData.ownedTexture = false;

  if (source == null) {
    panel.material.map = null;
    panel.material.color.set(0x0d1420);
    panel.material.needsUpdate = true;
    return;
  }

  let tex, owned = true;
  if (source instanceof THREE.Texture) {
    tex = source;
    owned = false;   // caller owns it; never dispose it from here
  } else if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
    tex = new THREE.VideoTexture(source);
  } else if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    tex = new THREE.CanvasTexture(source);
  } else if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    tex = new THREE.Texture(source);
    tex.needsUpdate = true;
  } else {
    console.warn(`setScreen: unsupported source type for screen ${i}`, source);
    return;
  }
  tex.colorSpace = THREE.SRGBColorSpace;
  panel.material.map = tex;
  panel.material.color.set(0xffffff);   // undo the dark placeholder tint so the map shows at full brightness
  panel.material.needsUpdate = true;
  panel.userData.ownedTexture = owned;
};

// --- Loop ---
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (!views.update(dt) && !balls.hasActiveBalls() && !screenPanels.some(panel => panel.material.map?.isVideoTexture)) return;
  balls.update(dt);
  renderer.render(scene, camera);
}

// Hide the loading screen once the first frame is ready.
requestAnimationFrame(() => {
  animate();
  loading.classList.add('hidden');
});

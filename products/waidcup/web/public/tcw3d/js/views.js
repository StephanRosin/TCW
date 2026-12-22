import * as THREE from 'three';
import { CLUB_ROUTE } from './collision.js';

const copy = {
  de: {
    home: 'Übersicht',
    club: 'Clubhaus',
    courts: 'Plätze',
    balcony: 'Terrasse',
    walk: 'Rundgang',
    loading: 'Anlage wird geladen …',
    help: 'Steuerung',
    fullscreen: 'Vollbild',
    plus: 'Vergrössern',
    minus: 'Verkleinern',
    parking: 'Parkplatz',
    guide:
      'Links ziehen zum Drehen, Mausrad zum Zoomen. In der Übersicht verschiebst du den Ausschnitt mit der rechten Maustaste, Umschalt + Ziehen oder den Pfeiltasten.\nWähle eine Ansicht oder klicke auf eine Markierung. Mit «Rundgang» startest du dort zu Fuss.',
    hud: 'WASD / Pfeile · Gehen    Shift · Rennen    Maus · Schauen    Klick halten · Werfen    Esc · Übersicht',
  },
  en: {
    home: 'Overview',
    club: 'Clubhouse',
    courts: 'Courts',
    balcony: 'Terrace',
    walk: 'Walk',
    loading: 'Loading the grounds …',
    help: 'Controls',
    fullscreen: 'Full screen',
    plus: 'Zoom in',
    minus: 'Zoom out',
    parking: 'Parking',
    guide:
      'Drag to rotate, scroll to zoom. In Overview, drag with the right mouse button, Shift-drag or use the arrow keys to pan.\nSelect a view or a building marker. Choose “Walk” to explore that area on foot.',
    hud: 'WASD / arrows · Walk    Shift · Run    Mouse · Look    Hold click · Throw    Esc · Overview',
  },
  fr: {
    home: 'Vue aérienne',
    club: 'Club-house',
    courts: 'Courts',
    balcony: 'Terrasse',
    walk: 'À pied',
    loading: 'Chargement du club …',
    help: 'Commandes',
    fullscreen: 'Plein écran',
    plus: 'Zoom avant',
    minus: 'Zoom arrière',
    parking: 'Parking',
    guide:
      'Fais glisser pour tourner et utilise la molette pour zoomer. En vue aérienne, déplace la vue avec les flèches ou fais glisser avec le bouton droit ou la touche Maj enfoncée.\nChoisis une vue ou un repère, puis « À pied » pour explorer les lieux.',
    hud: 'WASD / flèches · Marcher    Maj · Courir    Souris · Regarder    Clic maintenu · Lancer    Échap · Vue aérienne',
  },
  it: {
    home: 'Panoramica',
    club: 'Clubhouse',
    courts: 'Campi',
    balcony: 'Terrazza',
    walk: 'A piedi',
    loading: 'Caricamento del club …',
    help: 'Comandi',
    fullscreen: 'Schermo intero',
    plus: 'Ingrandisci',
    minus: 'Riduci',
    parking: 'Parcheggio',
    guide:
      'Trascina per ruotare e usa la rotellina per lo zoom. Nella panoramica sposta la vista con le frecce o trascina con il tasto destro o tenendo premuto Maiusc.\nScegli una vista o un indicatore, poi «A piedi» per esplorare la zona.',
    hud: 'WASD / frecce · Cammina    Maiusc · Corri    Mouse · Guarda    Clic prolungato · Lancia    Esc · Panoramica',
  },
};

// Camera eye, focal point and a safe walking position (x, z, yaw) for each stop.
const views = {
  home: { eye: [-30, 74, 84], at: [-4, 0, -11], fov: 41 },
  club: { eye: [-33, 8.7, -13], at: [-24, 3.7, -32], fov: 51, walk: [-22, -23, 0] },
  balcony: { eye: [-6, 11.8, -39], at: [-28, 1, -8], fov: 58, walk: [-17, -23, 155] },
  courts: { eye: [-40, 5, 15.4], at: [-32, 1.2, -6], fov: 66, walk: [-39, 13, -15] },
  parking: { eye: [64, 23, 13], at: [49, 0, -13], fov: 57, walk: [...CLUB_ROUTE[0], 90] },
  grotto: { eye: [20, 8, -16], at: [24, 4, -34], fov: 56, walk: [12.4, -22, -39] },
};

export function createViews({ camera, dom, player, startPos, lookTarget, music }) {
  const el = (id) => document.getElementById(id);
  const language = new URLSearchParams(location.search).get('lang');
  const labels = Object.hasOwn(copy, language) ? copy[language] : copy.de;
  document.documentElement.lang = labels === copy.de ? 'de' : language;
  for (const item of document.querySelectorAll('[data-t]')) item.textContent = labels[item.dataset.t];
  for (const id of ['help', 'fullscreen', 'plus', 'minus']) {
    el(id).title = labels[id];
    el(id).setAttribute('aria-label', labels[id]);
  }
  el('guide').textContent = labels.guide;
  el('hud').textContent = labels.hud;
  const overlay = el('overlay');
  const buttons = document.querySelectorAll('nav [data-view]');
  const pins = [
    ['club', -28, 5.3, -39],
    ['grotto', 24, 9, -41],
    ['parking', 56, 0.2, -10],
  ].map(([id, x, y, z]) => ({
    node: document.querySelector(`#pins [data-view="${id}"]`),
    position: new THREE.Vector3(x, y, z),
  }));
  const initialYaw = THREE.MathUtils.radToDeg(Math.atan2(startPos.x - lookTarget.x, startPos.z - lookTarget.z));
  const focus = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const spherical = new THREE.Spherical();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let walking = false;
  let current = 'home';
  let flight = null;
  let drag = null;
  const arrows = new Set();
  const canPan = () => current === 'home' && !walking;
  let dirty = true;

  function positionPins() {
    camera.updateMatrixWorld();
    for (const { node, position } of pins) {
      const pt = position.clone().project(camera);
      const x = ((pt.x + 1) * innerWidth) / 2,
        y = ((1 - pt.y) * innerHeight) / 2;
      node.hidden =
        current !== 'home' ||
        pt.z > 1 ||
        x < 72 ||
        x > innerWidth - 72 ||
        y < 76 ||
        y > innerHeight - 55 ||
        (y < 145 && (x < 240 || x > innerWidth - 145));
      node.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    }
  }
  function point(eye, at, fov) {
    camera.position.copy(eye);
    camera.fov = fov;
    camera.updateProjectionMatrix();
    focus.copy(at);
    camera.lookAt(focus);
    positionPins();
    dirty = true;
  }
  function go(id, instant = false) {
    arrows.clear();
    current = id;
    const view = views[id];
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.view === id));
    const eye = new THREE.Vector3(...view.eye);
    const at = new THREE.Vector3(...view.at);
    const fov = THREE.MathUtils.clamp(view.fov * Math.max(1, 1.62 / camera.aspect), view.fov, 85);
    if (instant || motion.matches) {
      flight = null;
      point(eye, at, fov);
      return;
    }
    flight = {
      start: performance.now(),
      from: camera.position.clone(),
      to: eye,
      origin: focus.clone(),
      at,
      fromFov: camera.fov,
      fov,
    };
  }
  function orbit(dx, dy, scale) {
    if (walking) return;
    flight = null;
    spherical.setFromVector3(offset.subVectors(camera.position, focus));
    spherical.theta -= dx * 0.006;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi - dy * 0.005, 0.09, 1.46);
    spherical.radius = THREE.MathUtils.clamp(spherical.radius * scale, 8, 173);
    point(offset.setFromSpherical(spherical).add(focus), focus, camera.fov);
  }
  // Move eye and orbit centre together along the ground. Convert screen pixels
  // at the current zoom to metres, compensating for the angle of the view.
  function pan(dx, dy) {
    if (!canPan()) return;
    flight = null;
    const range = camera.position.distanceTo(focus);
    const metresPerPixel = (2 * range * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / dom.clientHeight;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const back = new THREE.Vector3().crossVectors(right, camera.up);
    const tilt = Math.max(0.3, (camera.position.y - focus.y) / range);
    const target = focus
      .clone()
      .addScaledVector(right, dx * metresPerPixel)
      .addScaledVector(back, (dy * metresPerPixel) / tilt);
    // Keep the pivot inside the club grounds so it is easy to find the site again.
    target.x = THREE.MathUtils.clamp(target.x, -69, 65);
    target.z = THREE.MathUtils.clamp(target.z, -50, 24);
    const eye = offset.subVectors(camera.position, focus).add(target);
    point(eye, target, camera.fov);
  }
  dom.addEventListener('contextmenu', (e) => {
    if (canPan()) e.preventDefault();
  });
  dom.addEventListener('pointerdown', (e) => {
    const panning = canPan() && (e.button === 2 || (e.button === 0 && e.shiftKey));
    if (walking || (!panning && e.button !== 0)) return;
    dom.setPointerCapture(e.pointerId);
    drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, panning };
  });
  dom.addEventListener('pointermove', (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (drag.panning) pan(-dx, -dy);
    else orbit(dx, dy, 1);
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  window.addEventListener('keydown', (e) => {
    if (!canPan() || !e.key.startsWith('Arrow') || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    arrows.add(e.key);
  });
  window.addEventListener('keyup', (e) => arrows.delete(e.key));
  window.addEventListener('blur', () => arrows.clear());
  dom.addEventListener('lostpointercapture', () => {
    drag = null;
  });
  dom.addEventListener(
    'wheel',
    (e) => {
      if (walking || e.ctrlKey) return;
      e.preventDefault();
      orbit(0, 0, Math.exp(THREE.MathUtils.clamp(e.deltaY * 0.0015, -0.3, 0.3)));
    },
    { passive: false },
  );
  el('plus').onclick = () => orbit(0, 0, 0.82);
  el('minus').onclick = () => orbit(0, 0, 1.22);
  for (const button of document.querySelectorAll('[data-view]')) button.onclick = () => go(button.dataset.view);
  function toggleHelp(open) {
    el('guide').hidden = !open;
    el('help').setAttribute('aria-expanded', String(open));
  }
  el('help').onclick = () => toggleHelp(el('guide').hidden);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') toggleHelp(false);
  });
  el('fullscreen').hidden = !document.fullscreenEnabled;
  el('fullscreen').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  };
  el('play').onclick = () => {
    const [x, z, yaw] = views[current].walk ?? [startPos.x, startPos.z, initialYaw];
    flight = null;
    arrows.clear();
    walking = true;
    toggleHelp(false);
    overlay.classList.add('hidden');
    camera.fov = 72;
    camera.updateProjectionMatrix();
    player.setView(x, z, yaw);
    player.start();
    music?.start();
  };
  player.onStop = () => {
    walking = false;
    overlay.classList.remove('hidden');
    go('home', true);
  };
  go('home', true);
  return {
    teleport() {
      flight = null;
      dirty = true;
      positionPins();
    },
    resize() {
      if (!walking) go(current, true);
    },
    invalidate() {
      dirty = true;
    },
    update(dt) {
      if (walking) {
        player.update(dt);
        return true;
      }
      if (arrows.size) {
        const step = dom.clientHeight * dt * 0.45;
        const x = Number(arrows.has('ArrowRight')) - Number(arrows.has('ArrowLeft'));
        const y = Number(arrows.has('ArrowDown')) - Number(arrows.has('ArrowUp'));
        pan(x * step, y * step);
      }
      if (flight) {
        const f = flight;
        const t = Math.min((performance.now() - f.start) / 1150, 1);
        const ease = t * t * (3 - 2 * t);
        const eye = f.from.clone().lerp(f.to, ease);
        eye.y += Math.sin(Math.PI * ease) * Math.min(f.from.distanceTo(f.to) * 0.32, 17);
        point(eye, f.origin.clone().lerp(f.at, ease), THREE.MathUtils.lerp(f.fromFov, f.fov, ease));
        if (t === 1) flight = null;
      }
      const render = dirty;
      dirty = false;
      return render;
    },
  };
}

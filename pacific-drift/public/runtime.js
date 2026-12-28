import * as T from 'three';
import { createOptics } from './optics.js';

const query = new URLSearchParams(location.search);
const touch = matchMedia('(pointer:coarse)').matches;
const clamp = T.MathUtils.clamp;
const STEP = 1 / 120;

export async function start() {
  const surface = document.querySelector('#gl');
  const context = surface.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!context) throw Error('WebGL 2 is required. Please enable hardware acceleration in your browser.');
  const renderer = new T.WebGLRenderer({ canvas: surface, context });
  renderer.info.autoReset = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;

  const optics = await createOptics(renderer, document.querySelector('#gpu'), { forceGL: query.has('gl') });
  const hud = document.querySelector('#hud').getContext('2d');
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(54, innerWidth / Math.max(1, innerHeight), 0.15, 5400);
  const keys = new Set();
  const stick = { x: 0, z: 0, id: null, ox: 0, oy: 0, boost: false };

  const { createGame } = await import('./game.js');
  const game = await createGame({
    scene,
    camera,
    renderer,
    keys,
    stick,
    touch,
    hdr: optics.mode !== 'WebGL2-LDR',
    query,
    onResume: () => { if (paused) togglePause(); },
    onTogglePause: () => togglePause(),
    onRestart: () => { clearInput(); paused = false; clock = 0; game.reset(true); }
  });

  let width, height, scale = 1;
  function resize() {
    width = Math.max(1, innerWidth);
    height = Math.max(1, innerHeight);
    camera.aspect = width / height;
    game.resize?.(width, height);
    camera.updateProjectionMatrix();
    const dpr = Math.min(2, devicePixelRatio || 1);
    hud.canvas.width = Math.round(width * dpr);
    hud.canvas.height = Math.round(height * dpr);
    hud.setTransform(dpr, 0, 0, dpr, 0, 0);
    const density = Math.min(dpr, (touch ? 1280 : 2160) / Math.max(width, height)) * scale;
    optics.resize(width * density, height * density);
  }
  addEventListener('resize', resize);
  resize();

  let bank = 0, last, clock = 0, paused = false, frames = 0, seconds = 0, fps = 0, trend = 0, p99 = 0;
  let intervals = [];

  function clearInput() {
    keys.clear();
    stick.id = null;
    stick.x = stick.z = 0;
    stick.boost = false;
    bank = 0;
    last = undefined;
    trend = frames = seconds = 0;
    intervals.length = 0;
  }

  function togglePause() {
    if (game.phase !== 'playing') return;
    paused = !paused;
    clearInput();
    game.onPauseChange?.(paused);
  }

  addEventListener('blur', clearInput);
  document.addEventListener('visibilitychange', clearInput);

  addEventListener('keydown', e => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    if (e.repeat) return;
    game.unlock?.();
    if (e.code === 'Escape' || e.key === 'Escape' || e.code === 'KeyP') {
      e.preventDefault();
      return togglePause();
    }
    if (e.code === 'KeyR') {
      clearInput();
      paused = false;
      clock = 0;
      game.reset(true);
      return;
    }
    keys.add(e.code);
    game.press?.(e.code);
  });
  addEventListener('keyup', e => keys.delete(e.code));

  addEventListener('pointerdown', e => {
    if (e.target.closest?.('button, a, .ui-card')) return;
    if (stick.id !== null || !e.isPrimary || e.button !== 0) return;
    game.unlock?.();
    if (paused) { togglePause(); return; }
    if (game.phase === 'title') { game.startRun?.(); }
    else if (game.finished) { clearInput(); clock = 0; game.reset(true); return; }
    stick.ox = e.clientX;
    stick.oy = e.clientY;
    stick.id = e.pointerId;
    try { e.target.setPointerCapture(e.pointerId); } catch {}
  });
  addEventListener('pointermove', e => {
    if (stick.id !== e.pointerId) return;
    const dx = e.clientX - stick.ox, dy = e.clientY - stick.oy;
    const radius = Math.max(46, Math.hypot(dx, dy));
    stick.x = dx / radius;
    stick.z = dy / radius;
  });
  for (const kind of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    addEventListener(kind, e => {
      if (stick.id === e.pointerId) { stick.id = null; stick.x = stick.z = 0; }
    });
  }

  function measure(dt) {
    if (!dt) return;
    intervals.push(dt * 1000);
    frames++;
    seconds += dt;
    if (seconds < 1) return;
    fps = Math.round(frames / seconds);
    p99 = +intervals.sort((a, b) => a - b)[Math.ceil(frames * 0.99) - 1].toFixed(2);
    intervals.length = 0;
    frames = seconds = 0;
    if (query.has('fixed')) return;
    trend = fps < 50 ? Math.min(0, trend) - 1 : fps >= 58 ? Math.max(0, trend) + 1 : 0;
    if (trend <= -2 || trend >= 5) {
      const next = clamp(scale + (trend < 0 ? -0.1 : 0.05), 0.7, 1);
      if (next !== scale) { scale = next; resize(); }
      trend = 0;
    }
  }

  const metrics = () => ({
    mode: optics.mode,
    fps,
    p99ms: p99,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    width: surface.width,
    height: surface.height,
    scale,
    paused,
    time: clock,
    game: game.snapshot?.()
  });
  if (query.has('debug')) window.web3d = { metrics };

  function frame(now) {
    const elapsed = last === undefined ? 0 : (now - last) * 0.001;
    last = now;
    if (!paused && !document.hidden) {
      bank += Math.min(0.075, elapsed);
      while (bank >= STEP) {
        game.step(STEP);
        clock += STEP;
        bank -= STEP;
      }
    }
    const time = Math.max(0, clock - STEP + bank);
    game.sync(bank / STEP, time, paused);
    renderer.info.reset();
    optics.render(scene, camera, { time, ...game.optics });
    hud.clearRect(0, 0, width, height);
    hud.save();
    game.draw?.(hud, width, height, paused);
    hud.restore();
    if (query.has('debug')) {
      hud.save();
      const m = metrics();
      hud.font = '12px monospace';
      hud.fillStyle = 'white';
      hud.textAlign = 'center';
      hud.fillText(
        [m.mode, m.fps + ' fps', m.drawCalls + ' GL draws', m.width + '×' + m.height].join(' · '),
        width / 2,
        height - 6,
        width - 16
      );
      hud.restore();
    }
    if (!paused && !document.hidden) measure(elapsed);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

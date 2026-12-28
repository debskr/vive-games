import * as T from 'three';
import { createPacific } from './pacific.js';
import { BOUNDS, coastline, coastNormal, sampleWave, buildWorld } from './world.js';
import { createBoat } from './boat.js';
import { createCourse } from './course.js';
import { createAudio } from './audio.js';

const PRESETS = ['golden', 'sunset', 'twilight'];
const PRESET_NAMES = ['Golden Hour', 'Sunset', 'Twilight'];
const PRESET_SHORT = ['Golden', 'Sunset', 'Twilight'];
const CAM_NAMES = ['Chase', 'Hydro-Skim', 'Bay View'];
const CAM_SHORT = ['Chase', 'Skim', 'Bay'];
const START_TIME_SECONDS = 48.0;
const GATE_TIME_BONUS = 6.0;
const BUOY_TIME_BONUS = 2.0;
const STORAGE_KEY = 'pacific-drift-records-v1';

function loadRecords() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { bestTime: null, bestScore: 0 };
}

function saveRecords(rec) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(rec)); } catch {}
}

export function createGame({ scene, camera, keys, stick, touch, query, onResume, onTogglePause, onRestart }) {
  const lightweight = touch || query?.has('lite');
  const sea = createPacific(scene, {
    query: coastline,
    bounds: BOUNDS,
    preset: 'golden',
    amplitude: 1.0,
    lightweight
  });
  const world = buildWorld(scene, lightweight);
  const boat = createBoat(scene);
  const course = createCourse(scene);
  const audio = createAudio();

  // Lighting & fog synchronized with Pacific sky presets
  const sunlight = new T.DirectionalLight(0xffcf87, 2.6);
  sunlight.castShadow = !lightweight;
  sunlight.shadow.mapSize.set(1024, 1024);
  Object.assign(sunlight.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 2, far: 140 });
  sunlight.shadow.normalBias = 0.03;
  const sunTarget = new T.Object3D();
  scene.add(sunlight, sunTarget);
  sunlight.target = sunTarget;

  const skyLight = new T.HemisphereLight(0xffedde, 0x3b586e, 1.25);
  scene.add(skyLight);
  scene.fog = new T.FogExp2(0xd89c6b, 0.00116);

  const optics = { bloom: 0.24, exposure: 1.04, speed: 0 };
  let presetIdx = 0;
  let camMode = 0;
  let records = loadRecords();

  // UI DOM elements
  const overlayTitle = document.querySelector('#overlay-title');
  const overlayResult = document.querySelector('#overlay-result');
  const controlsBar = document.querySelector('#controls-bar');
  const btnLaunch = document.querySelector('#btn-launch');
  const btnSky = document.querySelector('#btn-sky');
  const btnCam = document.querySelector('#btn-cam');
  const btnSound = document.querySelector('#btn-sound');
  const btnPause = document.querySelector('#btn-pause');
  const btnBoost = document.querySelector('#btn-boost');
  const btnPrimaryAction = document.querySelector('#btn-primary-action');
  const btnSecondaryAction = document.querySelector('#btn-secondary-action');

  const resEyebrow = document.querySelector('#res-eyebrow');
  const resTitle = document.querySelector('#res-title');
  const resMedal = document.querySelector('#res-medal');
  const resSubtitle = document.querySelector('#res-subtitle');
  const statTime = document.querySelector('#stat-time');
  const statScore = document.querySelector('#stat-score');
  const statBest = document.querySelector('#stat-best');

  // --- Simulation State (120 Hz fixed step with prev/curr interpolation) ---
  let phase = 'title'; // 'title' | 'playing' | 'victory' | 'timeout'
  let simTime = 0;
  let runElapsed = 0;
  let timeLeft = START_TIME_SECONDS;
  let score = 0;
  let combo = 0;
  let comboTimer = 0;
  let airTime = 0;
  let hitCooldown = 0;
  let shake = 0;
  let boostEnergy = 100;
  let wasBoosting = false;

  const callouts = [];
  function pushCallout(text, color = '#ffe599') {
    callouts.push({ text, color, life: 1.65, maxLife: 1.65 });
    if (callouts.length > 4) callouts.shift();
  }

  const state = {
    x: -24, y: 0.5, z: 148,
    vx: 0, vy: 0, vz: 0,
    yaw: 0.16, pitch: 0, roll: 0,
    speed: 0, steerVisual: 0, boostVisual: 0,
    inWater: true, boosting: false
  };
  const prev = { x: state.x, y: state.y, z: state.z, yaw: state.yaw, pitch: 0, roll: 0, steerVisual: 0, boostVisual: 0 };

  const camPos = new T.Vector3(-21, 6, 162);
  const camLook = new T.Vector3(-24, 1.5, 140);
  const tmpTargetPos = new T.Vector3();
  const tmpTargetLook = new T.Vector3();

  function updateBarLabels() {
    const compactBar = touch || innerWidth < 640;
    const pfx = compactBar ? ['', '', ''] : ['T · ', 'C · ', 'M · '];
    btnSky.textContent = pfx[0] + (compactBar ? PRESET_SHORT[presetIdx] : PRESET_NAMES[presetIdx]);
    btnCam.textContent = pfx[1] + (compactBar ? CAM_SHORT[camMode] : CAM_NAMES[camMode]);
    btnSound.textContent = pfx[2] + (compactBar ? (audio.enabled ? 'Audio' : 'Muted') : (audio.enabled ? 'Sound On' : 'Sound Off'));
    btnSound.setAttribute('aria-pressed', String(audio.enabled));
  }

  function applyLighting(i) {
    presetIdx = i;
    sea.setPreset(PRESETS[i]);
    const u = sea.uniforms;
    sunlight.color.setHex([0xffcf87, 0xff8a46, 0xff7a66][i]);
    sunlight.intensity = [2.65, 1.95, 0.78][i];
    skyLight.color.setHex([0xffedde, 0xfba4a0, 0x8d9ce6][i]);
    skyLight.groundColor.setHex([0x3b586e, 0x3b3450, 0x1a2644][i]);
    skyLight.intensity = [1.3, 1.1, 0.85][i];
    scene.fog.color.copy(u.uFogColor.value);
    scene.fog.density = u.uFogDensity.value * 1.95;
    optics.exposure = [1.04, 1.07, 1.18][i];
    optics.bloom = [0.22, 0.27, 0.34][i];
    updateBarLabels();
  }

  function showOverlay() {
    overlayTitle.hidden = phase !== 'title';
    controlsBar.hidden = phase === 'title';
    if (phase === 'victory' || phase === 'timeout') {
      overlayResult.hidden = false;
      const won = phase === 'victory';
      resEyebrow.textContent = won ? 'Course Complete' : 'Time Expired';
      resTitle.textContent = won ? 'BAY CLEARED!' : 'OUT OF TIME';
      statTime.textContent = runElapsed.toFixed(1) + 's';
      statScore.textContent = Math.round(score).toLocaleString();
      statBest.textContent = records.bestTime ? records.bestTime.toFixed(1) + 's' : '--';
      if (won) {
        resMedal.hidden = false;
        let label = 'Bronze Mariner', cls = 'medal-bronze';
        if (runElapsed <= 46) { label = 'Gold Hydrofoil'; cls = 'medal-gold'; }
        else if (runElapsed <= 58) { label = 'Silver Wave-Rider'; cls = 'medal-silver'; }
        resMedal.className = 'medal-badge ' + cls;
        resMedal.textContent = label;
        resSubtitle.textContent = `All ${course.totalGates} coastal gates threaded across the Pacific swells.`;
      } else {
        resMedal.hidden = true;
        resSubtitle.textContent = `Reached ${course.clearedCount} of ${course.totalGates} gates. Chain hydro-boosts and solar buoys for bonus time!`;
      }
      btnPrimaryAction.textContent = 'Race Again';
      btnSecondaryAction.hidden = true;
    } else {
      overlayResult.hidden = true;
    }
  }

  function onPauseChange(isPaused) {
    if (phase !== 'playing') return;
    if (isPaused) {
      overlayResult.hidden = false;
      resEyebrow.textContent = 'Paused';
      resTitle.textContent = 'HOLDING COURSE';
      resMedal.hidden = true;
      resSubtitle.textContent = 'Press Esc to resume or R to launch a fresh run.';
      statTime.textContent = runElapsed.toFixed(1) + 's';
      statScore.textContent = Math.round(score).toLocaleString();
      statBest.textContent = records.bestTime ? records.bestTime.toFixed(1) + 's' : '--';
      btnPrimaryAction.textContent = 'Resume';
      btnSecondaryAction.hidden = false;
    } else {
      overlayResult.hidden = true;
    }
  }

  function snapshotPrev() {
    prev.x = state.x; prev.y = state.y; prev.z = state.z;
    prev.yaw = state.yaw; prev.pitch = state.pitch; prev.roll = state.roll;
    prev.steerVisual = state.steerVisual; prev.boostVisual = state.boostVisual;
  }

  function reset(autoStart = false) {
    course.reset();
    boat.resetParticles();
    callouts.length = 0;
    runElapsed = 0;
    timeLeft = START_TIME_SECONDS;
    score = 0;
    combo = 0;
    comboTimer = 0;
    airTime = 0;
    hitCooldown = 0;
    shake = 0;
    boostEnergy = 100;
    wasBoosting = false;

    const w0 = sampleWave(-24, 148, simTime, 1);
    Object.assign(state, {
      x: -24, y: w0.y + 0.15, z: 148,
      vx: 0, vy: 0, vz: 0,
      yaw: 0.15, pitch: 0, roll: 0,
      speed: 0, steerVisual: 0, boostVisual: 0,
      inWater: true, boosting: false
    });
    snapshotPrev();
    camPos.set(state.x + 4, state.y + 6.5, state.z + 15);
    camLook.set(state.x, state.y + 1.5, state.z - 8);
    phase = autoStart ? 'playing' : 'title';
    showOverlay();
  }

  function startRun() {
    audio.unlock();
    updateBarLabels();
    if (phase === 'title') {
      phase = 'playing';
      pushCallout('THREAD GATE 1!', '#6ce8ff');
      showOverlay();
    }
  }

  // Wire UI buttons
  btnLaunch.addEventListener('click', () => startRun());
  btnSky.addEventListener('click', () => { audio.unlock(); applyLighting((presetIdx + 1) % 3); });
  btnCam.addEventListener('click', () => { audio.unlock(); camMode = (camMode + 1) % 3; updateBarLabels(); });
  btnSound.addEventListener('click', () => { audio.toggleMute(); updateBarLabels(); });
  btnPause.addEventListener('click', () => { audio.unlock(); onTogglePause?.(); });
  btnPrimaryAction.addEventListener('click', () => {
    audio.unlock();
    if (phase === 'playing') onResume?.();
    else onRestart?.();
  });
  btnSecondaryAction.addEventListener('click', () => { audio.unlock(); onRestart?.(); });

  // Touch/mouse Boost button
  const setBoostBtn = active => {
    stick.boost = active;
    btnBoost.classList.toggle('active', active);
  };
  btnBoost.addEventListener('pointerdown', e => { e.stopPropagation(); audio.unlock(); setBoostBtn(true); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) {
    btnBoost.addEventListener(ev, () => setBoostBtn(false));
  }

  function press(code) {
    if (code === 'KeyT') applyLighting((presetIdx + 1) % 3);
    if (code === 'KeyC') { camMode = (camMode + 1) % 3; updateBarLabels(); }
    if (code === 'KeyM') { audio.toggleMute(); updateBarLabels(); }
    if (phase === 'title' && ['Space', 'Enter', 'KeyW', 'ArrowUp'].includes(code)) startRun();
    if ((phase === 'victory' || phase === 'timeout') && (code === 'Space' || code === 'Enter')) onRestart?.();
  }

  applyLighting(Math.max(0, PRESETS.indexOf(query?.get('preset'))));
  reset(false);

  function step(dt) {
    snapshotPrev();
    simTime += dt;

    // Fade callouts
    for (let i = callouts.length - 1; i >= 0; i--) {
      callouts[i].life -= dt;
      if (callouts[i].life <= 0) callouts.splice(i, 1);
    }
    if (shake > 0) shake = Math.max(0, shake - dt * 3.2);
    if (hitCooldown > 0) hitCooldown = Math.max(0, hitCooldown - dt);
    if (comboTimer > 0) {
      comboTimer -= dt;
      if (comboTimer <= 0) combo = 0;
    }

    const wave = sampleWave(state.x, state.z, simTime, 1.0);

    // Gentle buoyant idle bobbing during title / finished states
    if (phase !== 'playing') {
      const targetY = wave.y + 0.14;
      state.vy += ((targetY - state.y) * 18 - state.vy * 4.5) * dt;
      state.y += state.vy * dt;
      state.speed *= Math.max(0, 1 - 1.8 * dt);
      state.vx *= Math.max(0, 1 - 1.8 * dt);
      state.vz *= Math.max(0, 1 - 1.8 * dt);
      state.x += state.vx * dt;
      state.z += state.vz * dt;
      const fx = -Math.sin(state.yaw), fz = -Math.cos(state.yaw);
      const rx = Math.cos(state.yaw), rz = -Math.sin(state.yaw);
      const wavePitch = Math.atan(wave.slopeX * fx + wave.slopeZ * fz);
      const waveRoll = -Math.atan(wave.slopeX * rx + wave.slopeZ * rz);
      state.pitch += (wavePitch * 0.85 - state.pitch) * Math.min(1, dt * 6);
      state.roll += (waveRoll * 0.85 - state.roll) * Math.min(1, dt * 6);
      state.boostVisual += (0 - state.boostVisual) * Math.min(1, dt * 8);
      state.boosting = false;
      boat.stepParticles(dt, state);
      course.update(simTime, dt);
      return;
    }

    // Active racing simulation
    runElapsed += dt;
    timeLeft = Math.max(0, timeLeft - dt);
    if (timeLeft <= 0) {
      phase = 'timeout';
      if (score > records.bestScore) {
        records.bestScore = Math.round(score);
        saveRecords(records);
      }
      showOverlay();
      return;
    }

    const throttleInput = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0)
      - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0)
      + (-stick.z);
    const steerInput = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0)
      - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0)
      + (-stick.x);

    const throttle = T.MathUtils.clamp(throttleInput, -1, 1);
    const steer = T.MathUtils.clamp(steerInput, -1, 1);
    const wantBoost = keys.has('Space') || keys.has('ShiftLeft') || keys.has('ShiftRight') || stick.boost;
    const canBoost = wantBoost && boostEnergy > (wasBoosting ? 1 : 12) && throttle >= -0.1;

    if (canBoost) {
      if (!wasBoosting) audio.playBoostIgnite();
      boostEnergy = Math.max(0, boostEnergy - 32 * dt);
      state.boosting = true;
    } else {
      boostEnergy = Math.min(100, boostEnergy + 11 * dt);
      state.boosting = false;
    }
    wasBoosting = state.boosting;
    state.boostVisual += ((state.boosting ? 1 : 0) - state.boostVisual) * Math.min(1, dt * 10);

    // Steering response: nimble at cruise, deep high-speed carving
    const steerFactor = 0.45 + 0.55 * Math.min(1, Math.abs(state.speed) / 14);
    const turnRate = 1.92 * steerFactor * (state.boosting ? 0.88 : 1.0);
    const reverseSign = state.speed < -1.5 ? -1 : 1;
    state.yaw += steer * turnRate * reverseSign * dt;
    state.steerVisual += (steer - state.steerVisual) * Math.min(1, dt * 11);

    // Forward/Right unit vectors (-Z is bow forward)
    const fx = -Math.sin(state.yaw), fz = -Math.cos(state.yaw);
    const rx = Math.cos(state.yaw), rz = -Math.sin(state.yaw);

    // Propulsion & Hydrofoil lift
    const thrust = state.boosting
      ? 48.0
      : (throttle >= 0 ? throttle * 27.5 : throttle * 16.0);
    const maxSpeed = state.boosting ? 45.0 : 30.5;

    // Shallow sand drag near beach
    const shallowDrag = wave.distance < 8 ? T.MathUtils.smoothstep(8, 0, wave.distance) * 3.2 : 0;

    if (state.inWater) {
      state.vx += fx * thrust * dt;
      state.vz += fz * thrust * dt;
    } else {
      // Slight air control
      state.vx += fx * thrust * 0.14 * dt;
      state.vz += fz * thrust * 0.14 * dt;
    }

    // Decompose into forward & lateral velocity for crisp carving drift
    let vFwd = state.vx * fx + state.vz * fz;
    let vLat = state.vx * rx + state.vz * rz;

    const fwdDrag = (state.inWater ? 0.72 + shallowDrag : 0.12) + Math.max(0, Math.abs(vFwd) - maxSpeed) * 0.16;
    const latGrip = state.inWater ? (state.boosting ? 3.4 : 4.2) : 0.35;
    vFwd *= Math.max(0, 1 - fwdDrag * dt);
    vLat *= Math.max(0, 1 - latGrip * dt);

    state.vx = fx * vFwd + rx * vLat;
    state.vz = fz * vFwd + rz * vLat;
    state.speed = vFwd;

    state.x += state.vx * dt;
    state.z += state.vz * dt;

    // Keep within outer ocean arena softly
    if (state.x < BOUNDS[0] + 24) { state.x = BOUNDS[0] + 24; state.vx = Math.max(0, state.vx); }
    if (state.z < BOUNDS[1] + 26) { state.z = BOUNDS[1] + 26; state.vz = Math.max(0, state.vz); }
    if (state.z > BOUNDS[3] - 20) { state.z = BOUNDS[3] - 20; state.vz = Math.min(0, state.vz); }

    // Coastline & Sea Stack collision via exact shared SDF!
    const coastAfter = coastline(state.x, state.z);
    const minClearance = 3.2;
    if (coastAfter.distance < minClearance) {
      const n = coastNormal(state.x, state.z);
      const push = minClearance - coastAfter.distance;
      state.x += n.x * push;
      state.z += n.z * push;
      const vn = state.vx * n.x + state.vz * n.z;
      if (vn < 0) {
        const bounce = coastAfter.rock > 0.35 ? 1.45 : 1.15;
        state.vx -= n.x * vn * bounce;
        state.vz -= n.z * vn * bounce;
        state.vx *= 0.78;
        state.vz *= 0.78;
        if (-vn > 5.5 && hitCooldown <= 0) {
          hitCooldown = 0.65;
          shake = Math.min(1, -vn / 18);
          combo = 0;
          audio.playSplash(true);
          boat.emitSprayBurst(state.x, state.y, state.z, 26, 9, 0xfff5e4);
          if (coastAfter.rock > 0.35) pushCallout('ROCK IMPACT!', '#ff9166');
        }
      }
    }

    // Vertical buoyancy + Wave-Crest Launch physics
    const wNow = sampleWave(state.x, state.z, simTime, 1.0);
    const foilLift = state.inWater ? Math.min(0.42, Math.max(0, state.speed - 14) * 0.016 + state.boostVisual * 0.25) : 0;
    const targetWaterY = wNow.y + 0.14 + foilLift;
    const depthBelow = targetWaterY - state.y;

    const wasInWater = state.inWater;
    state.inWater = depthBelow > -0.42;

    if (state.inWater) {
      // Spring-damper buoyancy + upward launch when cresting steep swells at high speed
      const waveSlopeAlong = wNow.slopeX * fx + wNow.slopeZ * fz;
      const rampKick = Math.max(0, waveSlopeAlong) * Math.max(0, state.speed) * 0.55;
      state.vy += (depthBelow * 34 - state.vy * 5.8 + rampKick * 4.5) * dt;
      if (!wasInWater && airTime > 0.45) {
        const airPts = Math.round(airTime * 220);
        score += airPts;
        boostEnergy = Math.min(100, boostEnergy + 16);
        audio.playSplash(false);
        boat.emitSprayBurst(state.x, wNow.y, state.z, 22, 8.5, 0xcff8ff);
        pushCallout(`WAVE AIR +${airPts}`, '#6ce8ff');
      }
      airTime = 0;
    } else {
      state.vy -= 13.8 * dt;
      airTime += dt;
    }
    state.y += state.vy * dt;
    if (state.y < wNow.y - 0.55) {
      state.y = wNow.y - 0.55;
      state.vy = Math.max(0, state.vy);
    }

    // Hull Pitch & Banking Roll
    const wavePitch = Math.atan(wNow.slopeX * fx + wNow.slopeZ * fz);
    const waveRoll = -Math.atan(wNow.slopeX * rx + wNow.slopeZ * rz);
    const speedTrim = Math.min(0.16, Math.max(0, state.speed) * 0.0045) + state.boostVisual * 0.11;
    const targetPitch = state.inWater
      ? T.MathUtils.clamp(wavePitch * 0.85 + speedTrim, -0.35, 0.42)
      : T.MathUtils.clamp(state.vy * 0.045, -0.32, 0.42);
    const carveBank = steer * Math.min(1, Math.abs(state.speed) / 22) * 0.34;
    const targetRoll = T.MathUtils.clamp(waveRoll * 0.72 + carveBank, -0.52, 0.52);

    state.pitch += (targetPitch - state.pitch) * Math.min(1, dt * 8.5);
    state.roll += (targetRoll - state.roll) * Math.min(1, dt * 9.5);

    // Check Sea Gate progression
    const gateHit = course.checkGate(state.x, state.z);
    if (gateHit) {
      combo = Math.min(5, combo + 1);
      comboTimer = 9.0;
      const pts = 500 * combo;
      score += pts;
      boostEnergy = Math.min(100, boostEnergy + 38);
      boat.emitSprayBurst(state.x, state.y + 0.5, state.z, 20, 10, 0xffe494);
      if (gateHit.isFinal) {
        score += Math.round(timeLeft * 65);
        phase = 'victory';
        if (!records.bestTime || runElapsed < records.bestTime) records.bestTime = +runElapsed.toFixed(2);
        if (score > records.bestScore) records.bestScore = Math.round(score);
        saveRecords(records);
        course.triggerVictoryFlares(state.x, state.z);
        audio.playVictory();
        pushCallout('COURSE COMPLETE!', '#ffe48a');
        showOverlay();
      } else {
        timeLeft = Math.min(60, timeLeft + GATE_TIME_BONUS);
        audio.playGateChime(combo);
        pushCallout(
          combo > 1 ? `GATE ${gateHit.clearedCount}/${gateHit.total} · x${combo} (+${GATE_TIME_BONUS}s)` : `GATE ${gateHit.clearedCount}/${gateHit.total} (+${GATE_TIME_BONUS}s)`,
          '#ffe48a'
        );
      }
    }

    // Check Bonus Solar Drift Buoys
    const bonusHit = course.checkBonuses(state.x, state.z);
    if (bonusHit) {
      score += 250;
      timeLeft = Math.min(60, timeLeft + BUOY_TIME_BONUS);
      boostEnergy = Math.min(100, boostEnergy + 24);
      audio.playBonusPickup();
      boat.emitSprayBurst(bonusHit.x, state.y + 1.2, bonusHit.z, 16, 7.5, 0x7ef6ff);
      pushCallout(`SOLAR BUOY +250 (+${BUOY_TIME_BONUS}s)`, '#7ef6ff');
    }

    boat.stepParticles(dt, state);
    course.update(simTime, dt);
  }

  function sync(alpha, time, paused) {
    const x = T.MathUtils.lerp(prev.x, state.x, alpha);
    const y = T.MathUtils.lerp(prev.y, state.y, alpha);
    const z = T.MathUtils.lerp(prev.z, state.z, alpha);
    const yaw = T.MathUtils.lerp(prev.yaw, state.yaw, alpha);
    const pitch = T.MathUtils.lerp(prev.pitch, state.pitch, alpha);
    const roll = T.MathUtils.lerp(prev.roll, state.roll, alpha);
    const steerV = T.MathUtils.lerp(prev.steerVisual, state.steerVisual, alpha);
    const boostV = T.MathUtils.lerp(prev.boostVisual, state.boostVisual, alpha);

    const nextGate = course.getNextGate();
    boat.updateVisuals(x, y, z, yaw, pitch, roll, steerV, boostV, time, phase === 'playing' ? nextGate : null);
    sea.update(time);
    world.updateWorld(time, presetIdx);

    // Keep shadow frustum anchored around the hero boat
    const sunDir = sea.uniforms.uSunDir.value;
    sunTarget.position.set(x, y, z);
    sunlight.position.set(
      x + sunDir.x * 55,
      Math.max(12, y + Math.max(0.14, sunDir.y) * 55),
      z + sunDir.z * 55
    );

    // Camera choreography
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);

    if (phase === 'title') {
      const orbit = time * 0.22;
      camPos.set(x + Math.sin(orbit) * 14.5 + 3, y + 5.2 + Math.sin(time * 0.5) * 0.4, z + Math.cos(orbit) * 14.5 + 4);
      camLook.set(x - 6, y + 1.8, z - 16);
      camera.fov = 52;
    } else if (phase === 'victory') {
      const orbit = time * 0.45;
      tmpTargetPos.set(x + Math.sin(orbit) * 18, y + 7.2, z + Math.cos(orbit) * 18);
      tmpTargetLook.set(x, y + 2.2, z);
      camPos.lerp(tmpTargetPos, 0.06);
      camLook.lerp(tmpTargetLook, 0.08);
      camera.fov += (54 - camera.fov) * 0.06;
    } else {
      const cfg = [
        { back: 12.6, up: 4.9, lead: 14, fov: 56 }, // Chase
        { back: 8.6,  up: 2.6, lead: 16, fov: 62 }, // Hydro-Skim
        { back: 20.5, up: 12.2, lead: 22, fov: 52 } // Bay View
      ][camMode];
      const speedExtra = Math.max(0, state.speed) * 0.065 + boostV * 2.2;
      const sideOffset = -steerV * 1.9;
      tmpTargetPos.set(
        x - fx * (cfg.back + speedExtra) + rx * sideOffset,
        y + cfg.up + boostV * 0.4,
        z - fz * (cfg.back + speedExtra) + rz * sideOffset
      );
      // Keep camera safely above the wave surface
      const camWave = sampleWave(tmpTargetPos.x, tmpTargetPos.z, time, 1.0).y;
      tmpTargetPos.y = Math.max(tmpTargetPos.y, camWave + 1.55);

      tmpTargetLook.set(
        x + fx * cfg.lead + rx * steerV * 2.4,
        y + 1.65,
        z + fz * cfg.lead + rz * steerV * 2.4
      );
      const followRate = paused ? 0 : 0.14;
      camPos.lerp(tmpTargetPos, followRate);
      camLook.lerp(tmpTargetLook, followRate * 1.15);

      const targetFov = cfg.fov + Math.max(0, state.speed - 14) * 0.26 + boostV * 8.5 + Math.max(0, 1 - camera.aspect) * 16;
      camera.fov += (targetFov - camera.fov) * 0.12;
    }

    camera.position.copy(camPos);
    if (shake > 0 && !paused) {
      camera.position.x += (Math.random() - 0.5) * shake * 0.9;
      camera.position.y += (Math.random() - 0.5) * shake * 0.65;
    }
    camera.lookAt(camLook);
    camera.updateProjectionMatrix();

    // Feed speed into WebGPU edge-blur optics
    optics.speed = phase === 'playing' ? Math.max(0, state.speed - 20) * 0.9 + boostV * 22 : 0;

    // Update audio engine
    const shoreDist = coastline(x, z).distance;
    audio.update(shoreDist, state.speed, boostV, state.inWater, paused, phase === 'playing');
  }

  function resize() {
    camera.fov = 56 + Math.max(0, 1 - camera.aspect) * 16;
    camera.updateProjectionMatrix();
    updateBarLabels();
  }

  function drawPill(g, x, y, w, h, radius, fill, stroke) {
    g.beginPath();
    g.roundRect(x, y, w, h, radius);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.2; g.stroke(); }
  }

  function draw(g, w, h, paused) {
    if (phase !== 'playing' || paused) return;

    const pad = Math.max(12, Math.min(w, h) * 0.026);
    const compact = w < 640;

    // Top-left: Gates & Score card
    const leftW = compact ? 154 : 190;
    const topH = compact ? 62 : 74;
    drawPill(g, pad, pad, leftW, topH, 14, 'rgba(9, 24, 38, 0.72)', 'rgba(255, 206, 126, 0.34)');
    g.textAlign = 'left';
    g.fillStyle = '#6ce8ff';
    g.font = `800 ${compact ? 10 : 11}px Inter, system-ui, sans-serif`;
    g.fillText('SEA GATES', pad + 13, pad + 20);
    g.fillStyle = '#fff7e6';
    g.font = `900 ${compact ? 21 : 26}px Inter, system-ui, sans-serif`;
    g.fillText(`${course.clearedCount} / ${course.totalGates}`, pad + 13, pad + (compact ? 46 : 51));
    g.fillStyle = '#ffd57a';
    g.font = `700 ${compact ? 11 : 12}px Inter, system-ui, sans-serif`;
    g.textAlign = 'right';
    g.fillText(`${Math.round(score).toLocaleString()} PTS`, pad + leftW - 12, pad + (compact ? 46 : 51));

    if (combo > 1) {
      const comboY = pad + topH + 8;
      drawPill(g, pad, comboY, 96, 24, 99, 'rgba(255, 192, 64, 0.24)', 'rgba(255, 214, 112, 0.7)');
      g.textAlign = 'center';
      g.fillStyle = '#ffe599';
      g.font = '800 11px Inter, system-ui, sans-serif';
      g.fillText(`x${combo} COMBO`, pad + 48, comboY + 16);
    }

    // Top-right: Countdown Timer card
    const rightW = compact ? 124 : 150;
    const urgent = timeLeft < 10;
    const timerBorder = urgent ? 'rgba(255, 108, 78, 0.85)' : 'rgba(255, 206, 126, 0.34)';
    drawPill(g, w - pad - rightW, pad, rightW, topH, 14, 'rgba(9, 24, 38, 0.72)', timerBorder);
    g.textAlign = 'right';
    g.fillStyle = urgent ? '#ff9378' : '#6ce8ff';
    g.font = `800 ${compact ? 10 : 11}px Inter, system-ui, sans-serif`;
    g.fillText('TIME LEFT', w - pad - 13, pad + 20);
    g.fillStyle = urgent ? '#ff7d66' : '#fff7e6';
    g.font = `900 ${compact ? 23 : 28}px Inter, system-ui, sans-serif`;
    g.fillText(timeLeft.toFixed(1) + 's', w - pad - 13, pad + (compact ? 48 : 53));

    // Top-center: Next Gate Bearing Compass + Distance (stacks cleanly below top row on narrow screens)
    const nextGate = course.getNextGate();
    if (nextGate) {
      const dx = nextGate.x - state.x;
      const dz = nextGate.z - state.z;
      const dist = Math.hypot(dx, dz);
      const targetYaw = Math.atan2(-dx, -dz);
      let rel = targetYaw - state.yaw;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;

      const cx = w * 0.5;
      const pillW = compact ? 126 : 142;
      const pillH = compact ? 42 : 60;
      const pillY = compact ? pad + topH + 10 : pad;
      const cy = pillY + pillH * 0.5;
      drawPill(g, cx - pillW * 0.5, pillY, pillW, pillH, 14, 'rgba(9, 24, 38, 0.70)', 'rgba(108, 232, 255, 0.34)');
      g.save();
      g.translate(cx - (compact ? 34 : 36), cy);
      g.rotate(-rel);
      g.fillStyle = '#ffd46b';
      g.beginPath();
      g.moveTo(0, compact ? -9 : -11);
      g.lineTo(compact ? 7 : 8, compact ? 7 : 9);
      g.lineTo(0, compact ? 3 : 4);
      g.lineTo(compact ? -7 : -8, compact ? 7 : 9);
      g.closePath();
      g.fill();
      g.restore();

      g.textAlign = 'left';
      g.fillStyle = '#fff7e6';
      g.font = `800 ${compact ? 14 : 16}px Inter, system-ui, sans-serif`;
      g.fillText(`${Math.round(dist)}m`, cx - (compact ? 14 : 12), cy - (compact ? 1 : 2));
      g.fillStyle = 'rgba(200, 232, 250, 0.82)';
      g.font = `700 ${compact ? 10 : 11}px Inter, system-ui, sans-serif`;
      g.fillText(`GATE ${nextGate.index + 1}`, cx - (compact ? 14 : 12), cy + (compact ? 12 : 13));
    }

    // Bottom-right / above control bar: Speedometer & Hydro-Boost Gauge
    const gaugeW = compact ? 168 : 206;
    const gx = w - pad - gaugeW;
    const gy = h - (compact ? 124 : 90);
    drawPill(g, gx, gy, gaugeW, 54, 12, 'rgba(9, 24, 38, 0.74)', 'rgba(255, 255, 255, 0.18)');
    const knots = Math.max(0, Math.round(state.speed * 1.94));
    const knotsStr = String(knots);
    g.textAlign = 'left';
    g.fillStyle = '#fff7e6';
    g.font = `900 ${compact ? 19 : 22}px Inter, system-ui, sans-serif`;
    g.fillText(knotsStr, gx + 12, gy + 26);
    const numW = g.measureText(knotsStr).width;
    g.fillStyle = '#6ce8ff';
    g.font = '800 10px Inter, system-ui, sans-serif';
    g.fillText('KTS', gx + 16 + numW, gy + 26);

    g.textAlign = 'right';
    g.fillStyle = state.boosting ? '#7ef6ff' : '#ffd57a';
    g.font = '800 10px Inter, system-ui, sans-serif';
    const boostLabel = state.boosting ? 'BOOSTING' : (compact ? 'BOOST' : 'HYDRO-BOOST');
    g.fillText(boostLabel, gx + gaugeW - 12, gy + 25);

    // Boost bar track
    const barX = gx + 12, barY = gy + 36, barW = gaugeW - 24, barH = 8;
    drawPill(g, barX, barY, barW, barH, 4, 'rgba(255, 255, 255, 0.14)', null);
    const fillW = Math.max(4, barW * (boostEnergy / 100));
    const grad = g.createLinearGradient(barX, 0, barX + barW, 0);
    grad.addColorStop(0, '#4be4ff');
    grad.addColorStop(1, '#ffc857');
    drawPill(g, barX, barY, fillW, barH, 4, grad, null);

    // Floating event callouts
    g.textAlign = 'center';
    const calloutBaseY = compact ? h * 0.28 : h * 0.24;
    callouts.forEach((c, idx) => {
      const alpha = Math.min(1, c.life * 2.2) * Math.min(1, (c.maxLife - c.life) * 8 + 0.25);
      const rise = (1 - c.life / c.maxLife) * 26;
      g.save();
      g.globalAlpha = alpha;
      g.shadowColor = 'rgba(4, 14, 26, 0.9)';
      g.shadowBlur = 10;
      g.fillStyle = c.color;
      g.font = `900 ${compact ? 16 : 20}px Inter, system-ui, sans-serif`;
      g.fillText(c.text, w * 0.5, calloutBaseY - rise + idx * 26);
      g.restore();
    });

    // Subtle drag joystick indicator when dragging
    if (stick.id !== null) {
      g.save();
      g.strokeStyle = 'rgba(255, 255, 255, 0.34)';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(stick.ox, stick.oy, 44, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = 'rgba(255, 212, 112, 0.78)';
      g.beginPath();
      g.arc(stick.ox + stick.x * 36, stick.oy + stick.z * 36, 15, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  }

  return {
    reset,
    startRun,
    step,
    sync,
    resize,
    draw,
    press,
    unlock: () => { audio.unlock(); updateBarLabels(); },
    onPauseChange,
    optics,
    get phase() { return phase; },
    get finished() { return phase === 'victory' || phase === 'timeout'; },
    snapshot: () => ({
      phase,
      x: +state.x.toFixed(2),
      y: +state.y.toFixed(2),
      z: +state.z.toFixed(2),
      speed: +state.speed.toFixed(2),
      boostEnergy: +boostEnergy.toFixed(1),
      gatesCleared: course.clearedCount,
      totalGates: course.totalGates,
      score: Math.round(score),
      timeLeft: +timeLeft.toFixed(2),
      preset: PRESETS[presetIdx],
      camMode: CAM_NAMES[camMode]
    })
  };
}

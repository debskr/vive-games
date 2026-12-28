import { createSurfSound } from './pacific-sound.js';

// Combines Web3D's procedural Pacific surf sound with marine hydro-jet synth & game cues.
export function createAudio() {
  const surf = createSurfSound();
  let ctx, master, engOsc1, engOsc2, engFilter, engGain, jetNoise, jetFilter, jetGain;
  let muted = false;
  let initialized = false;

  function ensureContext() {
    if (initialized) {
      if (ctx && ctx.state === 'suspended' && !muted) ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return;
    initialized = true;
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.72;
    master.connect(ctx.destination);

    // Dual-oscillator marine turbine / V-hull hum
    engOsc1 = ctx.createOscillator();
    engOsc2 = ctx.createOscillator();
    engOsc1.type = 'sawtooth';
    engOsc2.type = 'triangle';
    engOsc1.frequency.value = 62;
    engOsc2.frequency.value = 93;

    engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 220;
    engFilter.Q.value = 1.6;

    engGain = ctx.createGain();
    engGain.gain.value = 0;

    engOsc1.connect(engFilter);
    engOsc2.connect(engFilter);
    engFilter.connect(engGain).connect(master);
    engOsc1.start();
    engOsc2.start();

    // Hydro-jet spray / water rush noise layer
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    jetNoise = ctx.createBufferSource();
    jetNoise.buffer = buf;
    jetNoise.loop = true;

    jetFilter = ctx.createBiquadFilter();
    jetFilter.type = 'bandpass';
    jetFilter.frequency.value = 900;
    jetFilter.Q.value = 0.8;

    jetGain = ctx.createGain();
    jetGain.gain.value = 0;

    jetNoise.connect(jetFilter).connect(jetGain).connect(master);
    jetNoise.start();

    if (!surf.enabled && !muted) surf.toggle();
  }

  function unlock() {
    ensureContext();
  }

  function toggleMute() {
    ensureContext();
    muted = !muted;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.72, ctx.currentTime, 0.04);
    }
    if (surf.enabled === muted) surf.toggle();
    return !muted;
  }

  function update(shoreDistance, speedMps, boostAmt, inWater, paused, active) {
    surf.update(shoreDistance, speedMps, paused || muted);
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const silent = paused || muted || document.hidden || !active;
    const sp = Math.abs(speedMps);
    const norm = Math.min(1.4, sp / 34);
    const baseFreq = 54 + norm * 112 + boostAmt * 48;
    engOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
    engOsc2.frequency.setTargetAtTime(baseFreq * 1.505, now, 0.06);
    engFilter.frequency.setTargetAtTime(190 + norm * 620 + boostAmt * 740, now, 0.06);
    engGain.gain.setTargetAtTime(silent ? 0 : 0.032 + norm * 0.045 + boostAmt * 0.025, now, 0.08);

    const waterFactor = inWater ? 1 : 0.2;
    jetFilter.frequency.setTargetAtTime(700 + norm * 1100 + boostAmt * 1400, now, 0.06);
    jetGain.gain.setTargetAtTime(
      silent ? 0 : Math.min(0.11, sp * 0.0022 * waterFactor + boostAmt * 0.048),
      now,
      0.06
    );
  }

  function playTone(freq, duration, type = 'triangle', vol = 0.12, delay = 0) {
    if (!ctx || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playGateChime(combo) {
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    const idx = Math.min(scale.length - 1, Math.max(0, combo - 1));
    const root = 523.25 * Math.pow(2, scale[idx] / 12);
    playTone(root, 0.45, 'triangle', 0.14, 0);
    playTone(root * 1.25, 0.52, 'sine', 0.11, 0.055);
    playTone(root * 1.5, 0.62, 'sine', 0.09, 0.11);
  }

  function playBonusPickup() {
    playTone(784, 0.25, 'sine', 0.11, 0);
    playTone(1174.66, 0.36, 'triangle', 0.11, 0.06);
  }

  function playBoostIgnite() {
    if (!ctx || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.22);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.10, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  function playSplash(heavy = false) {
    if (!ctx || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const dur = heavy ? 0.36 : 0.22;
    const len = Math.round(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(heavy ? 640 : 1200, now);
    filt.frequency.exponentialRampToValueAtTime(180, now + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.22 : 0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filt).connect(g).connect(master);
    src.start(now);
    if (heavy) playTone(92, 0.24, 'sine', 0.18, 0);
  }

  function playVictory() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, i) => playTone(f, 0.72, 'triangle', 0.13, i * 0.095));
  }

  return {
    unlock,
    toggleMute,
    update,
    playGateChime,
    playBonusPickup,
    playBoostIgnite,
    playSplash,
    playVictory,
    get enabled() { return !muted && initialized; }
  };
}

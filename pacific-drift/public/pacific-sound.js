// Call toggle() from a button or key event. Pass signed shore distance and speed to update().
export function createSurfSound() {
  let context, gate, mix, deep, foam;
  let enabled = false, paused = false, disposed = false;
  let distance = 0, speed = 0;

  function layer(seconds, wash) {
    const buffer = context.createBuffer(1, Math.round(seconds * context.sampleRate), context.sampleRate);
    const data = buffer.getChannelData(0);
    const overlap = Math.round(.045 * context.sampleRate);
    const rows = new Float32Array(11);
    let brown = 0, pink = 0;
    const random = () => Math.random() * 2 - 1;
    // Integrated noise for the undertow. Staggered octave updates for pink surf noise.
    for (let i = 0; i < data.length + overlap; i++) {
      if (wash) {
        const n = i + 1;
        const row = Math.min(rows.length - 1, 31 - Math.clz32(n & -n));
        pink -= rows[row];
        pink += (rows[row] = random());
      } else {
        brown = (brown + .025 * random()) / 1.025;
      }
      const sample = wash ? .1 * (pink + random()) : 3.4 * brown;
      if (i < data.length) data[i] = sample;
      else {
        // Continue beyond the loop point and blend this extra tail into the head.
        const j = i - data.length;
        const angle = j / overlap * Math.PI / 2;
        data[j] = data[j] * Math.sin(angle) + sample * Math.cos(angle);
      }
    }
    const noise = context.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const filter = context.createBiquadFilter(), level = context.createGain();
    filter.type = wash ? 'bandpass' : 'lowpass';
    filter.frequency.value = wash ? 540 : 190;
    filter.Q.value = wash ? .65 : .9;
    level.gain.value = wash ? .26 : .72;
    noise.connect(filter).connect(level).connect(mix);
    noise.start();
    return {frequency:filter.frequency, gain:level.gain};
  }

  function fade() {
    if (!gate) return;
    const now = context.currentTime;
    const audible = enabled && !paused && !document.hidden;
    const gain = gate.gain;
    const current = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
    gain.linearRampToValueAtTime(audible ? 1 : 0, now + (audible ? .18 : .05));
  }

  function update(shoreDistanceMetres = 0, speedMps = 0, isPaused = false) {
    if (disposed) return;
    distance = Math.abs(shoreDistanceMetres);
    speed = Math.abs(speedMps);
    if (paused !== isPaused) { paused = isPaused; fade(); }
    if (!enabled || paused || document.hidden) return;
    const t = context.currentTime;
    const swell = .5 + .5 * Math.sin(.4 + .68 * t);
    const phase = 2.1 + .85 * t;
    const wash = .5 + .34 * Math.sin(phase) + .16 * Math.sin(.53 * phase + 1.1);
    const proximity = Math.max(.28, Math.min(1, 1.15 - distance / 220));
    const level = .22 * proximity * (1 - .28 * Math.min(1, speed / 51.4));
    mix.gain.setTargetAtTime(level, t, .18);
    deep.frequency.setTargetAtTime(120 + 190 * swell, t, .15);
    foam.frequency.setTargetAtTime(360 + 520 * wash, t, .12);
    foam.gain.setTargetAtTime(.14 + .32 * wash ** 1.6, t, .12);
  }

  function toggle() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (disposed || !Audio) return false;
    if (!context) {
      context = new Audio();
      gate = context.createGain();
      mix = context.createGain();
      gate.gain.value = mix.gain.value = 0;
      mix.connect(gate).connect(context.destination);
      deep = layer(7, false);
      foam = layer(6, true);
      document.addEventListener('visibilitychange', fade);
    }
    enabled = !enabled;
    if (enabled && context.state !== 'running') {
      context.resume().catch(() => { enabled = false; fade(); });
    }
    update(distance, speed, paused);
    fade();
    return enabled;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    enabled = false;
    if (!context) return;
    document.removeEventListener('visibilitychange', fade);
    gate.disconnect();
    context.close().catch(() => {});
    gate = mix = deep = foam = context = null;
  }

  return {toggle, update, dispose, get enabled() { return enabled; }};
}

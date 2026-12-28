export class AudioSystem {
  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambientGain: GainNode | null = null;
  private ambientStarted = false;
  private muted = false;
  private duck = 1;

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.syncGain();
    return this.muted;
  }

  setDuck(value: number): void {
    this.duck = Math.max(0.25, Math.min(1, value));
    this.syncGain();
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    this.startAmbientPad(ctx);
  }

  setAmbientIntensity(active: boolean): void {
    if (!this.ambientGain || !this.context) return;
    const now = this.context.currentTime;
    const target = active && !this.muted ? 0.055 : 0.018;
    this.ambientGain.gain.cancelScheduledValues(now);
    this.ambientGain.gain.setTargetAtTime(target, now, 0.25);
  }

  playPlasmaShot(rng: () => number): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const pitchJitter = 1 + (rng() - 0.5) * 0.14;

    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(760 * pitchJitter, now);
    osc.frequency.exponentialRampToValueAtTime(190 * pitchJitter, now + 0.095);

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(1180 * pitchJitter, now);
    osc2.frequency.exponentialRampToValueAtTime(340 * pitchJitter, now + 0.07);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, now);
    filter.frequency.exponentialRampToValueAtTime(650, now + 0.095);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.007);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.11);
    osc2.stop(now + 0.11);
  }

  playDash(rng: () => number): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const jitter = 1 + (rng() - 0.5) * 0.1;

    // Filtered noise whoosh
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.6;
      filter.frequency.setValueAtTime(420 * jitter, now);
      filter.frequency.exponentialRampToValueAtTime(2200 * jitter, now + 0.09);
      filter.frequency.exponentialRampToValueAtTime(360, now + 0.24);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.26);
    }

    // Sub punch
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160 * jitter, now);
    sub.frequency.exponentialRampToValueAtTime(48, now + 0.16);
    subGain.gain.setValueAtTime(0.14, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.18);
  }

  playHit(rng: () => number, heavy = false): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const jitter = 1 + (rng() - 0.5) * 0.16;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = heavy ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime((heavy ? 320 : 540) * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(110 * jitter, now + 0.065);

    gain.gain.setValueAtTime(heavy ? 0.12 : 0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  playEnemyKill(rng: () => number, isBoss = false): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const jitter = 1 + (rng() - 0.5) * 0.14;
    const dur = isBoss ? 0.72 : 0.32;

    // Low boom
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime((isBoss ? 140 : 185) * jitter, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + dur);
    subGain.gain.setValueAtTime(isBoss ? 0.34 : 0.22, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + dur + 0.02);

    // Crackle burst
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(isBoss ? 1800 : 2400, now);
      filter.frequency.exponentialRampToValueAtTime(220, now + dur);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(isBoss ? 0.26 : 0.16, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + dur + 0.02);
    }
  }

  playPlayerHit(rng: () => number, shieldAbsorbed: boolean): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const jitter = 1 + (rng() - 0.5) * 0.08;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = shieldAbsorbed ? 'triangle' : 'sawtooth';
    osc.frequency.setValueAtTime((shieldAbsorbed ? 460 : 220) * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(shieldAbsorbed ? 140 : 62, now + 0.22);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  playPickup(rng: () => number, combo: number): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19];
    const semitone = scale[Math.min(Math.max(0, combo - 1), scale.length - 1)];
    const baseFreq = 523.25 * Math.pow(2, semitone / 12) * (1 + (rng() - 0.5) * 0.03);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.5, now + 0.14);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  playNovaStart(): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.22);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.18);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  playNovaDetonate(): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;

    // Massive sub drop
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(210, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.58);
    subGain.gain.setValueAtTime(0.36, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.64);

    // Radiant chord shimmer
    for (const freq of [440, 659.25, 880, 1318.5]) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.96, now + 0.5);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.54);
    }
  }

  playWaveStart(isBoss: boolean): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const notes = isBoss ? [146.83, 220, 293.66] : [293.66, 440, 587.33];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = isBoss ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.06);
      filter.type = 'lowpass';
      filter.frequency.value = isBoss ? 900 : 1800;
      g.gain.setValueAtTime(0.0001, now + i * 0.06);
      g.gain.linearRampToValueAtTime(isBoss ? 0.11 : 0.08, now + i * 0.06 + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.06 + 0.45);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.48);
    });
  }

  playVictory(): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const chord = [392.0, 493.88, 587.33, 783.99];
    chord.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      g.gain.setValueAtTime(0.0001, now + idx * 0.08);
      g.gain.linearRampToValueAtTime(0.1, now + idx * 0.08 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.65);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.68);
    });
  }

  playGameOver(): void {
    const ctx = this.readyContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const notes = [293.66, 261.63, 220.0, 146.83];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 720;
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      g.gain.setValueAtTime(0.09, now + idx * 0.11);
      g.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.34);
      osc.connect(filter);
      filter.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.36);
    });
  }

  dispose(): void {
    if (!this.context) return;
    void this.context.close();
    this.context = null;
    this.masterGain = null;
    this.ambientGain = null;
    this.noiseBuffer = null;
    this.ambientStarted = false;
  }

  private ensureContext(): AudioContext | null {
    if (this.context) return this.context;
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.85;
      master.connect(ctx.destination);
      this.context = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private readyContext(): AudioContext | null {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }

  private syncGain(): void {
    if (!this.masterGain || !this.context) return;
    const now = this.context.currentTime;
    const target = this.muted ? 0 : 0.85 * this.duck;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.025);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic LCG noise so even audio buffers avoid Math.random
    let state = 1337;
    for (let i = 0; i < length; i += 1) {
      state = (state * 1664525 + 1013904223) >>> 0;
      data[i] = (state / 0xffffffff) * 2 - 1;
    }
    return buffer;
  }

  private startAmbientPad(ctx: AudioContext): void {
    if (this.ambientStarted || !this.masterGain) return;
    this.ambientStarted = true;
    const gain = ctx.createGain();
    gain.gain.value = 0.022;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 260;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 73.42; // D2

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 110.0; // A2

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc1.start();
    osc2.start();
    this.ambientGain = gain;
  }
}

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private initialized = false;
  private lastCollisionTime = 0;

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Generate reusable 2-second white noise buffer
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = noiseBuf;

      // Continuous convoy V8 rumble layer
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 240;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 54;
      osc1.connect(engineFilter);
      osc1.start();

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 81;
      osc2.connect(engineFilter);
      osc2.start();

      this.engineOsc = osc1;
      this.engineSubOsc = osc2;
      this.engineGain = engineGain;

      // Continuous canyon wind & tire screech layers from looping noise
      const windSource = ctx.createBufferSource();
      windSource.buffer = noiseBuf;
      windSource.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 460;
      windFilter.Q.value = 0.9;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSource.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSource.start();
      this.windGain = windGain;

      const screechSource = ctx.createBufferSource();
      screechSource.buffer = noiseBuf;
      screechSource.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1850;
      screechFilter.Q.value = 6.5;
      const screechGain = ctx.createGain();
      screechGain.gain.value = 0;
      screechSource.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSource.start();
      this.screechFilter = screechFilter;
      this.screechGain = screechGain;

      this.initialized = true;
    } catch {
      // Headless or blocked audio context — stay safely silent
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  updateContinuous(isPlaying: boolean, roadSpeed: number, whipEnergy: number, driftIntensity: number): void {
    if (!this.initialized || !this.ctx || !this.engineGain || !this.windGain || !this.screechGain) return;
    const now = this.ctx.currentTime;

    if (!isPlaying) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.12);
      this.windGain.gain.setTargetAtTime(0, now, 0.12);
      this.screechGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const speedNorm = Math.max(0.5, Math.min(1.6, roadSpeed / 54));
    this.engineOsc?.frequency.setTargetAtTime(48 * speedNorm + whipEnergy * 16, now, 0.08);
    this.engineSubOsc?.frequency.setTargetAtTime(72 * speedNorm + whipEnergy * 24, now, 0.08);
    this.engineGain.gain.setTargetAtTime(0.14 + whipEnergy * 0.05, now, 0.08);

    this.windGain.gain.setTargetAtTime(0.06 + whipEnergy * 0.11, now, 0.08);

    const screechVol = driftIntensity > 0.25 ? Math.min(0.16, (driftIntensity - 0.25) * 0.22) : 0;
    this.screechGain.gain.setTargetAtTime(screechVol, now, 0.05);
    this.screechFilter?.frequency.setTargetAtTime(1650 + driftIntensity * 680, now, 0.06);
  }

  playWhipSnap(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Deep cinematic sub-bass drop + metallic crack
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.34);

    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(920, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + 0.34);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.4);

    // High-energy whoosh burst
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1400, now);
      bp.frequency.exponentialRampToValueAtTime(280, now + 0.28);
      bp.Q.value = 1.4;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.28, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.32);
    }
  }

  playCollision(intensity: number): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastCollisionTime < 0.085) return;
    this.lastCollisionTime = now;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 520 + intensity * 450;
    filter.Q.value = 1.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.min(0.26, 0.09 + intensity * 0.14), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.18);
  }

  playExplosion(combo: number): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Canyon fireball sub boom
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.62);
    subGain.gain.setValueAtTime(0.45, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.7);

    // 2. Fiery roar noise
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1100, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + 0.65);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.38, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
      src.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.74);
    }

    // 3. Ascending combo takedown chime!
    const baseFreq = 440 * Math.pow(1.09, Math.min(8, Math.max(0, combo - 1)));
    const chime = this.ctx.createOscillator();
    const chimeGain = this.ctx.createGain();
    chime.type = 'triangle';
    chime.frequency.setValueAtTime(baseFreq, now + 0.04);
    chime.frequency.exponentialRampToValueAtTime(baseFreq * 1.5, now + 0.14);
    chimeGain.gain.setValueAtTime(0.16, now + 0.04);
    chimeGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    chime.connect(chimeGain);
    chimeGain.connect(this.masterGain);
    chime.start(now + 0.04);
    chime.stop(now + 0.34);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

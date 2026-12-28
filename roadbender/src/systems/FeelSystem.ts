import * as THREE from 'three';

const TRAUMA_DECAY = 1.85;
const MAX_OFFSET = 0.72;
const MAX_ROLL = 0.048;

function pseudoNoise(t: number, seed: number): number {
  const x = Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export class FeelSystem {
  private trauma = 0;
  private time = 0;
  private hitstopRemaining = 0;
  private hitstopScale = 1;
  private fovPunch = 0;
  private reducedMotion = false;

  setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (enabled) {
      this.trauma = 0;
      this.fovPunch = 0;
      this.hitstopRemaining = 0;
      this.hitstopScale = 1;
    }
  }

  reset(): void {
    this.trauma = 0;
    this.fovPunch = 0;
    this.hitstopRemaining = 0;
    this.hitstopScale = 1;
  }

  addTrauma(amount: number): void {
    if (this.reducedMotion) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  hitstop(durationMs: number, scale = 0.14): void {
    if (this.reducedMotion) return;
    this.hitstopRemaining = Math.max(this.hitstopRemaining, durationMs / 1000);
    this.hitstopScale = scale;
  }

  punchFov(degrees: number): void {
    if (this.reducedMotion) return;
    this.fovPunch = Math.min(11, this.fovPunch + degrees);
  }

  stepSimulationDelta(realDelta: number): number {
    if (this.hitstopRemaining > 0) {
      this.hitstopRemaining = Math.max(0, this.hitstopRemaining - realDelta);
      if (this.hitstopRemaining === 0) {
        this.hitstopScale = 1;
      }
      return realDelta * this.hitstopScale;
    }
    return realDelta;
  }

  applyCameraFeel(realDelta: number, camera: THREE.PerspectiveCamera, baseFov: number): void {
    this.time += realDelta;
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * realDelta);

    if (this.trauma > 0.001) {
      const shake = this.trauma * this.trauma;
      const freq = this.time * 36;
      camera.position.x += MAX_OFFSET * shake * pseudoNoise(freq, 1);
      camera.position.y += MAX_OFFSET * 0.7 * shake * pseudoNoise(freq, 2);
      camera.rotation.z += MAX_ROLL * shake * pseudoNoise(freq, 3);
    }

    if (this.fovPunch > 0.005 || Math.abs(camera.fov - baseFov) > 0.02) {
      this.fovPunch *= Math.exp(-realDelta / 0.22);
      if (this.fovPunch < 0.005) this.fovPunch = 0;
      camera.fov = baseFov + this.fovPunch;
      camera.updateProjectionMatrix();
    }
  }
}

import * as THREE from 'three';

export type Easing = (t: number) => number;

export const easeInQuad: Easing = (t) => t * t;
export const easeOutCubic: Easing = (t) => 1 - Math.pow(1 - t, 3);
export const easeOutBack: Easing = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

interface ActiveTween {
  elapsed: number;
  duration: number;
  easing: Easing;
  onUpdate: (value: number) => void;
  onComplete?: () => void;
}

const TRAUMA_MAX = 1;
const TRAUMA_DECAY = 1.65;
const MAX_OFFSET = 0.62;
const MAX_ROLL = 0.065;

function pseudoNoise(t: number, seed: number): number {
  const x = Math.sin(t * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export class FeelSystem {
  private readonly tweens: ActiveTween[] = [];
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
    this.tweens.length = 0;
    this.trauma = 0;
    this.fovPunch = 0;
    this.hitstopRemaining = 0;
    this.hitstopScale = 1;
  }

  tween(
    durationSec: number,
    onUpdate: (value: number) => void,
    easing: Easing = easeOutCubic,
    onComplete?: () => void,
  ): void {
    this.tweens.push({ elapsed: 0, duration: Math.max(0.001, durationSec), easing, onUpdate, onComplete });
  }

  addTrauma(amount: number): void {
    if (this.reducedMotion) return;
    this.trauma = Math.min(TRAUMA_MAX, this.trauma + amount);
  }

  hitstop(durationMs: number, scale = 0.06): void {
    if (this.reducedMotion) return;
    this.hitstopRemaining = Math.max(this.hitstopRemaining, durationMs / 1000);
    this.hitstopScale = scale;
  }

  isHitstopActive(): boolean {
    return this.hitstopRemaining > 0;
  }

  punchFov(degrees: number): void {
    if (this.reducedMotion) return;
    this.fovPunch = Math.min(9.5, this.fovPunch + degrees);
  }

  squash(target: THREE.Object3D, squashY = 0.86, durationSec = 0.18): void {
    if (this.reducedMotion) return;
    const startXZ = 1 / Math.sqrt(Math.max(0.25, squashY));
    this.tween(
      durationSec,
      (t) => {
        const y = squashY + (1 - squashY) * t;
        const xz = startXZ + (1 - startXZ) * t;
        target.scale.set(xz, y, xz);
      },
      easeOutBack,
      () => target.scale.set(1, 1, 1),
    );
  }

  flashMaterial(material: THREE.MeshStandardMaterial, peak = 2.6, durationSec = 0.16): void {
    const base = (material.userData.baseEmissive as number | undefined) ?? material.emissiveIntensity;
    material.userData.baseEmissive = base;
    this.tween(
      durationSec,
      (t) => {
        material.emissiveIntensity = base + (peak - base) * (1 - t);
      },
      easeOutCubic,
      () => {
        material.emissiveIntensity = base;
      },
    );
  }

  rumble(durationMs: number, strong = 0.5, weak = 0.25): void {
    if (this.reducedMotion) return;
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      const actuator = (pad as Gamepad & { vibrationActuator?: { playEffect?: (type: string, params: Record<string, number>) => Promise<unknown> } })?.vibrationActuator;
      if (!actuator?.playEffect) continue;
      void actuator
        .playEffect('dual-rumble', {
          duration: durationMs,
          strongMagnitude: strong,
          weakMagnitude: weak,
        })
        .catch(() => {});
    }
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

  updateTweens(realDelta: number): void {
    for (let i = this.tweens.length - 1; i >= 0; i -= 1) {
      const t = this.tweens[i];
      t.elapsed += realDelta;
      const k = Math.min(t.elapsed / t.duration, 1);
      t.onUpdate(t.easing(k));
      if (t.elapsed >= t.duration) {
        t.onComplete?.();
        this.tweens.splice(i, 1);
      }
    }
  }

  applyCameraFeel(realDelta: number, camera: THREE.PerspectiveCamera, baseFov: number): void {
    this.time += realDelta;
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * realDelta);

    if (this.trauma > 0.001) {
      const shake = this.trauma * this.trauma;
      const freq = this.time * 34;
      camera.position.x += MAX_OFFSET * shake * pseudoNoise(freq, 1);
      camera.position.y += MAX_OFFSET * shake * pseudoNoise(freq, 2);
      camera.rotation.z += MAX_ROLL * shake * pseudoNoise(freq, 3);
    }

    if (this.fovPunch > 0.005 || Math.abs(camera.fov - baseFov) > 0.01) {
      this.fovPunch *= Math.exp(-realDelta / 0.19);
      if (this.fovPunch < 0.005) this.fovPunch = 0;
      camera.fov = baseFov + this.fovPunch;
      camera.updateProjectionMatrix();
    }
  }
}

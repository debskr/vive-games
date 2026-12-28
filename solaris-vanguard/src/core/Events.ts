import type * as THREE from 'three';

export interface GameplayEvents {
  onFire(origin: THREE.Vector3, dir: THREE.Vector3): void;
  onDash(origin: THREE.Vector3, dir: THREE.Vector3): void;
  onNovaStart(origin: THREE.Vector3): void;
  onNovaDetonate(origin: THREE.Vector3): void;
  onHit(pos: THREE.Vector3, colorHex: string, heavy: boolean): void;
  onEnemyKill(pos: THREE.Vector3, isBoss: boolean, colorHex: string): void;
  onMortarImpact(pos: THREE.Vector3): void;
  onPlayerHit(pos: THREE.Vector3, shieldAbsorbed: boolean): void;
  onPickup(pos: THREE.Vector3, combo: number): void;
  onWaveStart(wave: number, isBoss: boolean): void;
}

import * as THREE from 'three';
import { disposeObject3D } from '../utils/dispose';

export class Pickup {
  readonly group = new THREE.Group();
  readonly crystal: THREE.Mesh;
  readonly halo: THREE.Mesh;
  readonly material: THREE.MeshStandardMaterial;

  active = true;
  private life = 11.5;
  private phase: number;

  constructor(
    position: THREE.Vector3,
    phase: number,
    readonly value = 100,
    readonly shieldGain = 8,
    readonly novaGain = 14,
  ) {
    this.phase = phase;
    this.group.position.set(position.x, 0.72, position.z);

    this.material = new THREE.MeshStandardMaterial({
      color: '#2b1e06',
      emissive: '#ffcf48',
      emissiveIntensity: 2.35,
      metalness: 0.25,
      roughness: 0.18,
    });

    this.crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), this.material);
    this.crystal.scale.set(0.85, 1.32, 0.85);
    this.group.add(this.crystal);

    this.halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.46, 0.04, 6, 20),
      new THREE.MeshBasicMaterial({
        color: '#52f0ff',
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.halo.rotation.x = Math.PI / 2.4;
    this.group.add(this.halo);
  }

  update(delta: number, animElapsed: number, playerPos: THREE.Vector3): boolean {
    if (!this.active) return false;
    this.life -= delta;
    if (this.life <= 0) {
      this.active = false;
      this.group.visible = false;
      return false;
    }

    // Magnetic pull toward player when within pickup attraction range
    const dx = playerPos.x - this.group.position.x;
    const dz = playerPos.z - this.group.position.z;
    const distSq = dx * dx + dz * dz;
    if (distSq < 28 && distSq > 0.001) {
      const dist = Math.sqrt(distSq);
      const pullSpeed = 12.5 * (1 - dist / 5.5) + 3.5;
      this.group.position.x += (dx / dist) * pullSpeed * delta;
      this.group.position.z += (dz / dist) * pullSpeed * delta;
    }

    this.crystal.rotation.y = animElapsed * 2.8 + this.phase;
    this.halo.rotation.z = -animElapsed * 3.4;
    this.group.position.y = 0.72 + Math.sin(animElapsed * 4.2 + this.phase) * 0.16;

    // Blink during last 2.2 seconds
    if (this.life < 2.2) {
      this.group.visible = Math.floor(this.life * 10) % 2 === 0;
    }

    return distSq < 1.35 * 1.35;
  }

  stabilizeVisuals(): void {
    this.group.position.y = 0.72;
    this.crystal.rotation.set(0, 0.4, 0);
  }

  dispose(): void {
    disposeObject3D(this.group);
  }
}

import * as THREE from 'three';

export class CameraRig {
  private readonly offset = new THREE.Vector3(0, 19.2, 16.4);
  private readonly desiredPosition = new THREE.Vector3();
  private readonly currentLookAt = new THREE.Vector3();
  private readonly desiredLookAt = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  snapTo(playerPos: THREE.Vector3): void {
    this.desiredPosition.copy(playerPos).add(this.offset);
    this.camera.position.copy(this.desiredPosition);
    this.currentLookAt.set(playerPos.x * 0.88, 0.7, playerPos.z * 0.88);
    this.camera.lookAt(this.currentLookAt);
  }

  update(
    delta: number,
    playerPos: THREE.Vector3,
    aimPoint: THREE.Vector3 | null,
    lag: number,
    titleOrbitElapsed: number | null = null,
  ): void {
    if (titleOrbitElapsed !== null) {
      // Majestic slow orbit around the Solaris Citadel on the title screen
      const angle = titleOrbitElapsed * 0.22;
      this.camera.position.set(Math.sin(angle) * 24.5, 16.5, Math.cos(angle) * 24.5);
      this.camera.lookAt(0, 1.2, 0);
      return;
    }

    const leadX = aimPoint ? THREE.MathUtils.clamp((aimPoint.x - playerPos.x) * 0.16, -2.6, 2.6) : 0;
    const leadZ = aimPoint ? THREE.MathUtils.clamp((aimPoint.z - playerPos.z) * 0.16, -2.6, 2.6) : 0;

    this.desiredPosition.set(
      playerPos.x * 0.84 + leadX + this.offset.x,
      this.offset.y,
      playerPos.z * 0.84 + leadZ + this.offset.z,
    );
    this.desiredLookAt.set(
      playerPos.x * 0.9 + leadX * 0.75,
      0.8,
      playerPos.z * 0.9 + leadZ * 0.75,
    );

    const alpha = 1 - Math.exp(-delta / Math.max(lag, 0.01));
    this.camera.position.lerp(this.desiredPosition, alpha);
    this.currentLookAt.lerp(this.desiredLookAt, alpha);
    this.camera.lookAt(this.currentLookAt);
  }
}

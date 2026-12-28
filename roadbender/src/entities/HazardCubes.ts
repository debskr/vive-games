import * as THREE from 'three';
import { BendingRoad, RoadSample } from '../world/BendingRoad';

export interface HazardCube {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  avx: number;
  avy: number;
  avz: number;
  age: number;
  mesh: THREE.Mesh;
}

const MAX_CUBES = 16;

/**
 * Iconic clickable glowing green kinetic hazard cubes (inspired by "You Are The Road").
 * Clicking/tapping drops a neon kinetic block onto the front of the asphalt; it bounces
 * back down the extruded road right into the path of oncoming cars to flip and launch them!
 */
export class HazardCubeManager {
  readonly group = new THREE.Group();
  readonly cubes: HazardCube[] = [];

  private cursor = 0;
  private readonly sharedGeo: THREE.BoxGeometry;
  private readonly sharedMat: THREE.MeshStandardMaterial;
  private readonly sample: RoadSample = {
    centerX: 0,
    y: 0,
    tangentX: 0,
    slopeY: 0,
    curvature: 0,
    crestCurvature: 0,
    bankAngle: 0,
    halfWidth: 7.4,
    vergeHalfWidth: 9.0,
  };

  constructor() {
    this.group.name = 'HazardCubesGroup';
    this.sharedGeo = new THREE.BoxGeometry(1.35, 1.35, 1.35);
    this.sharedMat = new THREE.MeshStandardMaterial({
      color: 0x39ff52,
      emissive: 0x1ee83a,
      emissiveIntensity: 1.55,
      roughness: 0.22,
      metalness: 0.15,
    });

    for (let i = 0; i < MAX_CUBES; i += 1) {
      const mesh = new THREE.Mesh(this.sharedGeo, this.sharedMat);
      mesh.castShadow = true;
      mesh.visible = false;
      this.group.add(mesh);

      this.cubes.push({
        active: false,
        x: 0,
        y: -200,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        avx: 0,
        avy: 0,
        avz: 0,
        age: 0,
        mesh,
      });
    }
  }

  reset(): void {
    for (const c of this.cubes) {
      c.active = false;
      c.mesh.visible = false;
    }
  }

  spawnOnRoad(road: BendingRoad, normalizedScreenX: number): { x: number; y: number; z: number } {
    const c = this.cubes[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_CUBES;

    // Spawn near the leading edge of the road right ahead of oncoming cars!
    const spawnZ = -4.5;
    road.sampleAtZ(spawnZ, this.sample);
    // Screen right (+1) maps to -X in world coordinates (camera faces -Z)
    const laneOffset = Math.max(-5.8, Math.min(5.8, -normalizedScreenX * 6.0));

    c.active = true;
    c.x = this.sample.centerX + laneOffset;
    c.y = this.sample.y + 4.2;
    c.z = spawnZ;
    c.vx = 0;
    c.vy = -5.5;
    c.vz = -road.getRoadSpeed() * 0.92;
    c.rx = 0.4;
    c.ry = 0.6;
    c.rz = 0.2;
    c.avx = 4.5;
    c.avy = 3.2;
    c.avz = -3.8;
    c.age = 0;
    c.mesh.visible = true;
    c.mesh.position.set(c.x, c.y, c.z);

    return { x: c.x, y: c.y, z: c.z };
  }

  consumeCube(c: HazardCube): void {
    c.active = false;
    c.mesh.visible = false;
  }

  update(dt: number, road: BendingRoad): void {
    const roadSpeed = road.getRoadSpeed();

    for (const c of this.cubes) {
      if (!c.active) continue;
      c.age += dt;
      c.vy -= 34 * dt;

      // Cubes travel backward with the extruded road toward the oncoming pack!
      c.z -= roadSpeed * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;

      road.sampleAtZ(c.z, this.sample);
      const localX = c.x - this.sample.centerX;
      const surfaceY = this.sample.y + localX * Math.sin(this.sample.bankAngle) + 0.68;

      if (Math.abs(localX) <= this.sample.vergeHalfWidth && c.y <= surfaceY) {
        c.y = surfaceY;
        if (c.vy < -2.2) {
          c.vy = -c.vy * 0.42;
          c.avx *= 0.82;
          c.avz *= 0.82;
        } else {
          c.vy = 0;
        }
        c.vx *= Math.exp(-dt * 4);
      }

      c.rx += c.avx * dt;
      c.ry += c.avy * dt;
      c.rz += c.avz * dt;

      c.mesh.position.set(c.x, c.y, c.z);
      c.mesh.rotation.set(c.rx, c.ry, c.rz);

      if (c.z < road.zTail + 8 || c.y < -30 || c.age > 7) {
        c.active = false;
        c.mesh.visible = false;
      }
    }
  }

  dispose(): void {
    this.sharedGeo.dispose();
    this.sharedMat.dispose();
  }
}

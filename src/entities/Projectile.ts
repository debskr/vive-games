import * as THREE from 'three';
import { disposeObject3D } from '../utils/dispose';

export interface BoltProjectile {
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  fromPlayer: boolean;
  damage: number;
  radius: number;
  life: number;
  active: boolean;
}

export interface MortarShell {
  shellMesh: THREE.Mesh;
  ringGroup: THREE.Group;
  innerRing: THREE.Mesh;
  startPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  elapsed: number;
  duration: number;
  blastRadius: number;
  damage: number;
  active: boolean;
}

export class ProjectileManager {
  readonly group = new THREE.Group();
  readonly bolts: BoltProjectile[] = [];
  readonly mortars: MortarShell[] = [];

  private readonly playerBoltGeom = new THREE.CapsuleGeometry(0.12, 0.72, 4, 8);
  private readonly enemyBoltGeom = new THREE.OctahedronGeometry(0.24, 1);
  private readonly mortarGeom = new THREE.IcosahedronGeometry(0.34, 0);

  private readonly playerBoltMat = new THREE.MeshStandardMaterial({
    color: '#102430',
    emissive: '#42f5ff',
    emissiveIntensity: 3.1,
    roughness: 0.15,
  });

  private readonly enemyBoltMat = new THREE.MeshStandardMaterial({
    color: '#2c0a0a',
    emissive: '#ff4848',
    emissiveIntensity: 2.9,
    roughness: 0.2,
  });

  private readonly mortarMat = new THREE.MeshStandardMaterial({
    color: '#260a38',
    emissive: '#d65cff',
    emissiveIntensity: 3.0,
    roughness: 0.2,
  });

  private readonly ringOuterGeom = new THREE.RingGeometry(2.65, 2.92, 32);
  private readonly ringInnerGeom = new THREE.CircleGeometry(2.7, 32);

  constructor() {
    this.playerBoltGeom.rotateX(Math.PI / 2);
  }

  spawnBolt(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    fromPlayer: boolean,
    damage: number,
  ): void {
    const mesh = new THREE.Mesh(
      fromPlayer ? this.playerBoltGeom : this.enemyBoltGeom,
      fromPlayer ? this.playerBoltMat : this.enemyBoltMat,
    );
    mesh.position.copy(origin);
    if (fromPlayer) {
      mesh.rotation.y = Math.atan2(dir.x, dir.z);
    }
    this.group.add(mesh);

    this.bolts.push({
      mesh,
      position: origin.clone(),
      velocity: dir.clone().setY(0).normalize().multiplyScalar(speed),
      fromPlayer,
      damage,
      radius: fromPlayer ? 0.34 : 0.32,
      life: fromPlayer ? 1.45 : 2.8,
      active: true,
    });
  }

  spawnMortar(startPos: THREE.Vector3, targetPos: THREE.Vector3, damage: number): void {
    const shellMesh = new THREE.Mesh(this.mortarGeom, this.mortarMat);
    shellMesh.position.copy(startPos);
    this.group.add(shellMesh);

    const ringGroup = new THREE.Group();
    ringGroup.position.set(targetPos.x, 0.05, targetPos.z);

    const outer = new THREE.Mesh(
      this.ringOuterGeom,
      new THREE.MeshBasicMaterial({
        color: '#ff52e8',
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    outer.rotation.x = -Math.PI / 2;

    const innerRing = new THREE.Mesh(
      this.ringInnerGeom,
      new THREE.MeshBasicMaterial({
        color: '#c938ff',
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.scale.setScalar(0.05);

    ringGroup.add(outer, innerRing);
    this.group.add(ringGroup);

    this.mortars.push({
      shellMesh,
      ringGroup,
      innerRing,
      startPos: startPos.clone(),
      targetPos: new THREE.Vector3(targetPos.x, 0.1, targetPos.z),
      elapsed: 0,
      duration: 1.25,
      blastRadius: 2.9,
      damage,
      active: true,
    });
  }

  clearEnemyProjectilesNear(center: THREE.Vector3, radius: number): number {
    let cleared = 0;
    const rSq = radius * radius;
    for (const bolt of this.bolts) {
      if (!bolt.active || bolt.fromPlayer) continue;
      const dx = bolt.position.x - center.x;
      const dz = bolt.position.z - center.z;
      if (dx * dx + dz * dz <= rSq) {
        bolt.active = false;
        this.group.remove(bolt.mesh);
        cleared += 1;
      }
    }
    return cleared;
  }

  clearAll(): void {
    for (const b of this.bolts) this.group.remove(b.mesh);
    this.bolts.length = 0;
    for (const m of this.mortars) {
      this.group.remove(m.shellMesh);
      this.group.remove(m.ringGroup);
      disposeObject3D(m.ringGroup);
    }
    this.mortars.length = 0;
  }

  removeBolt(bolt: BoltProjectile): void {
    bolt.active = false;
    this.group.remove(bolt.mesh);
  }

  removeMortar(mortar: MortarShell): void {
    mortar.active = false;
    this.group.remove(mortar.shellMesh);
    this.group.remove(mortar.ringGroup);
    disposeObject3D(mortar.ringGroup);
  }

  compact(): void {
    for (let i = this.bolts.length - 1; i >= 0; i -= 1) {
      if (!this.bolts[i].active) this.bolts.splice(i, 1);
    }
    for (let i = this.mortars.length - 1; i >= 0; i -= 1) {
      if (!this.mortars[i].active) this.mortars.splice(i, 1);
    }
  }

  dispose(): void {
    this.clearAll();
    this.playerBoltGeom.dispose();
    this.enemyBoltGeom.dispose();
    this.mortarGeom.dispose();
    this.playerBoltMat.dispose();
    this.enemyBoltMat.dispose();
    this.mortarMat.dispose();
    this.ringOuterGeom.dispose();
    this.ringInnerGeom.dispose();
  }
}

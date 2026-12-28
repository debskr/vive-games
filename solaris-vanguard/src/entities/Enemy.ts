import * as THREE from 'three';
import type { CitadelArena } from '../world/CitadelArena';
import { disposeObject3D } from '../utils/dispose';

export type EnemyKind = 'striker' | 'sentinel' | 'mortar' | 'dreadnought';

export interface EnemyAttackIntent {
  type: 'bolt' | 'spread' | 'mortar' | 'radial' | 'summon';
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  targetPos: THREE.Vector3;
  speed: number;
  damage: number;
}

export class Enemy {
  readonly group = new THREE.Group();
  readonly visualRoot = new THREE.Group();
  readonly kind: EnemyKind;
  readonly radius: number;
  readonly scoreValue: number;
  readonly accentColor: string;
  readonly maxHp: number;
  hp: number;
  alive = true;

  readonly velocity = new THREE.Vector3();
  private strafeSign: number;
  private attackCooldown: number;
  private telegraphTimer = 0;
  private pendingAttack: EnemyAttackIntent['type'] | null = null;
  private spawnProgress = 0;
  private bossPatternIdx = 0;
  private hitFlashTimer = 0;

  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly opticMat: THREE.MeshStandardMaterial;
  private readonly rotatingParts: THREE.Object3D[] = [];
  private readonly hpBarGroup: THREE.Group;
  private readonly hpFillMesh: THREE.Mesh;
  private readonly tmpToPlayer = new THREE.Vector3();
  private readonly tmpDesired = new THREE.Vector3();

  constructor(
    kind: EnemyKind,
    spawnPos: THREE.Vector3,
    contactShadowTex: THREE.Texture,
    rng: () => number,
  ) {
    this.kind = kind;
    this.strafeSign = rng() > 0.5 ? 1 : -1;
    this.group.position.copy(spawnPos);
    this.group.add(this.visualRoot);

    if (kind === 'striker') {
      this.radius = 0.92;
      this.maxHp = 38;
      this.scoreValue = 150;
      this.accentColor = '#ff4b5c';
      this.attackCooldown = 1.1 + rng() * 0.7;
    } else if (kind === 'sentinel') {
      this.radius = 1.25;
      this.maxHp = 88;
      this.scoreValue = 320;
      this.accentColor = '#ff8c38';
      this.attackCooldown = 1.6 + rng() * 0.8;
    } else if (kind === 'mortar') {
      this.radius = 1.3;
      this.maxHp = 76;
      this.scoreValue = 360;
      this.accentColor = '#c45cff';
      this.attackCooldown = 2.0 + rng() * 0.8;
    } else {
      // Solaris Dreadnought Boss
      this.radius = 2.55;
      this.maxHp = 520;
      this.scoreValue = 2500;
      this.accentColor = '#ff385c';
      this.attackCooldown = 1.5;
    }
    this.hp = this.maxHp;

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: kind === 'dreadnought' ? '#241c24' : kind === 'mortar' ? '#282338' : '#2a242c',
      emissive: this.accentColor,
      emissiveIntensity: 0.08,
      metalness: 0.68,
      roughness: 0.34,
      envMapIntensity: 1.15,
    });

    this.opticMat = new THREE.MeshStandardMaterial({
      color: '#1c0a0e',
      emissive: this.accentColor,
      emissiveIntensity: 2.3,
      roughness: 0.2,
      metalness: 0.1,
    });

    this.buildModel();

    // Ground contact shadow
    const shadowSize = this.radius * 3.1;
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(shadowSize, shadowSize),
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;
    this.group.add(shadow);

    // Floating world-space mini health bar (for non-bosses)
    this.hpBarGroup = new THREE.Group();
    const barWidth = kind === 'dreadnought' ? 3.4 : 1.55;
    const bg = new THREE.Mesh(
      new THREE.PlaneGeometry(barWidth, 0.16),
      new THREE.MeshBasicMaterial({ color: '#0d1118', transparent: true, opacity: 0.78, depthTest: false }),
    );
    this.hpFillMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(barWidth - 0.06, 0.1),
      new THREE.MeshBasicMaterial({ color: this.accentColor, depthTest: false }),
    );
    this.hpFillMesh.position.z = 0.01;
    this.hpBarGroup.add(bg, this.hpFillMesh);
    this.hpBarGroup.position.y = kind === 'dreadnought' ? 3.9 : 2.15;
    this.hpBarGroup.visible = false;
    this.group.add(this.hpBarGroup);
  }

  takeDamage(amount: number): boolean {
    if (!this.alive) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlashTimer = 0.11;
    this.bodyMat.emissiveIntensity = 1.95;

    if (this.kind !== 'dreadnought' && this.hp < this.maxHp) {
      this.hpBarGroup.visible = true;
      const ratio = Math.max(0.001, this.hp / this.maxHp);
      this.hpFillMesh.scale.x = ratio;
      this.hpFillMesh.position.x = -(1 - ratio) * 0.74;
    }

    if (this.hp <= 0) {
      this.alive = false;
      return true;
    }
    return false;
  }

  stabilizeVisuals(): void {
    this.spawnProgress = 1;
    this.visualRoot.scale.setScalar(1);
    this.visualRoot.position.y = this.kind === 'dreadnought' ? 1.55 : 0.95;
  }

  update(
    delta: number,
    animElapsed: number,
    playerPos: THREE.Vector3,
    camera: THREE.Camera,
    arena: CitadelArena,
    allEnemies: readonly Enemy[],
    rng: () => number,
  ): EnemyAttackIntent | null {
    if (!this.alive) return null;

    // Spawn scale-in
    if (this.spawnProgress < 1) {
      this.spawnProgress = Math.min(1, this.spawnProgress + delta * 2.8);
      const s = 0.25 + 0.75 * (1 - Math.pow(1 - this.spawnProgress, 3));
      this.visualRoot.scale.setScalar(s);
    }

    // Hit flash decay
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - delta);
      if (this.hitFlashTimer === 0) {
        this.bodyMat.emissiveIntensity = 0.08;
      }
    }

    // Vector to player
    this.tmpToPlayer.subVectors(playerPos, this.group.position).setY(0);
    const dist = this.tmpToPlayer.length() || 0.001;
    const dirX = this.tmpToPlayer.x / dist;
    const dirZ = this.tmpToPlayer.z / dist;

    // Movement behavior by archetype
    const idealDist =
      this.kind === 'striker' ? 7.8 : this.kind === 'sentinel' ? 11.2 : this.kind === 'mortar' ? 14.2 : 9.5;
    const moveSpeed =
      this.kind === 'striker' ? 6.4 : this.kind === 'sentinel' ? 3.3 : this.kind === 'mortar' ? 2.5 : 3.2;

    let radial = 0;
    if (dist > idealDist + 1.5) radial = 1;
    else if (dist < idealDist - 2.0) radial = -0.75;

    const strafeWeight = this.kind === 'striker' ? 0.85 : this.kind === 'dreadnought' ? 0.65 : 0.45;
    const perpX = -dirZ * this.strafeSign;
    const perpZ = dirX * this.strafeSign;

    this.tmpDesired.set(dirX * radial + perpX * strafeWeight, 0, dirZ * radial + perpZ * strafeWeight);
    if (this.tmpDesired.lengthSq() > 0.001) {
      this.tmpDesired.normalize().multiplyScalar(moveSpeed);
    }

    // Soft separation from sibling enemies
    for (const other of allEnemies) {
      if (other === this || !other.alive) continue;
      const sx = this.group.position.x - other.group.position.x;
      const sz = this.group.position.z - other.group.position.z;
      const minSep = this.radius + other.radius + 0.9;
      const dSq = sx * sx + sz * sz;
      if (dSq < minSep * minSep && dSq > 0.0001) {
        const d = Math.sqrt(dSq);
        const push = ((minSep - d) / minSep) * 5.2;
        this.tmpDesired.x += (sx / d) * push;
        this.tmpDesired.z += (sz / d) * push;
      }
    }

    const blend = 1 - Math.exp(-5.5 * delta);
    this.velocity.lerp(this.tmpDesired, blend);
    this.group.position.addScaledVector(this.velocity, delta);

    if (arena.resolveEntityBounds(this.group.position, this.radius)) {
      this.strafeSign *= -1;
    }

    // Face player
    const targetYaw = Math.atan2(dirX, dirZ);
    this.visualRoot.rotation.y = targetYaw;

    // Hover bob & rotating sub-assemblies
    const hoverBase = this.kind === 'dreadnought' ? 1.55 : 0.95;
    this.visualRoot.position.y = hoverBase + Math.sin(animElapsed * 3.1 + this.group.position.x) * 0.12;
    for (let i = 0; i < this.rotatingParts.length; i += 1) {
      const sign = i % 2 === 0 ? 1 : -1;
      this.rotatingParts[i].rotation.y += delta * (1.25 + i * 0.5) * sign;
    }

    // Billboard mini health bar toward camera
    if (this.hpBarGroup.visible) {
      this.hpBarGroup.quaternion.copy(camera.quaternion);
    }

    // Attack & Telegraph state machine
    let intent: EnemyAttackIntent | null = null;
    if (this.telegraphTimer > 0) {
      this.telegraphTimer -= delta;
      this.opticMat.emissiveIntensity = 3.2 + Math.sin(animElapsed * 38) * 1.1;
      if (this.telegraphTimer <= 0 && this.pendingAttack) {
        this.opticMat.emissiveIntensity = 2.3;
        const attackType = this.pendingAttack;
        this.pendingAttack = null;
        intent = this.createAttackIntent(attackType, dirX, dirZ, playerPos);
      }
    } else {
      this.attackCooldown -= delta;
      if (this.attackCooldown <= 0 && this.spawnProgress >= 0.95) {
        if (this.kind === 'striker') {
          this.pendingAttack = 'bolt';
          this.telegraphTimer = 0.28;
          this.attackCooldown = 1.65 + rng() * 0.55;
        } else if (this.kind === 'sentinel') {
          this.pendingAttack = 'spread';
          this.telegraphTimer = 0.45;
          this.attackCooldown = 2.35 + rng() * 0.65;
        } else if (this.kind === 'mortar') {
          this.pendingAttack = 'mortar';
          this.telegraphTimer = 0.52;
          this.attackCooldown = 3.0 + rng() * 0.6;
        } else {
          // Boss cycles through 3 dramatic patterns
          const pattern = this.bossPatternIdx % 3;
          this.bossPatternIdx += 1;
          this.pendingAttack = pattern === 0 ? 'radial' : pattern === 1 ? 'spread' : 'mortar';
          this.telegraphTimer = 0.55;
          this.attackCooldown = 2.05;
        }
      }
    }

    return intent;
  }

  dispose(): void {
    disposeObject3D(this.group);
  }

  private createAttackIntent(
    type: EnemyAttackIntent['type'],
    dirX: number,
    dirZ: number,
    playerPos: THREE.Vector3,
  ): EnemyAttackIntent {
    const origin = this.group.position.clone();
    origin.y = this.kind === 'dreadnought' ? 1.5 : 0.95;
    const dir = new THREE.Vector3(dirX, 0, dirZ).normalize();
    return {
      type,
      origin,
      dir,
      targetPos: playerPos.clone(),
      speed: type === 'bolt' ? 14.5 : type === 'spread' ? 12.2 : 11.2,
      damage: this.kind === 'dreadnought' ? 18 : type === 'mortar' ? 22 : 12,
    };
  }

  private buildModel(): void {
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#c99352',
      metalness: 0.86,
      roughness: 0.3,
      envMapIntensity: 1.2,
    });

    if (this.kind === 'striker') {
      // Sleek forward-swept razor delta interceptor
      const bladeShape = new THREE.Shape();
      bladeShape.moveTo(0, 1.05);
      bladeShape.lineTo(0.88, -0.58);
      bladeShape.lineTo(0.32, -0.32);
      bladeShape.lineTo(0, -0.85);
      bladeShape.lineTo(-0.32, -0.32);
      bladeShape.lineTo(-0.88, -0.58);
      bladeShape.closePath();

      const bladeGeom = new THREE.ExtrudeGeometry(bladeShape, {
        depth: 0.18,
        bevelEnabled: true,
        bevelThickness: 0.05,
        bevelSize: 0.05,
        bevelSegments: 1,
      });
      bladeGeom.rotateX(Math.PI / 2);
      bladeGeom.translate(0, 0.1, 0);

      const blade = new THREE.Mesh(bladeGeom, this.bodyMat);
      blade.castShadow = true;
      this.visualRoot.add(blade);

      const optic = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), this.opticMat);
      optic.scale.set(1.2, 0.7, 1.8);
      optic.position.set(0, 0.12, 0.38);
      this.visualRoot.add(optic);

      const spine = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 1.15), trimMat);
      spine.position.set(0, 0.14, -0.05);
      this.visualRoot.add(spine);
    } else if (this.kind === 'sentinel') {
      // Heavy octagonal armored cruiser with rotating outer gyro ring & twin cannons
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.85, 0.72, 8), this.bodyMat);
      core.castShadow = true;
      this.visualRoot.add(core);

      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, 0.28, 8), trimMat);
      crown.position.y = 0.48;
      this.visualRoot.add(crown);

      const gyroRing = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.09, 8, 24), trimMat);
      gyroRing.rotation.x = Math.PI / 2;
      this.visualRoot.add(gyroRing);
      this.rotatingParts.push(gyroRing);

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), this.opticMat);
      eye.position.set(0, 0.12, 0.68);
      this.visualRoot.add(eye);

      const gunGeom = new THREE.CylinderGeometry(0.08, 0.1, 0.88, 8);
      gunGeom.rotateX(Math.PI / 2);
      for (const side of [-1, 1]) {
        const gun = new THREE.Mesh(gunGeom, this.bodyMat);
        gun.position.set(side * 0.76, 0.08, 0.56);
        gun.castShadow = true;
        this.visualRoot.add(gun);
      }
    } else if (this.kind === 'mortar') {
      // Tri-fin artillery hex-platform with upward-angled glowing mortar dish
      const chassis = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 1.04, 0.64, 6), this.bodyMat);
      chassis.castShadow = true;
      this.visualRoot.add(chassis);

      for (let i = 0; i < 3; i += 1) {
        const a = (i * Math.PI * 2) / 3;
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.56, 0.92), trimMat);
        fin.position.set(Math.sin(a) * 0.98, -0.05, Math.cos(a) * 0.98);
        fin.rotation.y = a;
        fin.castShadow = true;
        this.visualRoot.add(fin);
      }

      const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.74, 0.36, 0.45, 12, 1, true), trimMat);
      dish.position.y = 0.54;
      this.visualRoot.add(dish);

      const plasmaCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.38, 0), this.opticMat);
      plasmaCore.position.y = 0.68;
      this.visualRoot.add(plasmaCore);
      this.rotatingParts.push(plasmaCore);
    } else {
      // SOLARIS DREADNOUGHT BOSS — multi-tier floating armored flagship
      const lowerHull = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.2, 0.95, 8), this.bodyMat);
      lowerHull.position.y = -0.32;
      lowerHull.castShadow = true;
      this.visualRoot.add(lowerHull);

      const upperHull = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.9, 0.85, 8), this.bodyMat);
      upperHull.position.y = 0.52;
      upperHull.castShadow = true;
      this.visualRoot.add(upperHull);

      // Counter-rotating armored weapon rings
      const outerRingGroup = new THREE.Group();
      const outerTorus = new THREE.Mesh(new THREE.TorusGeometry(2.35, 0.16, 10, 32), trimMat);
      outerTorus.rotation.x = Math.PI / 2;
      outerRingGroup.add(outerTorus);
      for (let i = 0; i < 4; i += 1) {
        const a = (i * Math.PI) / 2;
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.68, 0.92), this.bodyMat);
        pylon.position.set(Math.cos(a) * 2.35, 0.08, Math.sin(a) * 2.35);
        pylon.rotation.y = -a;
        pylon.castShadow = true;
        outerRingGroup.add(pylon);
      }
      this.visualRoot.add(outerRingGroup);
      this.rotatingParts.push(outerRingGroup);

      // Central glowing Dreadnought reactor core
      const reactor = new THREE.Mesh(new THREE.OctahedronGeometry(0.84, 1), this.opticMat);
      reactor.position.y = 1.25;
      this.visualRoot.add(reactor);
      this.rotatingParts.push(reactor);

      // Twin heavy forward siege cannons
      const cannonGeom = new THREE.CylinderGeometry(0.16, 0.24, 1.95, 10);
      cannonGeom.rotateX(Math.PI / 2);
      for (const side of [-1, 1]) {
        const cannon = new THREE.Mesh(cannonGeom, trimMat);
        cannon.position.set(side * 1.48, 0.36, 1.32);
        cannon.castShadow = true;
        this.visualRoot.add(cannon);
      }
    }
  }
}

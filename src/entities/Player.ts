import * as THREE from 'three';
import type { InputController } from '../core/InputController';
import type { CitadelArena } from '../world/CitadelArena';
import { disposeObject3D } from '../utils/dispose';

export interface PlayerTuning {
  speed: number;
  dashSpeed: number;
  dashDuration: number;
  dashCooldown: number;
  acceleration: number;
  fireInterval: number;
}

export class Player {
  readonly group = new THREE.Group();
  readonly visualRoot = new THREE.Group();
  readonly aimReticle = new THREE.Group();
  readonly velocity = new THREE.Vector3();
  readonly aimDir = new THREE.Vector3(0, 0, -1);
  readonly aimPoint = new THREE.Vector3(0, 0.9, -6);

  readonly radius = 0.88;
  hp = 100;
  readonly maxHp = 100;
  shield = 50;
  readonly maxShield = 50;
  novaCharge = 45; // 0..100

  dashTimer = 0;
  dashCooldownTimer = 0;
  invulnTimer = 0;
  fireCooldown = 0;

  private shieldRegenDelay = 0;
  private muzzleToggle = 0;
  private leftRecoil = 0;
  private rightRecoil = 0;
  private yaw = 0;
  private bankRoll = 0;
  private pitchTilt = 0;

  private readonly dashDir = new THREE.Vector3(0, 0, -1);
  private readonly desiredVel = new THREE.Vector3();
  private readonly leftBarrel: THREE.Mesh;
  private readonly rightBarrel: THREE.Mesh;
  private readonly leftThrusterFlame: THREE.Mesh;
  private readonly rightThrusterFlame: THREE.Mesh;
  private readonly shieldHalo: THREE.Mesh;
  private readonly shieldMat: THREE.MeshBasicMaterial;
  readonly hullMat: THREE.MeshPhysicalMaterial;
  private readonly reticleOuter: THREE.Mesh;

  private readonly muzzleLocalLeft = new THREE.Vector3(-0.56, 0.14, -1.18);
  private readonly muzzleLocalRight = new THREE.Vector3(0.56, 0.14, -1.18);
  private readonly tmpVec = new THREE.Vector3();

  constructor(contactShadowTex: THREE.Texture) {
    this.group.add(this.visualRoot);
    this.group.position.set(0, 0, 8.5);

    // Primary Solaris satin titanium-ceramic armor with clearcoat contrast
    this.hullMat = new THREE.MeshPhysicalMaterial({
      color: '#a8b7c9',
      emissive: '#061420',
      emissiveIntensity: 0.08,
      metalness: 0.28,
      roughness: 0.36,
      clearcoat: 0.55,
      clearcoatRoughness: 0.22,
      envMapIntensity: 0.82,
    });

    const solarGoldMat = new THREE.MeshStandardMaterial({
      color: '#d69c3e',
      metalness: 0.88,
      roughness: 0.28,
      envMapIntensity: 1.05,
    });

    const darkFrameMat = new THREE.MeshStandardMaterial({
      color: '#1b2230',
      metalness: 0.72,
      roughness: 0.44,
      envMapIntensity: 0.85,
    });

    const canopyMat = new THREE.MeshPhysicalMaterial({
      color: '#0e66a8',
      emissive: '#0a3358',
      emissiveIntensity: 0.45,
      metalness: 0.2,
      roughness: 0.1,
      clearcoat: 0.95,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.2,
    });

    const plasmaGlowMat = new THREE.MeshStandardMaterial({
      color: '#0b2230',
      emissive: '#3cf0ff',
      emissiveIntensity: 2.2,
      roughness: 0.2,
      metalness: 0.1,
    });

    const flameMat = new THREE.MeshBasicMaterial({
      color: '#46f2ff',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // 1. Sculpted beveled delta fuselage
    const hullShape = new THREE.Shape();
    hullShape.moveTo(0, 1.35);
    hullShape.lineTo(0.46, 0.35);
    hullShape.lineTo(0.62, -0.78);
    hullShape.lineTo(0.28, -1.06);
    hullShape.lineTo(-0.28, -1.06);
    hullShape.lineTo(-0.62, -0.78);
    hullShape.lineTo(-0.46, 0.35);
    hullShape.closePath();

    const hullGeom = new THREE.ExtrudeGeometry(hullShape, {
      depth: 0.28,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.08,
      bevelSegments: 2,
    });
    hullGeom.rotateX(-Math.PI / 2);
    hullGeom.translate(0, -0.1, 0);

    const fuselage = new THREE.Mesh(hullGeom, this.hullMat);
    fuselage.castShadow = true;
    fuselage.receiveShadow = true;
    this.visualRoot.add(fuselage);

    // 2. Sculpted swept wing pair
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0.32, 0.32);
    wingShape.lineTo(1.38, -0.52);
    wingShape.lineTo(1.16, -0.96);
    wingShape.lineTo(0.36, -0.68);
    wingShape.closePath();

    const wingGeom = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.09,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.03,
      bevelSegments: 1,
    });
    wingGeom.rotateX(-Math.PI / 2);

    const rightWing = new THREE.Mesh(wingGeom, this.hullMat);
    rightWing.position.y = -0.02;
    rightWing.castShadow = true;
    this.visualRoot.add(rightWing);

    const leftWing = rightWing.clone();
    leftWing.scale.x = -1;
    this.visualRoot.add(leftWing);

    // Solar gold wingtip trims & glowing radiator strips
    for (const side of [-1, 1]) {
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.62), solarGoldMat);
      tip.position.set(side * 1.24, 0.03, 0.68);
      tip.rotation.y = side * -0.35;
      tip.castShadow = true;
      this.visualRoot.add(tip);

      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.05, 0.11), plasmaGlowMat);
      slat.position.set(side * 0.78, 0.08, 0.48);
      slat.rotation.y = side * 0.52;
      this.visualRoot.add(slat);
    }

    // 3. Cockpit canopy + nose crest
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 12), canopyMat);
    canopy.scale.set(0.88, 0.56, 1.85);
    canopy.position.set(0, 0.25, -0.12);
    canopy.castShadow = true;
    this.visualRoot.add(canopy);

    const noseCrest = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.92), solarGoldMat);
    noseCrest.position.set(0, 0.19, -0.78);
    this.visualRoot.add(noseCrest);

    // 4. Twin dorsal plasma cannon barrels (recoil independently)
    const barrelGeom = new THREE.CylinderGeometry(0.055, 0.08, 0.95, 8);
    barrelGeom.rotateX(Math.PI / 2);

    this.leftBarrel = new THREE.Mesh(barrelGeom, darkFrameMat);
    this.leftBarrel.position.set(-0.56, 0.14, -0.68);
    this.leftBarrel.castShadow = true;
    this.visualRoot.add(this.leftBarrel);

    this.rightBarrel = new THREE.Mesh(barrelGeom, darkFrameMat);
    this.rightBarrel.position.set(0.56, 0.14, -0.68);
    this.rightBarrel.castShadow = true;
    this.visualRoot.add(this.rightBarrel);

    const muzzleRingGeom = new THREE.TorusGeometry(0.075, 0.022, 6, 12);
    const lRing = new THREE.Mesh(muzzleRingGeom, plasmaGlowMat);
    lRing.position.z = -0.46;
    this.leftBarrel.add(lRing);

    const rRing = new THREE.Mesh(muzzleRingGeom, plasmaGlowMat);
    rRing.position.z = -0.46;
    this.rightBarrel.add(rRing);

    // 5. Twin rear thruster nacelles + live flame cones
    const nacelleGeom = new THREE.CylinderGeometry(0.14, 0.18, 0.62, 10);
    nacelleGeom.rotateX(Math.PI / 2);
    const flameGeom = new THREE.ConeGeometry(0.15, 0.85, 8);
    flameGeom.rotateX(Math.PI / 2);
    flameGeom.translate(0, 0, 0.42);

    for (const side of [-1, 1]) {
      const nacelle = new THREE.Mesh(nacelleGeom, darkFrameMat);
      nacelle.position.set(side * 0.34, 0.04, 0.92);
      this.visualRoot.add(nacelle);
    }

    this.leftThrusterFlame = new THREE.Mesh(flameGeom, flameMat);
    this.leftThrusterFlame.position.set(-0.34, 0.04, 1.18);
    this.visualRoot.add(this.leftThrusterFlame);

    this.rightThrusterFlame = new THREE.Mesh(flameGeom, flameMat);
    this.rightThrusterFlame.position.set(0.34, 0.04, 1.18);
    this.visualRoot.add(this.rightThrusterFlame);

    // 6. Aegis shield halo ring around craft
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: '#4de8ff',
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shieldHalo = new THREE.Mesh(new THREE.RingGeometry(1.12, 1.24, 32), this.shieldMat);
    this.shieldHalo.rotation.x = -Math.PI / 2;
    this.shieldHalo.position.y = 0.06;
    this.group.add(this.shieldHalo);

    // 7. Hover contact shadow
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(3.1, 3.1),
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.72,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;
    this.group.add(shadow);

    // 8. 3D Aim reticle on the citadel deck
    const reticleMat = new THREE.MeshBasicMaterial({
      color: '#ffd873',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.reticleOuter = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 24), reticleMat);
    this.reticleOuter.rotation.x = -Math.PI / 2;
    this.aimReticle.add(this.reticleOuter);

    const reticleInner = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.15, 12),
      new THREE.MeshBasicMaterial({
        color: '#4de8ff',
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    reticleInner.rotation.x = -Math.PI / 2;
    this.aimReticle.add(reticleInner);
    this.aimReticle.position.set(0, 0.06, 0);

    this.visualRoot.position.y = 0.86;
  }

  reset(): void {
    this.group.position.set(0, 0, 8.5);
    this.velocity.set(0, 0, 0);
    this.aimDir.set(0, 0, -1);
    this.aimPoint.set(0, 0.9, 0);
    this.hp = this.maxHp;
    this.shield = this.maxShield;
    this.novaCharge = 45;
    this.dashTimer = 0;
    this.dashCooldownTimer = 0;
    this.invulnTimer = 0;
    this.fireCooldown = 0;
    this.shieldRegenDelay = 0;
    this.leftRecoil = 0;
    this.rightRecoil = 0;
    this.yaw = 0;
    this.bankRoll = 0;
    this.pitchTilt = 0;
    this.visualRoot.position.y = 0.86;
    this.visualRoot.rotation.set(0, 0, 0);
    this.visualRoot.scale.set(1, 1, 1);
  }

  stabilizeVisuals(): void {
    this.visualRoot.position.y = 0.86;
    this.bankRoll = 0;
    this.pitchTilt = 0;
    this.visualRoot.rotation.set(0, this.yaw, 0);
    this.leftThrusterFlame.scale.set(1, 1, 1);
    this.rightThrusterFlame.scale.set(1, 1, 1);
  }

  getDashReadyRatio(): number {
    if (this.dashCooldownTimer <= 0) return 1;
    return Math.max(0, 1 - this.dashCooldownTimer / 1.35);
  }

  isDashing(): boolean {
    return this.dashTimer > 0;
  }

  tryDash(input: InputController, tuning: PlayerTuning): boolean {
    if (this.dashCooldownTimer > 0 || this.dashTimer > 0) return false;

    if (input.move.lengthSq() > 0.04) {
      this.dashDir.set(input.move.x, 0, input.move.y).normalize();
    } else {
      this.dashDir.copy(this.aimDir).setY(0).normalize();
    }

    this.dashTimer = tuning.dashDuration;
    this.dashCooldownTimer = tuning.dashCooldown;
    this.invulnTimer = Math.max(this.invulnTimer, tuning.dashDuration + 0.08);
    this.velocity.copy(this.dashDir).multiplyScalar(tuning.dashSpeed);
    return true;
  }

  getNextMuzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    const isLeft = this.muzzleToggle % 2 === 0;
    this.muzzleToggle += 1;
    if (isLeft) this.leftRecoil = 0.24;
    else this.rightRecoil = 0.24;
    out.copy(isLeft ? this.muzzleLocalLeft : this.muzzleLocalRight);
    this.visualRoot.localToWorld(out);
    return out;
  }

  takeDamage(amount: number): { tookDamage: boolean; shieldAbsorbed: boolean; dead: boolean } {
    if (this.invulnTimer > 0 || this.hp <= 0) {
      return { tookDamage: false, shieldAbsorbed: false, dead: false };
    }
    this.invulnTimer = 0.42;
    this.shieldRegenDelay = 3.2;

    let remaining = amount;
    let shieldAbsorbed = false;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, remaining);
      this.shield -= absorbed;
      remaining -= absorbed;
      shieldAbsorbed = true;
    }
    if (remaining > 0) {
      this.hp = Math.max(0, this.hp - remaining);
    }

    return { tookDamage: true, shieldAbsorbed, dead: this.hp <= 0 };
  }

  addShield(amount: number): void {
    this.shield = Math.min(this.maxShield, this.shield + amount);
  }

  addNovaCharge(amount: number): void {
    this.novaCharge = Math.min(100, this.novaCharge + amount);
  }

  update(
    delta: number,
    animElapsed: number,
    input: InputController,
    tuning: PlayerTuning,
    arena: CitadelArena,
    aimWorldTarget: THREE.Vector3 | null,
  ): void {
    this.fireCooldown = Math.max(0, this.fireCooldown - delta);
    this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - delta);
    this.invulnTimer = Math.max(0, this.invulnTimer - delta);
    this.shieldRegenDelay = Math.max(0, this.shieldRegenDelay - delta);

    if (this.shieldRegenDelay <= 0 && this.shield < this.maxShield && this.hp > 0) {
      this.shield = Math.min(this.maxShield, this.shield + 9.5 * delta);
    }

    // Motion
    if (this.dashTimer > 0) {
      this.dashTimer = Math.max(0, this.dashTimer - delta);
      this.velocity.copy(this.dashDir).multiplyScalar(tuning.dashSpeed);
    } else {
      this.desiredVel.set(input.move.x * tuning.speed, 0, input.move.y * tuning.speed);
      const blend = 1 - Math.exp(-tuning.acceleration * delta);
      this.velocity.lerp(this.desiredVel, blend);
    }

    this.group.position.addScaledVector(this.velocity, delta);
    arena.resolveEntityBounds(this.group.position, this.radius);

    // Aiming yaw
    if (aimWorldTarget) {
      this.aimPoint.copy(aimWorldTarget);
      this.tmpVec.subVectors(aimWorldTarget, this.group.position).setY(0);
      if (this.tmpVec.lengthSq() > 0.04) {
        this.aimDir.copy(this.tmpVec).normalize();
      }
    } else if (this.velocity.lengthSq() > 0.25) {
      this.aimDir.copy(this.velocity).setY(0).normalize();
      this.aimPoint.copy(this.group.position).addScaledVector(this.aimDir, 7);
    }

    const targetYaw = Math.atan2(-this.aimDir.x, -this.aimDir.z);
    let diff = targetYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += diff * (1 - Math.exp(-20 * delta));

    // Dynamic banking into lateral velocity relative to craft heading
    const speedNorm = Math.min(1, this.velocity.length() / tuning.speed);
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const localRightSpeed = this.velocity.x * cosY - this.velocity.z * sinY;
    const localFwdSpeed = -this.velocity.x * sinY - this.velocity.z * cosY;

    const targetRoll = THREE.MathUtils.clamp(-localRightSpeed * 0.036, -0.34, 0.34);
    const targetPitch = THREE.MathUtils.clamp(-localFwdSpeed * 0.018, -0.18, 0.18);
    const tiltBlend = 1 - Math.exp(-12 * delta);
    this.bankRoll += (targetRoll - this.bankRoll) * tiltBlend;
    this.pitchTilt += (targetPitch - this.pitchTilt) * tiltBlend;

    this.visualRoot.position.y = 0.86 + Math.sin(animElapsed * 3.6) * 0.075;
    this.visualRoot.rotation.order = 'YXZ';
    this.visualRoot.rotation.set(this.pitchTilt, this.yaw, this.bankRoll);

    // Recoil spring back
    this.leftRecoil *= Math.exp(-18 * delta);
    this.rightRecoil *= Math.exp(-18 * delta);
    this.leftBarrel.position.z = -0.68 + this.leftRecoil;
    this.rightBarrel.position.z = -0.68 + this.rightRecoil;

    // Thruster flame scaling
    const boostBoost = this.dashTimer > 0 ? 1.45 : 0;
    const flameZ = 0.68 + speedNorm * 0.8 + boostBoost + Math.sin(animElapsed * 32) * 0.1;
    this.leftThrusterFlame.scale.set(1, 1, flameZ);
    this.rightThrusterFlame.scale.set(1, 1, flameZ);

    // Aegis shield halo visibility
    const shieldFrac = this.shield / this.maxShield;
    this.shieldMat.opacity = this.invulnTimer > 0 ? 0.65 : shieldFrac * 0.34;
    this.shieldHalo.scale.setScalar(0.96 + shieldFrac * 0.08 + (this.dashTimer > 0 ? 0.12 : 0));

    // Aim reticle
    this.aimReticle.position.set(this.aimPoint.x, 0.06, this.aimPoint.z);
    this.reticleOuter.rotation.z = animElapsed * 1.4;
  }

  dispose(): void {
    disposeObject3D(this.group);
    disposeObject3D(this.aimReticle);
  }
}

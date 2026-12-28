import * as THREE from 'three';
import type { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import {
  createEnergyDomeGeometry,
  createEnergyDomeMaterial,
  createEnergyRibbonMaterial,
  createGroundVortexMaterial,
  createLightningStrip,
  createPolarRingGeometry,
  createRibbonTrail,
  createShardGeometry,
  createVfxTextureAtlas,
  easeOutCubic,
  easeOutExpo,
  resetImpactPostUniforms,
  setImpactTargetWorldPos,
  type DynamicLightningStrip,
  type DynamicRibbonTrail,
  type VfxTextureAtlas,
} from '../vfx';

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  scale: number;
  color: THREE.Color;
  gravity: number;
}

interface RingWave {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  duration: number;
  startScale: number;
  endScale: number;
}

interface NovaSequence {
  active: boolean;
  age: number;
  origin: THREE.Vector3;
  detonated: boolean;
}

const MAX_PARTICLES = 180;
const MAX_RINGS = 8;
const NOVA_LIGHTNING_COUNT = 6;

export class VfxSystem {
  readonly group = new THREE.Group();

  private readonly atlas: VfxTextureAtlas;
  private readonly particles: Particle[] = [];
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly rings: RingWave[] = [];
  private readonly trailLeft: DynamicRibbonTrail;
  private readonly trailRight: DynamicRibbonTrail;
  private readonly trailMat: THREE.ShaderMaterial;

  // 5-Beat Solar Nova assemblies
  private readonly novaGroup = new THREE.Group();
  private readonly novaVortexMesh: THREE.Mesh;
  private readonly novaVortexMat: THREE.ShaderMaterial;
  private readonly novaDomeMesh: THREE.Mesh;
  private readonly novaDomeMat: THREE.ShaderMaterial;
  private readonly novaLightnings: DynamicLightningStrip[] = [];
  private readonly novaLightningMat: THREE.MeshBasicMaterial;
  private readonly nova: NovaSequence = {
    active: false,
    age: 0,
    origin: new THREE.Vector3(),
    detonated: false,
  };

  // Pooled dynamic VFX lights (intensity 0 at rest)
  private readonly flashLight: THREE.PointLight;
  private flashLightIntensity = 0;

  // Optical shockwave post-pass state
  private shockwaveAge = -1;
  private shockwaveDuration = 0.65;
  private shockwaveStrength = 0.035;
  private readonly shockwaveWorldPos = new THREE.Vector3();
  private washStrength = 0;
  private flashStrength = 0;

  private reducedMotion = false;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpCol = new THREE.Color();

  constructor(isMobile = false) {
    this.atlas = createVfxTextureAtlas(isMobile);

    // 1. Pooled instanced shard/spark particles (zero-alloc hot path)
    const shardGeom = createShardGeometry();
    const shardMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(shardGeom, shardMat, MAX_PARTICLES);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;

    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.5,
        scale: 0.2,
        color: new THREE.Color('#ffffff'),
        gravity: 6,
      });
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
      this.particleMesh.setColorAt(i, this.tmpCol.set('#ffffff'));
    }
    this.group.add(this.particleMesh);

    // 2. Pooled ground vortex shockwave rings
    const ringGeom = createPolarRingGeometry(0.15, 1.0, 48, 8);
    for (let i = 0; i < MAX_RINGS; i += 1) {
      const mat = createGroundVortexMaterial(this.atlas.noise, {
        flowTex: this.atlas.flowmap,
        colorOuter: '#0e3c5c',
        colorMid: '#28d8ff',
        colorInner: '#ffd972',
        colorHot: '#ffffff',
        hdrBoost: 1.5,
        additive: true,
      });
      const mesh = new THREE.Mesh(ringGeom, mat);
      mesh.visible = false;
      mesh.position.y = 0.09;
      this.group.add(mesh);
      this.rings.push({
        active: false,
        mesh,
        mat,
        age: 0,
        duration: 0.45,
        startScale: 0.6,
        endScale: 3.4,
      });
    }

    // 3. Player thruster twin ribbon trails
    this.trailMat = createEnergyRibbonMaterial(this.atlas.noise, {
      colorOuter: '#0e5280',
      colorMid: '#36e8ff',
      colorHot: '#fff4c8',
      scrollSpeed: 3.6,
      hdrBoost: 1.55,
      additive: true,
    });
    this.trailLeft = createRibbonTrail(16, this.trailMat);
    this.trailRight = createRibbonTrail(16, this.trailMat);
    this.group.add(this.trailLeft.mesh, this.trailRight.mesh);

    // 4. 5-Beat Solar Nova assemblies
    this.novaVortexMat = createGroundVortexMaterial(this.atlas.noise, {
      flowTex: this.atlas.flowmap,
      colorOuter: '#144c7a',
      colorMid: '#36e8ff',
      colorInner: '#ffce58',
      colorHot: '#fffbe6',
      swirlTwist: 3.2,
      spinSpeed: 2.8,
      radialSpeed: 0.9,
      hdrBoost: 1.85,
      additive: true,
    });
    this.novaVortexMesh = new THREE.Mesh(createPolarRingGeometry(0.12, 1.0, 64, 10), this.novaVortexMat);
    this.novaVortexMesh.position.y = 0.12;
    this.novaGroup.add(this.novaVortexMesh);

    this.novaDomeMat = createEnergyDomeMaterial(this.atlas.noise, {
      colorBase: '#125a82',
      colorRim: '#4af0ff',
      colorHot: '#fff4c4',
      fresnelPower: 2.1,
      hdrBoost: 1.75,
    });
    this.novaDomeMesh = new THREE.Mesh(createEnergyDomeGeometry(1.0, 48, 20), this.novaDomeMat);
    this.novaGroup.add(this.novaDomeMesh);

    this.novaLightningMat = new THREE.MeshBasicMaterial({
      color: '#a8f8ff',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    for (let i = 0; i < NOVA_LIGHTNING_COUNT; i += 1) {
      const strip = createLightningStrip(12, this.novaLightningMat);
      this.novaLightnings.push(strip);
      this.novaGroup.add(strip.mesh);
    }
    this.novaGroup.visible = false;
    this.group.add(this.novaGroup);

    // 5. Pooled dynamic combat light
    this.flashLight = new THREE.PointLight('#66ecff', 0, 18, 1.6);
    this.flashLight.position.set(0, 2.2, 0);
    this.group.add(this.flashLight);
  }

  setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
  }

  reset(playerPos: THREE.Vector3): void {
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      this.particles[i].active = false;
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;

    for (const r of this.rings) {
      r.active = false;
      r.mesh.visible = false;
    }

    this.nova.active = false;
    this.novaGroup.visible = false;
    this.flashLightIntensity = 0;
    this.flashLight.intensity = 0;
    this.shockwaveAge = -1;
    this.washStrength = 0;
    this.flashStrength = 0;

    this.trailLeft.reset(playerPos);
    this.trailRight.reset(playerPos);
  }

  updatePlayerTrails(
    leftPos: THREE.Vector3,
    rightPos: THREE.Vector3,
    cameraPos: THREE.Vector3,
    dashing: boolean,
  ): void {
    const width = dashing ? 0.44 : 0.2;
    this.trailLeft.push(leftPos, cameraPos, width);
    this.trailRight.push(rightPos, cameraPos, width);
  }

  spawnBurst(
    origin: THREE.Vector3,
    colorHex: string,
    count: number,
    speed: number,
    scale: number,
    rng: () => number,
  ): void {
    let spawned = 0;
    for (let i = 0; i < MAX_PARTICLES && spawned < count; i += 1) {
      const p = this.particles[i];
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 0.28 + rng() * 0.36;
      p.scale = scale * (0.65 + rng() * 0.7);
      p.gravity = 5 + rng() * 7;
      p.color.set(colorHex);
      p.pos.copy(origin);

      const theta = rng() * Math.PI * 2;
      const elev = 0.15 + rng() * 0.85;
      const spd = speed * (0.45 + rng() * 0.85);
      p.vel.set(Math.cos(theta) * spd, elev * spd * 0.72, Math.sin(theta) * spd);
      spawned += 1;
    }
  }

  spawnRingWave(
    origin: THREE.Vector3,
    colorMid: string,
    colorInner: string,
    startScale: number,
    endScale: number,
    duration = 0.44,
  ): void {
    const slot = this.rings.find((r) => !r.active) ?? this.rings[0];
    slot.active = true;
    slot.age = 0;
    slot.duration = duration;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.mesh.position.set(origin.x, 0.09, origin.z);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;
    slot.mat.uniforms.uColorMid.value.set(colorMid);
    slot.mat.uniforms.uColorInner.value.set(colorInner);
    slot.mat.uniforms.uOpacity.value = 1;
    slot.mat.uniforms.uDissolve.value = 0;
  }

  triggerFlashLight(pos: THREE.Vector3, colorHex: string, intensity: number): void {
    this.flashLight.position.set(pos.x, pos.y + 1.4, pos.z);
    this.flashLight.color.set(colorHex);
    this.flashLightIntensity = Math.max(this.flashLightIntensity, intensity);
    this.flashLight.intensity = this.flashLightIntensity;
  }

  triggerShockwavePost(pos: THREE.Vector3, strength = 0.036, duration = 0.62, wash = 0.22): void {
    if (this.reducedMotion) return;
    this.shockwaveWorldPos.copy(pos);
    this.shockwaveAge = 0;
    this.shockwaveDuration = duration;
    this.shockwaveStrength = strength;
    this.washStrength = Math.max(this.washStrength, wash);
  }

  startSolarNova(origin: THREE.Vector3): void {
    this.nova.active = true;
    this.nova.age = 0;
    this.nova.origin.copy(origin);
    this.nova.detonated = false;
    this.novaGroup.position.set(origin.x, 0, origin.z);
    this.novaGroup.visible = true;
    this.novaDomeMesh.visible = false;
    for (const l of this.novaLightnings) l.mesh.visible = false;
  }

  /**
   * Advances VFX using REAL delta (so shockwaves & bursts stay fluid during hitstop).
   * Returns true on the exact frame the 5-beat Nova crosses its detonation climax (0.20s).
   */
  update(
    realDelta: number,
    elapsed: number,
    camera: THREE.PerspectiveCamera,
    impactPass: ShaderPass | null,
    rng: () => number,
  ): boolean {
    this.trailMat.uniforms.uTime.value = elapsed;

    // 1. Update pooled particles
    let anyParticleChanged = false;
    for (let i = 0; i < MAX_PARTICLES; i += 1) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyParticleChanged = true;
      p.age += realDelta;
      if (p.age >= p.life) {
        p.active = false;
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const k = p.age / p.life;
      p.vel.y -= p.gravity * realDelta;
      p.pos.addScaledVector(p.vel, realDelta);
      if (p.pos.y < 0.08) {
        p.pos.y = 0.08;
        p.vel.y *= -0.35;
      }

      const s = p.scale * (1 - k * 0.85);
      this.dummy.position.copy(p.pos);
      this.dummy.lookAt(p.pos.x + p.vel.x, p.pos.y + p.vel.y, p.pos.z + p.vel.z);
      this.dummy.scale.set(s * 0.7, s * 0.7, s * 2.2);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
      this.particleMesh.setColorAt(i, p.color);
    }
    if (anyParticleChanged) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }

    // 2. Update pooled ground rings
    for (const r of this.rings) {
      if (!r.active) continue;
      r.age += realDelta;
      if (r.age >= r.duration) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const k = r.age / r.duration;
      const eased = easeOutExpo(k);
      r.mesh.scale.setScalar(r.startScale + (r.endScale - r.startScale) * eased);
      r.mat.uniforms.uTime.value = elapsed;
      r.mat.uniforms.uDissolve.value = Math.max(0, (k - 0.35) / 0.65);
      r.mat.uniforms.uOpacity.value = 1 - k * k;
    }

    // 3. Update 5-Beat Solar Nova Pulse
    let novaDetonatedNow = false;
    if (this.nova.active) {
      this.nova.age += realDelta;
      const t = this.nova.age;
      this.novaVortexMat.uniforms.uTime.value = elapsed;
      this.novaDomeMat.uniforms.uTime.value = elapsed;

      if (t < 0.2) {
        // Beat 1: Anticipation inward contraction
        const k = t / 0.2;
        const scale = 3.8 - 2.4 * easeOutCubic(k);
        this.novaVortexMesh.scale.setScalar(scale);
        this.novaVortexMat.uniforms.uOpacity.value = 0.9;
        this.novaVortexMat.uniforms.uDissolve.value = 0.05;
        this.novaDomeMesh.visible = false;
      } else {
        if (!this.nova.detonated) {
          this.nova.detonated = true;
          novaDetonatedNow = true;
          this.flashStrength = this.reducedMotion ? 0 : 0.22;
          this.triggerShockwavePost(this.nova.origin, 0.048, 0.72, 0.32);
          this.triggerFlashLight(this.nova.origin, '#ffdf88', 9.0);
          this.spawnBurst(this.nova.origin, '#ffda66', 44, 17, 0.42, rng);
          this.spawnBurst(this.nova.origin, '#42f2ff', 28, 13, 0.34, rng);
        }

        const postT = t - 0.2;
        if (postT < 0.65) {
          // Beat 3 & 4: Expanding dome + jagged radial lightning arcs
          const k = postT / 0.65;
          const radius = 1.4 + 10.6 * easeOutExpo(k);
          this.novaDomeMesh.visible = true;
          this.novaDomeMesh.scale.set(radius, radius * 0.52, radius);
          this.novaDomeMat.uniforms.uOpacity.value = (1 - k) * 0.85;

          this.novaVortexMesh.scale.setScalar(radius * 1.05);
          this.novaVortexMat.uniforms.uOpacity.value = (1 - k) * 0.95;
          this.novaVortexMat.uniforms.uDissolve.value = k * 0.82;

          const showBolts = postT < 0.32;
          for (let i = 0; i < NOVA_LIGHTNING_COUNT; i += 1) {
            const strip = this.novaLightnings[i];
            strip.mesh.visible = showBolts;
            if (showBolts) {
              const ang = (i / NOVA_LIGHTNING_COUNT) * Math.PI * 2 + postT * 1.8;
              this.tmpA.set(0, 0.95, 0);
              this.tmpB.set(Math.cos(ang) * radius * 0.96, 0.55, Math.sin(ang) * radius * 0.96);
              strip.update(this.tmpA, this.tmpB, {
                cameraPos: camera.position,
                seed: Math.floor(elapsed * 24) + i * 19 + 7,
                jitter: 0.72,
                widthStart: 0.28,
                widthEnd: 0.05,
                archY: 1.35,
              });
            }
          }
          this.novaLightningMat.opacity = Math.max(0, 1 - postT / 0.32);
        } else if (postT < 1.05) {
          // Beat 5: Cooling aftermath fade
          const k = (postT - 0.65) / 0.4;
          this.novaDomeMesh.visible = false;
          for (const strip of this.novaLightnings) strip.mesh.visible = false;
          this.novaVortexMat.uniforms.uOpacity.value = (1 - k) * 0.35;
          this.novaVortexMat.uniforms.uDissolve.value = 0.82 + k * 0.18;
        } else {
          this.nova.active = false;
          this.novaGroup.visible = false;
        }
      }
    }

    // 4. Decay pooled combat light
    if (this.flashLightIntensity > 0.01) {
      this.flashLightIntensity *= Math.exp(-realDelta * 9.5);
      if (this.flashLightIntensity < 0.01) this.flashLightIntensity = 0;
      this.flashLight.intensity = this.flashLightIntensity;
    }

    // 5. Update ImpactPostPass uniforms (dormant fast-path when idle)
    if (impactPass) {
      impactPass.uniforms.uTime.value = elapsed;
      if (this.shockwaveAge >= 0) {
        this.shockwaveAge += realDelta;
        const p = this.shockwaveAge / this.shockwaveDuration;
        if (p >= 1) {
          this.shockwaveAge = -1;
          impactPass.uniforms.uShockwaveProgress.value = 0;
          impactPass.uniforms.uShockwaveStrength.value = 0;
          impactPass.uniforms.uChroma.value = 0;
        } else {
          setImpactTargetWorldPos(impactPass, this.shockwaveWorldPos, camera);
          impactPass.uniforms.uShockwaveProgress.value = p;
          impactPass.uniforms.uShockwaveStrength.value = this.shockwaveStrength * (1 - p);
          impactPass.uniforms.uChroma.value = (1 - p) * 0.008;
        }
      }
      if (this.washStrength > 0.002) {
        this.washStrength *= Math.exp(-realDelta * 5.2);
        if (this.washStrength < 0.002) this.washStrength = 0;
        impactPass.uniforms.uColorWash.value = this.washStrength;
      } else {
        impactPass.uniforms.uColorWash.value = 0;
      }
      if (this.flashStrength > 0.002) {
        this.flashStrength *= Math.exp(-realDelta * 14);
        if (this.flashStrength < 0.002) this.flashStrength = 0;
        impactPass.uniforms.uFlash.value = this.flashStrength;
      } else {
        impactPass.uniforms.uFlash.value = 0;
      }
    }

    return novaDetonatedNow;
  }

  resetPostPass(impactPass: ShaderPass | null): void {
    if (impactPass) resetImpactPostUniforms(impactPass);
  }

  dispose(): void {
    this.atlas.dispose();
    this.particleMesh.geometry.dispose();
    (this.particleMesh.material as THREE.Material).dispose();
    for (const r of this.rings) {
      r.mat.dispose();
    }
    this.rings[0]?.mesh.geometry.dispose();
    this.trailLeft.dispose();
    this.trailRight.dispose();
    this.trailMat.dispose();
    this.novaVortexMesh.geometry.dispose();
    this.novaVortexMat.dispose();
    this.novaDomeMesh.geometry.dispose();
    this.novaDomeMat.dispose();
    for (const l of this.novaLightnings) l.dispose();
    this.novaLightningMat.dispose();
  }
}

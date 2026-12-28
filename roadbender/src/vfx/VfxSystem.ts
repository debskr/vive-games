import * as THREE from 'three';
import { SeededRng } from '../utils/random';

interface SmokeParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  rot: number;
  r: number;
  g: number;
  b: number;
}

interface SparkParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  scale: number;
  r: number;
  g: number;
  b: number;
}

interface DebrisParticle {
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
  life: number;
  scale: number;
}

interface ExplosionCore {
  active: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  duration: number;
  flashMesh: THREE.Mesh;
  flashMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
}

interface SpeedStreak {
  x: number;
  y: number;
  z: number;
  len: number;
}

const SMOKE_POOL = 220;
const SPARK_POOL = 260;
const DEBRIS_POOL = 84;
const EXPLOSION_POOL = 4;
const STREAK_COUNT = 34;

function createSoftPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.58)');
  grad.addColorStop(0.72, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class VfxSystem {
  readonly group = new THREE.Group();

  private readonly rng: SeededRng;
  private readonly smokeTexture: THREE.CanvasTexture;
  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly streakMesh: THREE.InstancedMesh;

  private readonly smokes: SmokeParticle[] = [];
  private readonly sparks: SparkParticle[] = [];
  private readonly debris: DebrisParticle[] = [];
  private readonly explosions: ExplosionCore[] = [];
  private readonly streaks: SpeedStreak[] = [];

  private readonly explosionLight: THREE.PointLight;
  private explosionLightIntensity = 0;

  private smokeCursor = 0;
  private sparkCursor = 0;
  private debrisCursor = 0;
  private explosionCursor = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly colorScratch = new THREE.Color();
  private readonly quatScratch = new THREE.Quaternion();
  private readonly dirScratch = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  constructor(rng: SeededRng) {
    this.rng = rng;
    this.group.name = 'VfxRootGroup';
    this.smokeTexture = createSoftPuffTexture();

    // 1. Billboard Smoke / Fireball Plume Pool
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const smokeMat = new THREE.MeshBasicMaterial({
      map: this.smokeTexture,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_POOL);
    this.smokeMesh.frustumCulled = false;
    this.group.add(this.smokeMesh);

    for (let i = 0; i < SMOKE_POOL; i += 1) {
      this.smokes.push({
        active: false,
        x: 0,
        y: -200,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 1,
        life: 1,
        startScale: 1,
        endScale: 3,
        rot: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }

    // 2. HDR Stretched Sparks Pool
    const sparkGeo = new THREE.BoxGeometry(0.11, 0.85, 0.11);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_POOL);
    this.sparkMesh.frustumCulled = false;
    this.group.add(this.sparkMesh);

    for (let i = 0; i < SPARK_POOL; i += 1) {
      this.sparks.push({
        active: false,
        x: 0,
        y: -200,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 1,
        life: 0.4,
        scale: 1,
        r: 2.5,
        g: 1.5,
        b: 0.4,
      });
    }

    // 3. Tumbling Molten Wreckage Debris Pool
    const debrisGeo = new THREE.DodecahedronGeometry(0.36, 0);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x262830,
      emissive: 0xff5a18,
      emissiveIntensity: 1.35,
      roughness: 0.45,
      metalness: 0.72,
    });
    this.debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, DEBRIS_POOL);
    this.debrisMesh.frustumCulled = false;
    this.group.add(this.debrisMesh);

    for (let i = 0; i < DEBRIS_POOL; i += 1) {
      this.debris.push({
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
        age: 1,
        life: 1,
        scale: 1,
      });
    }

    // 4. 5-Beat Explosion Cores (Flash Sphere + Expanding Shockwave Ring)
    const flashGeo = new THREE.SphereGeometry(1, 16, 12);
    const ringGeo = new THREE.RingGeometry(0.68, 1.0, 28);
    ringGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < EXPLOSION_POOL; i += 1) {
      const flashMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.45, 1.05, 0.24),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const flashMesh = new THREE.Mesh(flashGeo, flashMat);
      flashMesh.visible = false;

      const ringMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.2, 0.82, 0.2),
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.visible = false;

      this.group.add(flashMesh, ringMesh);
      this.explosions.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        age: 1,
        duration: 0.72,
        flashMesh,
        flashMat,
        ringMesh,
        ringMat,
      });
    }

    // 5. High-Speed Slipstream Air Streaks framing the skyway edges
    const streakGeo = new THREE.BoxGeometry(0.055, 0.055, 5.2);
    const streakMat = new THREE.MeshBasicMaterial({
      color: 0xffeed6,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.streakMesh = new THREE.InstancedMesh(streakGeo, streakMat, STREAK_COUNT);
    this.streakMesh.frustumCulled = false;
    this.group.add(this.streakMesh);

    for (let i = 0; i < STREAK_COUNT; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      this.streaks.push({
        x: side * rng.range(10, 26),
        y: rng.range(1.5, 14),
        z: rng.range(-120, 20),
        len: rng.range(0.7, 1.5),
      });
    }

    // 6. Pooled Explosion PointLight (dormant at rest)
    this.explosionLight = new THREE.PointLight(0xff842b, 0, 58, 1.5);
    this.explosionLight.position.set(0, -18, -40);
    this.group.add(this.explosionLight);

    this.hideAllInstances();
  }

  reset(): void {
    for (const s of this.smokes) s.active = false;
    for (const sp of this.sparks) sp.active = false;
    for (const d of this.debris) d.active = false;
    for (const e of this.explosions) {
      e.active = false;
      e.flashMesh.visible = false;
      e.ringMesh.visible = false;
    }
    this.explosionLightIntensity = 0;
    this.explosionLight.intensity = 0;
    this.hideAllInstances();
  }

  emitTireSmoke(x: number, y: number, z: number, intensity: number, isCurb: boolean): void {
    const p = this.smokes[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % SMOKE_POOL;
    p.active = true;
    p.x = x + this.rng.range(-0.22, 0.22);
    p.y = y;
    p.z = z + this.rng.range(-0.2, 0.2);
    p.vx = this.rng.range(-1.4, 1.4);
    p.vy = this.rng.range(0.8, 2.2) * (0.6 + intensity * 0.5);
    p.vz = this.rng.range(4, 11);
    p.age = 0;
    p.life = this.rng.range(0.38, 0.68);
    p.startScale = 0.65 + intensity * 0.45;
    p.endScale = 2.4 + intensity * 1.4;
    p.rot = this.rng.range(0, Math.PI * 2);
    if (isCurb) {
      p.r = 1.0;
      p.g = 0.72;
      p.b = 0.54;
    } else {
      p.r = 0.92;
      p.g = 0.91;
      p.b = 0.89;
    }
  }

  emitExhaustBackfire(x: number, y: number, z: number): void {
    for (let i = 0; i < 3; i += 1) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL;
      sp.active = true;
      sp.x = x;
      sp.y = y;
      sp.z = z;
      sp.vx = this.rng.range(-1.8, 1.8);
      sp.vy = this.rng.range(0.5, 2.2);
      sp.vz = this.rng.range(10, 18);
      sp.age = 0;
      sp.life = 0.14;
      sp.scale = 1.25;
      // Electric blue-gold turbo pop
      sp.r = i === 0 ? 1.4 : 2.8;
      sp.g = i === 0 ? 2.1 : 1.3;
      sp.b = i === 0 ? 3.4 : 0.35;
    }
  }

  emitCollisionSparks(x: number, y: number, z: number, intensity: number, isEdgeScrape: boolean): void {
    const count = Math.min(18, Math.max(6, Math.floor(11 * intensity)));
    for (let i = 0; i < count; i += 1) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL;
      sp.active = true;
      sp.x = x + this.rng.range(-0.25, 0.25);
      sp.y = y + this.rng.range(-0.1, 0.25);
      sp.z = z + this.rng.range(-0.25, 0.25);
      sp.vx = this.rng.range(-11, 11) * (0.6 + intensity * 0.5);
      sp.vy = this.rng.range(3.5, 11.5);
      sp.vz = this.rng.range(4, 22);
      sp.age = 0;
      sp.life = this.rng.range(0.24, 0.52);
      sp.scale = this.rng.range(0.75, 1.45);
      sp.r = isEdgeScrape ? 3.2 : 3.4;
      sp.g = isEdgeScrape ? 1.15 : 2.1;
      sp.b = 0.35;
    }
  }

  emitCubeShatter(x: number, y: number, z: number): void {
    for (let i = 0; i < 20; i += 1) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL;
      sp.active = true;
      sp.x = x + this.rng.range(-0.35, 0.35);
      sp.y = y + this.rng.range(-0.15, 0.35);
      sp.z = z + this.rng.range(-0.35, 0.35);
      sp.vx = this.rng.range(-15, 15);
      sp.vy = this.rng.range(6, 18);
      sp.vz = this.rng.range(-14, 14);
      sp.age = 0;
      sp.life = this.rng.range(0.32, 0.65);
      sp.scale = this.rng.range(1.1, 2.2);
      // Neon emerald-lime cube shards!
      sp.r = 0.45;
      sp.g = 3.2;
      sp.b = 0.72;
    }
    this.emitTireSmoke(x, y + 0.3, z, 1.2, false);
  }

  emitCanyonExplosion(x: number, y: number, z: number, massScale = 1.0): void {
    const scale = Math.max(0.85, Math.min(1.65, 0.72 + massScale * 0.42));

    // Beat 1 & 2: HDR Flash Core + Expanding Shockwave Ring
    const core = this.explosions[this.explosionCursor];
    this.explosionCursor = (this.explosionCursor + 1) % EXPLOSION_POOL;
    core.active = true;
    core.x = x;
    core.y = y;
    core.z = z;
    core.age = 0;
    core.duration = 0.78 * scale;
    core.flashMesh.visible = true;
    core.flashMesh.position.set(x, y, z);
    core.ringMesh.visible = true;
    core.ringMesh.position.set(x, y + 0.4, z);
    core.ringMesh.rotation.set(this.rng.range(-0.35, 0.35), this.rng.range(0, Math.PI), this.rng.range(-0.35, 0.35));

    // Beat 3: Rising Fireball Plume + Dark Char Smoke Clouds
    for (let i = 0; i < 16; i += 1) {
      const p = this.smokes[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % SMOKE_POOL;
      const isFire = i < 9;
      p.active = true;
      p.x = x + this.rng.range(-2.2, 2.2) * scale;
      p.y = y + this.rng.range(-0.8, 2.0) * scale;
      p.z = z + this.rng.range(-2.2, 2.2) * scale;
      p.vx = this.rng.range(-6, 6) * scale;
      p.vy = this.rng.range(7, 17) * scale;
      p.vz = this.rng.range(-4, 10) * scale;
      p.age = 0;
      p.life = isFire ? this.rng.range(0.55, 0.9) : this.rng.range(1.1, 1.85);
      p.startScale = (isFire ? 2.4 : 2.8) * scale;
      p.endScale = (isFire ? 6.4 : 9.8) * scale;
      p.rot = this.rng.range(0, Math.PI * 2);
      if (isFire) {
        p.r = 1.85;
        p.g = 0.62;
        p.b = 0.14;
      } else {
        p.r = 0.14;
        p.g = 0.12;
        p.b = 0.14;
      }
    }

    // Beat 4: Molten Debris Shards + Radial Spark Shower
    for (let i = 0; i < 16; i += 1) {
      const d = this.debris[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % DEBRIS_POOL;
      d.active = true;
      d.x = x;
      d.y = y + 0.5;
      d.z = z;
      d.vx = this.rng.range(-18, 18) * scale;
      d.vy = this.rng.range(12, 28) * scale;
      d.vz = this.rng.range(-12, 16) * scale;
      d.rx = this.rng.range(0, 6);
      d.ry = this.rng.range(0, 6);
      d.rz = this.rng.range(0, 6);
      d.avx = this.rng.range(-10, 10);
      d.avy = this.rng.range(-10, 10);
      d.avz = this.rng.range(-10, 10);
      d.age = 0;
      d.life = this.rng.range(0.95, 1.55);
      d.scale = this.rng.range(0.7, 1.75) * scale;
    }

    for (let i = 0; i < 32; i += 1) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL;
      sp.active = true;
      sp.x = x;
      sp.y = y + 0.4;
      sp.z = z;
      sp.vx = this.rng.range(-24, 24) * scale;
      sp.vy = this.rng.range(8, 28) * scale;
      sp.vz = this.rng.range(-16, 20) * scale;
      sp.age = 0;
      sp.life = this.rng.range(0.42, 0.85);
      sp.scale = this.rng.range(1.2, 2.5) * scale;
      sp.r = 3.5;
      sp.g = 1.65;
      sp.b = 0.35;
    }

    // Beat 5: Pooled Canyon Flash Light
    this.explosionLight.position.set(x, y + 6, z);
    this.explosionLightIntensity = Math.min(26, this.explosionLightIntensity + 18 * scale);
  }

  update(dt: number, camera: THREE.PerspectiveCamera, roadSpeed: number, whipEnergy: number): void {
    const camQuat = camera.quaternion;

    // 1. Update Smoke / Fireball Plumes
    for (let i = 0; i < SMOKE_POOL; i += 1) {
      const p = this.smokes[i];
      if (!p.active) {
        this.dummy.position.set(0, -300, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.dummy.position.set(0, -300, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const t = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += (p.vz - roadSpeed * 0.45) * dt;
      p.vy *= Math.exp(-dt * 1.6);

      const fade = Math.sin(t * Math.PI);
      const s = (p.startScale + (p.endScale - p.startScale) * t) * Math.max(0.2, fade + 0.25);

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.quaternion.copy(camQuat);
      this.dummy.rotateZ(p.rot + t * 1.1);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, this.dummy.matrix);

      // Fade brightness smoothly over lifetime
      const shade = 1 - t * 0.65;
      this.colorScratch.setRGB(p.r * shade, p.g * shade, p.b * shade);
      this.smokeMesh.setColorAt(i, this.colorScratch);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;

    // 2. Update HDR Sparks
    for (let i = 0; i < SPARK_POOL; i += 1) {
      const sp = this.sparks[i];
      if (!sp.active) {
        this.dummy.position.set(0, -300, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
        this.dummy.position.set(0, -300, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const t = sp.age / sp.life;
      sp.vy -= 28 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += (sp.vz - roadSpeed * 0.35) * dt;

      this.dirScratch.set(sp.vx, sp.vy, sp.vz);
      const speed = this.dirScratch.length();
      if (speed > 0.01) {
        this.dirScratch.divideScalar(speed);
        this.quatScratch.setFromUnitVectors(this.upVec, this.dirScratch);
      }

      const shrink = 1 - t;
      this.dummy.position.set(sp.x, sp.y, sp.z);
      this.dummy.quaternion.copy(this.quatScratch);
      this.dummy.scale.set(sp.scale * shrink, sp.scale * (0.7 + speed * 0.06) * shrink, sp.scale * shrink);
      this.dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, this.dummy.matrix);

      this.colorScratch.setRGB(sp.r * shrink, sp.g * shrink, sp.b * shrink);
      this.sparkMesh.setColorAt(i, this.colorScratch);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;

    // 3. Update Tumbling Molten Debris
    for (let i = 0; i < DEBRIS_POOL; i += 1) {
      const d = this.debris[i];
      if (!d.active) {
        this.dummy.position.set(0, -300, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        this.dummy.position.set(0, -300, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const t = d.age / d.life;
      d.vy -= 34 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += (d.vz - roadSpeed * 0.35) * dt;
      d.rx += d.avx * dt;
      d.ry += d.avy * dt;
      d.rz += d.avz * dt;

      const s = d.scale * (1 - t * 0.75);
      this.dummy.position.set(d.x, d.y, d.z);
      this.dummy.rotation.set(d.rx, d.ry, d.rz);
      this.dummy.scale.set(s * 1.4, s * 0.55, s);
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    // 4. Update 5-Beat Explosion Flash Cores & Shockwave Rings
    for (const e of this.explosions) {
      if (!e.active) continue;
      e.age += dt;
      const t = e.age / e.duration;
      if (t >= 1) {
        e.active = false;
        e.flashMesh.visible = false;
        e.ringMesh.visible = false;
        continue;
      }

      e.z -= roadSpeed * 0.35 * dt;
      const flashEase = 1 - Math.pow(1 - Math.min(1, t * 2.8), 3);
      const flashFade = Math.max(0, 1 - t * 2.4);
      e.flashMesh.position.set(e.x, e.y + t * 4.5, e.z);
      e.flashMesh.scale.setScalar(1.2 + flashEase * 4.2);
      e.flashMat.opacity = flashFade * 0.88;

      const ringEase = 1 - Math.pow(1 - t, 3);
      e.ringMesh.position.set(e.x, e.y + 0.5 + t * 2.8, e.z);
      e.ringMesh.scale.setScalar(1.4 + ringEase * 14.0);
      e.ringMat.opacity = (1 - t) * 0.82;
    }

    // 5. Update Slipstream Speed Streaks (receding backward along -Z)
    const streakSpeed = roadSpeed * (1.5 + whipEnergy * 0.7);
    const streakStretch = 0.85 + whipEnergy * 0.85;
    for (let i = 0; i < STREAK_COUNT; i += 1) {
      const st = this.streaks[i];
      st.z -= streakSpeed * dt;
      if (st.z < -122) {
        st.z += 146;
      }
      this.dummy.position.set(st.x, st.y, st.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(1, 1, st.len * streakStretch);
      this.dummy.updateMatrix();
      this.streakMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.streakMesh.instanceMatrix.needsUpdate = true;

    // 6. Decay Pooled Explosion PointLight
    if (this.explosionLightIntensity > 0.05) {
      this.explosionLightIntensity *= Math.exp(-dt * 5.5);
      this.explosionLight.intensity = this.explosionLightIntensity;
    } else {
      this.explosionLightIntensity = 0;
      this.explosionLight.intensity = 0;
    }
  }

  private hideAllInstances(): void {
    this.dummy.position.set(0, -300, 0);
    this.dummy.scale.setScalar(0.001);
    this.dummy.updateMatrix();
    for (let i = 0; i < SMOKE_POOL; i += 1) this.smokeMesh.setMatrixAt(i, this.dummy.matrix);
    for (let i = 0; i < SPARK_POOL; i += 1) this.sparkMesh.setMatrixAt(i, this.dummy.matrix);
    for (let i = 0; i < DEBRIS_POOL; i += 1) this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.smokeTexture.dispose();
    this.smokeMesh.geometry.dispose();
    (this.smokeMesh.material as THREE.Material).dispose();
    this.sparkMesh.geometry.dispose();
    (this.sparkMesh.material as THREE.Material).dispose();
    this.debrisMesh.geometry.dispose();
    (this.debrisMesh.material as THREE.Material).dispose();
    this.streakMesh.geometry.dispose();
    (this.streakMesh.material as THREE.Material).dispose();
    for (const e of this.explosions) {
      e.flashMesh.geometry.dispose();
      e.flashMat.dispose();
      e.ringMesh.geometry.dispose();
      e.ringMat.dispose();
    }
  }
}

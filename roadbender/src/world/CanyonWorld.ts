import * as THREE from 'three';
import { SeededRng } from '../utils/random';

interface MesaRecord {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
}

interface CloudRecord {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  speedMul: number;
}

const MESA_COUNT = 54;
const PILLAR_COUNT = 12;
const CLOUD_COUNT = 26;
const SPAN_Z = 340;
const FRONT_Z = -260;
const BACK_Z = 80;

export class CanyonWorld {
  readonly group = new THREE.Group();
  readonly sunDirection = new THREE.Vector3(-0.46, 0.34, -0.82).normalize();

  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly seaMaterial: THREE.ShaderMaterial;
  private readonly mesaMesh: THREE.InstancedMesh;
  private readonly capMesh: THREE.InstancedMesh;
  private readonly pillarMesh: THREE.InstancedMesh;
  private readonly cloudMesh: THREE.InstancedMesh;

  private readonly mesas: MesaRecord[] = [];
  private readonly clouds: CloudRecord[] = [];
  private readonly dummy = new THREE.Object3D();

  constructor(rng: SeededRng) {
    this.group.name = 'CanyonWorldGroup';

    // 1. Golden-Hour Coastal Canyon Sky Dome Shader
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: this.sunDirection.clone() },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform float uTime;
        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        void main() {
          vec3 d = normalize(vDir + vec3(1e-5));
          float h = clamp(d.y, -0.2, 1.0);

          vec3 abyss = vec3(0.11, 0.14, 0.22);
          vec3 horizon = vec3(0.86, 0.45, 0.24);
          vec3 midSky = vec3(0.32, 0.28, 0.48);
          vec3 zenith = vec3(0.05, 0.12, 0.30);

          vec3 col = mix(horizon, midSky, smoothstep(0.02, 0.28, h));
          col = mix(col, zenith, smoothstep(0.24, 0.82, h));
          col = mix(abyss, col, smoothstep(-0.18, 0.04, h));

          float sunDot = max(0.0, dot(d, normalize(uSunDir + vec3(1e-5))));
          float mieHalo = pow(max(0.0001, sunDot), 9.0) * 0.45;
          float tightGlow = pow(max(0.0001, sunDot), 64.0) * 0.85;
          float sunDisc = smoothstep(0.9968, 0.9992, sunDot) * 2.6;

          col += vec3(0.92, 0.48, 0.18) * mieHalo;
          col += vec3(1.15, 0.78, 0.38) * tightGlow;
          col += vec3(2.4, 1.9, 1.2) * sunDisc;

          // Layered golden-hour high cloud bands
          if (d.y > 0.03) {
            vec2 cloudUv = d.xz / (d.y + 0.28) * 1.45 + vec2(uTime * 0.014, -uTime * 0.02);
            float c1 = noise(cloudUv * 2.2);
            float c2 = noise(cloudUv * 4.8 + 4.1);
            float cloud = smoothstep(0.48, 0.82, c1 * 0.68 + c2 * 0.32) * smoothstep(0.03, 0.22, d.y) * smoothstep(0.85, 0.3, d.y);
            vec3 cloudLit = mix(vec3(0.56, 0.32, 0.40), vec3(0.96, 0.58, 0.32), pow(max(0.0001, sunDot), 2.5));
            col = mix(col, cloudLit, cloud * 0.46);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 20), this.skyMaterial);
    skyDome.frustumCulled = false;
    this.group.add(skyDome);

    // 2. Shimmering Turquoise-Gold Gorge Ocean Floor Far Below (y = -30)
    this.seaMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScroll: { value: 0 },
        uSunDir: { value: this.sunDirection.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uScroll;
        uniform vec3 uSunDir;
        varying vec3 vWorldPos;

        void main() {
          vec2 p = vec2(vWorldPos.x * 0.055, (vWorldPos.z - uScroll * 0.6) * 0.055);
          float w1 = sin(p.x * 2.1 + uTime * 1.3) * cos(p.y * 1.9 - uTime * 0.9);
          float w2 = sin(p.x * 4.7 - p.y * 3.8 + uTime * 2.1) * 0.5;
          float ripple = (w1 + w2) * 0.5;

          vec3 deepWater = vec3(0.03, 0.19, 0.28);
          vec3 warmReflect = vec3(0.72, 0.42, 0.24);
          float distFade = smoothstep(340.0, 65.0, length(vWorldPos.xz));
          vec3 col = mix(deepWater, vec3(0.07, 0.32, 0.40), 0.5 + 0.5 * ripple);

          // Golden sun path glint across the canyon river/sea
          float sunAlign = exp(-pow((vWorldPos.x + 75.0) * 0.018, 2.0));
          float glint = pow(max(0.0001, 0.55 + 0.45 * ripple), 6.0) * sunAlign * 1.35;
          col += warmReflect * glint;

          // Blend seamlessly into warm atmospheric horizon mist
          vec3 fogCol = vec3(0.68, 0.39, 0.26);
          col = mix(fogCol, col, distFade);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const seaPlane = new THREE.Mesh(new THREE.PlaneGeometry(760, 760), this.seaMaterial);
    seaPlane.rotation.x = -Math.PI / 2;
    seaPlane.position.y = -30;
    seaPlane.frustumCulled = false;
    this.group.add(seaPlane);

    // 3. Sculpted Red-Rock Sandstone Canyon Mesas (Flanking left & right)
    const mesaGeo = new THREE.CylinderGeometry(0.68, 1.18, 1, 7, 1);
    mesaGeo.translate(0, 0.5, 0);
    const mesaMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.04,
      flatShading: true,
    });
    this.mesaMesh = new THREE.InstancedMesh(mesaGeo, mesaMat, MESA_COUNT);
    this.mesaMesh.frustumCulled = false;

    const capGeo = new THREE.CylinderGeometry(0.62, 0.72, 0.22, 7, 1);
    capGeo.translate(0, 1.08, 0);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xc26e42,
      roughness: 0.88,
      metalness: 0.02,
      flatShading: true,
    });
    this.capMesh = new THREE.InstancedMesh(capGeo, capMat, MESA_COUNT);
    this.capMesh.frustumCulled = false;

    const sandstonePalette = [0x8c3c27, 0xa84e30, 0x763222, 0x99462b, 0x692d20];
    const tmpColor = new THREE.Color();

    for (let i = 0; i < MESA_COUNT; i += 1) {
      const side = i % 2 === 0 ? -1 : 1;
      const distOut = rng.range(68, 185);
      const z = FRONT_Z + (i / MESA_COUNT) * SPAN_Z + rng.range(-8, 8);
      const height = rng.range(20, 62) * (0.72 + distOut / 170);
      const radius = rng.range(11, 25);
      this.mesas.push({
        x: side * distOut,
        y: -31,
        z,
        sx: radius,
        sy: height,
        sz: radius * rng.range(0.85, 1.35),
        rotY: rng.range(0, Math.PI * 2),
      });
      tmpColor.setHex(sandstonePalette[i % sandstonePalette.length]);
      this.mesaMesh.setColorAt(i, tmpColor);
    }
    if (this.mesaMesh.instanceColor) this.mesaMesh.instanceColor.needsUpdate = true;
    this.group.add(this.mesaMesh, this.capMesh);

    // 4. Monumental Distant Viaduct Support Pillars rising from the canyon floor
    const pillarGeo = new THREE.BoxGeometry(2.6, 36, 2.6);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x4b515c,
      roughness: 0.78,
      metalness: 0.2,
    });
    this.pillarMesh = new THREE.InstancedMesh(pillarGeo, pillarMat, PILLAR_COUNT);
    this.pillarMesh.frustumCulled = false;
    this.group.add(this.pillarMesh);

    // 5. Drifting Golden-Hour Gorge Clouds below & flanking the skyway
    const cloudGeo = new THREE.DodecahedronGeometry(1, 1);
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xe39e74,
      emissive: 0x451f14,
      emissiveIntensity: 0.25,
      roughness: 0.96,
      metalness: 0,
      transparent: true,
      opacity: 0.34,
    });
    this.cloudMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, CLOUD_COUNT);
    this.cloudMesh.frustumCulled = false;

    for (let i = 0; i < CLOUD_COUNT; i += 1) {
      const side = rng.next() > 0.5 ? 1 : -1;
      const inGorge = i < 16;
      this.clouds.push({
        x: inGorge ? side * rng.range(36, 118) : side * rng.range(48, 165),
        y: inGorge ? rng.range(-24, -16) : rng.range(26, 54),
        z: rng.range(FRONT_Z, BACK_Z),
        sx: rng.range(11, 22),
        sy: rng.range(1.6, 3.2),
        sz: rng.range(8, 16),
        speedMul: inGorge ? 0.52 : 0.24,
      });
    }
    this.group.add(this.cloudMesh);

    this.update(0, 0, 0);
  }

  update(dt: number, elapsed: number, roadSpeed: number, focusX = 0): void {
    this.skyMaterial.uniforms.uTime.value = elapsed;
    this.seaMaterial.uniforms.uTime.value = elapsed;
    // Reverse-chase view: world streams backward into -Z away from the advancing road head!
    this.seaMaterial.uniforms.uScroll.value -= roadSpeed * dt;

    const mesaAdvance = roadSpeed * dt * 0.72;
    for (let i = 0; i < MESA_COUNT; i += 1) {
      const m = this.mesas[i];
      m.z -= mesaAdvance;
      if (m.z < FRONT_Z) {
        m.z += SPAN_Z;
      }
      this.dummy.position.set(m.x + focusX * 0.35, m.y, m.z);
      this.dummy.rotation.set(0, m.rotY, 0);
      this.dummy.scale.set(m.sx, m.sy, m.sz);
      this.dummy.updateMatrix();
      this.mesaMesh.setMatrixAt(i, this.dummy.matrix);
      this.capMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesaMesh.instanceMatrix.needsUpdate = true;
    this.capMesh.instanceMatrix.needsUpdate = true;

    // Monumental gorge bridge piers flanking the canyon corridor
    const pillarSpacing = 34;
    const rawOffset = (-this.seaMaterial.uniforms.uScroll.value * 0.85) % pillarSpacing;
    const pillarOffset = rawOffset < 0 ? rawOffset + pillarSpacing : rawOffset;
    for (let i = 0; i < PILLAR_COUNT; i += 1) {
      const z = 45 - i * pillarSpacing - pillarOffset;
      const side = i % 2 === 0 ? -1 : 1;
      this.dummy.position.set(focusX * 0.65 + side * 46, -26, z);
      this.dummy.rotation.set(0, 0, side * 0.12);
      this.dummy.scale.set(1.25, 0.72, 1.25);
      this.dummy.updateMatrix();
      this.pillarMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.pillarMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < CLOUD_COUNT; i += 1) {
      const c = this.clouds[i];
      c.z -= roadSpeed * dt * c.speedMul;
      if (c.z < FRONT_Z) {
        c.z += SPAN_Z;
      }
      this.dummy.position.set(c.x + focusX * 0.3, c.y + Math.sin(elapsed * 0.4 + i) * 0.4, c.z);
      this.dummy.rotation.set(0, i * 0.6, 0);
      this.dummy.scale.set(c.sx, c.sy, c.sz);
      this.dummy.updateMatrix();
      this.cloudMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.cloudMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.skyMaterial.dispose();
    this.seaMaterial.dispose();
    this.mesaMesh.geometry.dispose();
    (this.mesaMesh.material as THREE.Material).dispose();
    this.capMesh.geometry.dispose();
    (this.capMesh.material as THREE.Material).dispose();
    this.pillarMesh.geometry.dispose();
    (this.pillarMesh.material as THREE.Material).dispose();
    this.cloudMesh.geometry.dispose();
    (this.cloudMesh.material as THREE.Material).dispose();
  }
}

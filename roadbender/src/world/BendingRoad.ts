import * as THREE from 'three';
import { createAsphaltTextures, RoadTextureSuite } from '../utils/textures';

export interface RoadSample {
  centerX: number;
  y: number;
  tangentX: number;
  curvature: number;
  velX: number;
  accelX: number;
  bankAngle: number;
  crestBoost: number;
  halfWidth: number;
}

interface WhipPulse {
  active: boolean;
  z: number;
  direction: number;
  amplitude: number;
  age: number;
}

const SLICE_COUNT = 104;
const Z_START = 28;
const Z_END = -210;
const ROAD_HALF_WIDTH = 7.4;
const DECK_THICKNESS = 1.15;
const ARCH_COUNT = 14;
const ARCH_SPACING = 18;

export class BendingRoad {
  readonly group = new THREE.Group();
  readonly halfWidth = ROAD_HALF_WIDTH;
  readonly zStart = Z_START;
  readonly zEnd = Z_END;

  private readonly sliceZ = new Float32Array(SLICE_COUNT);
  private readonly centerX = new Float32Array(SLICE_COUNT);
  private readonly prevCenterX = new Float32Array(SLICE_COUNT);
  private readonly velX = new Float32Array(SLICE_COUNT);
  private readonly prevVelX = new Float32Array(SLICE_COUNT);
  private readonly accelX = new Float32Array(SLICE_COUNT);
  private readonly elevY = new Float32Array(SLICE_COUNT);
  private readonly crestBoost = new Float32Array(SLICE_COUNT);
  private readonly bankAngle = new Float32Array(SLICE_COUNT);
  private readonly curvature = new Float32Array(SLICE_COUNT);
  private readonly waveLine = new Float32Array(SLICE_COUNT);

  // Player bend spring state
  private bendPos = 0;
  private bendVel = 0;
  private prevBendInput = 0;
  private whipEnergy = 0;
  private roadSpeed = 52;
  private scrollDistance = 0;

  // Active whip-snap pulses traveling forward down the road
  private readonly pulses: WhipPulse[] = Array.from({ length: 4 }, () => ({
    active: false,
    z: 0,
    direction: 1,
    amplitude: 0,
    age: 0,
  }));

  // 3D Meshes & Buffers
  private readonly textures: RoadTextureSuite;
  private readonly deckGeo: THREE.BufferGeometry;
  private readonly deckPosAttr: THREE.BufferAttribute;
  private readonly deckNormAttr: THREE.BufferAttribute;
  private readonly deckMesh: THREE.Mesh;

  private readonly hullGeo: THREE.BufferGeometry;
  private readonly hullPosAttr: THREE.BufferAttribute;
  private readonly hullMesh: THREE.Mesh;

  private readonly railLeftGeo: THREE.BufferGeometry;
  private readonly railRightGeo: THREE.BufferGeometry;
  private readonly railLeftPos: THREE.BufferAttribute;
  private readonly railRightPos: THREE.BufferAttribute;
  private readonly railLeftColor: THREE.BufferAttribute;
  private readonly railRightColor: THREE.BufferAttribute;

  private readonly pulseMesh: THREE.Mesh;
  private readonly pulseMaterial: THREE.ShaderMaterial;

  // Instanced passing speed beacons / viaduct pylons
  private readonly beaconMesh: THREE.InstancedMesh;
  private readonly beaconGlowMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  constructor() {
    this.group.name = 'BendingRoadGroup';

    for (let i = 0; i < SLICE_COUNT; i += 1) {
      const t = i / (SLICE_COUNT - 1);
      this.sliceZ[i] = Z_START + (Z_END - Z_START) * t;
    }

    this.textures = createAsphaltTextures();
    this.textures.map.repeat.set(1, 13.5);
    this.textures.roughnessMap.repeat.set(1, 13.5);
    this.textures.bumpMap.repeat.set(1, 13.5);

    // 1. Top Asphalt Deck Ribbon (2 vertices per slice: left & right edge)
    const deckVerts = new Float32Array(SLICE_COUNT * 2 * 3);
    const deckNorms = new Float32Array(SLICE_COUNT * 2 * 3);
    const deckUvs = new Float32Array(SLICE_COUNT * 2 * 2);
    const deckIndices: number[] = [];

    for (let i = 0; i < SLICE_COUNT; i += 1) {
      const t = i / (SLICE_COUNT - 1);
      deckUvs[i * 4 + 0] = 0;
      deckUvs[i * 4 + 1] = t;
      deckUvs[i * 4 + 2] = 1;
      deckUvs[i * 4 + 3] = t;

      if (i < SLICE_COUNT - 1) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        deckIndices.push(a, b, c, b, d, c);
      }
    }

    this.deckGeo = new THREE.BufferGeometry();
    this.deckPosAttr = new THREE.BufferAttribute(deckVerts, 3);
    this.deckPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.deckNormAttr = new THREE.BufferAttribute(deckNorms, 3);
    this.deckNormAttr.setUsage(THREE.DynamicDrawUsage);
    this.deckGeo.setAttribute('position', this.deckPosAttr);
    this.deckGeo.setAttribute('normal', this.deckNormAttr);
    this.deckGeo.setAttribute('uv', new THREE.BufferAttribute(deckUvs, 2));
    this.deckGeo.setIndex(deckIndices);

    const deckMat = new THREE.MeshStandardMaterial({
      map: this.textures.map,
      roughnessMap: this.textures.roughnessMap,
      bumpMap: this.textures.bumpMap,
      bumpScale: 0.08,
      roughness: 0.72,
      metalness: 0.08,
    });
    this.deckMesh = new THREE.Mesh(this.deckGeo, deckMat);
    this.deckMesh.receiveShadow = true;
    this.deckMesh.castShadow = false;
    this.deckMesh.frustumCulled = false;
    this.group.add(this.deckMesh);

    // 2. Sculpted Concrete & Steel Underside Hull (4 cross-section points per slice)
    // Left top edge -> Left tapered underside -> Right tapered underside -> Right top edge
    const hullVerts = new Float32Array(SLICE_COUNT * 4 * 3);
    const hullIndices: number[] = [];
    for (let i = 0; i < SLICE_COUNT - 1; i += 1) {
      const r0 = i * 4;
      const r1 = (i + 1) * 4;
      // Left outer fascia (0 -> 1)
      hullIndices.push(r0 + 0, r1 + 0, r0 + 1, r0 + 1, r1 + 0, r1 + 1);
      // Bottom girder belly (1 -> 2)
      hullIndices.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
      // Right outer fascia (2 -> 3)
      hullIndices.push(r0 + 2, r1 + 2, r0 + 3, r0 + 3, r1 + 2, r1 + 3);
    }

    this.hullGeo = new THREE.BufferGeometry();
    this.hullPosAttr = new THREE.BufferAttribute(hullVerts, 3);
    this.hullPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.hullGeo.setAttribute('position', this.hullPosAttr);
    this.hullGeo.setIndex(hullIndices);

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x3b414c,
      roughness: 0.62,
      metalness: 0.34,
    });
    this.hullMesh = new THREE.Mesh(this.hullGeo, hullMat);
    this.hullMesh.castShadow = true;
    this.hullMesh.receiveShadow = true;
    this.hullMesh.frustumCulled = false;
    this.group.add(this.hullMesh);

    // 3. Glowing Edge Tension Energy Rails (left & right ribbons with vertex colors)
    const makeRail = () => {
      const verts = new Float32Array(SLICE_COUNT * 2 * 3);
      const colors = new Float32Array(SLICE_COUNT * 2 * 3);
      const indices: number[] = [];
      for (let i = 0; i < SLICE_COUNT - 1; i += 1) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        indices.push(a, b, c, b, d, c);
      }
      const geo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(verts, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const colAttr = new THREE.BufferAttribute(colors, 3);
      colAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('color', colAttr);
      geo.setIndex(indices);
      return { geo, posAttr, colAttr };
    };

    const leftRail = makeRail();
    const rightRail = makeRail();
    this.railLeftGeo = leftRail.geo;
    this.railRightGeo = rightRail.geo;
    this.railLeftPos = leftRail.posAttr;
    this.railRightPos = rightRail.posAttr;
    this.railLeftColor = leftRail.colAttr;
    this.railRightColor = rightRail.colAttr;

    const railMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const leftRailMesh = new THREE.Mesh(this.railLeftGeo, railMat);
    const rightRailMesh = new THREE.Mesh(this.railRightGeo, railMat);
    leftRailMesh.frustumCulled = false;
    rightRailMesh.frustumCulled = false;
    this.group.add(leftRailMesh, rightRailMesh);

    // 4. Whip-Snap Traveling Energy Wave Overlay
    this.pulseMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uWaveZ: { value: 999 },
        uIntensity: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vWorldZ;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldZ = wp.z;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uWaveZ;
        uniform float uIntensity;
        uniform float uTime;
        varying vec2 vUv;
        varying float vWorldZ;
        void main() {
          float dist = abs(vWorldZ - uWaveZ);
          float band = exp(-dist * dist * 0.014);
          float edgeMask = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
          float chevron = 0.65 + 0.35 * sin((vWorldZ * 0.45 + abs(vUv.x - 0.5) * 9.0) + uTime * 14.0);
          float alpha = band * uIntensity * (0.45 + 0.55 * chevron) * (0.4 + 0.6 * edgeMask);
          if (alpha < 0.01) discard;
          vec3 col = mix(vec3(1.5, 0.52, 0.12), vec3(2.4, 1.85, 0.72), band);
          gl_FragColor = vec4(col, alpha * 0.82);
        }
      `,
    });
    this.pulseMesh = new THREE.Mesh(this.deckGeo, this.pulseMaterial);
    this.pulseMesh.position.y = 0.05;
    this.pulseMesh.frustumCulled = false;
    this.group.add(this.pulseMesh);

    // 5. Passing Roadside Speed Pylons / Light Markers (2 per arch = ARCH_COUNT * 2)
    const pylonGeo = new THREE.BoxGeometry(0.38, 2.35, 0.55);
    pylonGeo.translate(0, 1.15, 0);
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x2a313e,
      roughness: 0.45,
      metalness: 0.65,
    });
    this.beaconMesh = new THREE.InstancedMesh(pylonGeo, pylonMat, ARCH_COUNT * 2);
    this.beaconMesh.castShadow = true;
    this.beaconMesh.frustumCulled = false;

    const lampGeo = new THREE.BoxGeometry(0.18, 0.88, 0.24);
    lampGeo.translate(0, 1.78, 0);
    const lampMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.85, 1.12, 0.42),
      toneMapped: false,
    });
    this.beaconGlowMesh = new THREE.InstancedMesh(lampGeo, lampMat, ARCH_COUNT * 2);
    this.beaconGlowMesh.frustumCulled = false;

    this.group.add(this.beaconMesh, this.beaconGlowMesh);

    this.rebuildGeometry();
  }

  reset(): void {
    this.bendPos = 0;
    this.bendVel = 0;
    this.prevBendInput = 0;
    this.whipEnergy = 0;
    this.roadSpeed = 52;
    this.scrollDistance = 0;
    this.centerX.fill(0);
    this.prevCenterX.fill(0);
    this.velX.fill(0);
    this.prevVelX.fill(0);
    this.accelX.fill(0);
    this.elevY.fill(0);
    this.crestBoost.fill(0);
    this.bankAngle.fill(0);
    this.curvature.fill(0);
    this.waveLine.fill(0);
    for (const p of this.pulses) {
      p.active = false;
      p.age = 0;
    }
    this.pulseMaterial.uniforms.uIntensity.value = 0;
    this.rebuildGeometry();
  }

  triggerWhipSnap(preferredDirection: number): void {
    const dir =
      Math.abs(preferredDirection) > 0.15
        ? Math.sign(preferredDirection)
        : Math.abs(this.bendVel) > 0.25
          ? Math.sign(this.bendVel)
          : this.bendPos >= 0
            ? -1
            : 1;

    // Kick the primary bend velocity in the snap direction for immediate visceral snap!
    this.bendVel += dir * 6.4;
    this.whipEnergy = Math.min(1.5, this.whipEnergy + 1.15);

    const slot = this.pulses.find((p) => !p.active) ?? this.pulses[0];
    slot.active = true;
    slot.z = 8;
    slot.direction = dir;
    slot.amplitude = 7.8;
    slot.age = 0;
  }

  getBendNormalized(): number {
    return Math.max(-1, Math.min(1, this.bendPos));
  }

  getWhipEnergy(): number {
    return this.whipEnergy;
  }

  getRoadSpeed(): number {
    return this.roadSpeed;
  }

  getScrollDistance(): number {
    return this.scrollDistance;
  }

  update(dt: number, elapsed: number, bendInput: number, paceDelta: number): void {
    // Dynamic road speed (faster when surging or mid-whip!)
    const targetSpeed = 54 + paceDelta * 14 + Math.min(10, this.whipEnergy * 7);
    this.roadSpeed += (targetSpeed - this.roadSpeed) * Math.min(1, dt * 4.5);
    this.scrollDistance += this.roadSpeed * dt;

    // Scroll asphalt UV seamlessly
    const uvScroll = (this.scrollDistance * 0.056) % 1;
    this.textures.map.offset.y = -uvScroll;
    this.textures.roughnessMap.offset.y = -uvScroll;
    this.textures.bumpMap.offset.y = -uvScroll;

    // Spring-damper for responsive, weighty road bending
    const stiffness = 36;
    const damping = 7.4;
    const clampedInput = Math.max(-1, Math.min(1, bendInput));
    const force = (clampedInput - this.bendPos) * stiffness - this.bendVel * damping;
    this.bendVel += force * dt;
    this.bendPos = Math.max(-1.25, Math.min(1.25, this.bendPos + this.bendVel * dt));

    // Detect rapid direction reversal -> amplify whip energy!
    const inputDelta = Math.abs(clampedInput - this.prevBendInput);
    this.prevBendInput = clampedInput;
    const velocityMag = Math.abs(this.bendVel);
    this.whipEnergy = Math.max(
      0,
      Math.min(1.6, this.whipEnergy * Math.exp(-dt * 2.1) + velocityMag * dt * 0.42 + inputDelta * 0.16),
    );

    // Propagate lateral whip wave forward down the slice array
    // Shift waveLine forward proportional to propagation speed
    const propSlices = (96 * dt) / ((Z_START - Z_END) / (SLICE_COUNT - 1));
    const shiftFrac = Math.min(0.95, propSlices);
    for (let i = SLICE_COUNT - 1; i >= 1; i -= 1) {
      const advected = this.waveLine[i] * (1 - shiftFrac) + this.waveLine[i - 1] * shiftFrac;
      this.waveLine[i] = advected * (1 - dt * 0.72);
    }
    // Inject wave source near the foreground
    const waveInject = this.bendVel * 1.12;
    this.waveLine[0] = waveInject * 0.35;
    this.waveLine[1] = waveInject * 0.7;
    this.waveLine[2] = waveInject;

    // Update traveling Whip-Snap seismic pulses
    let strongestPulseZ = 999;
    let strongestPulseAmp = 0;
    for (const p of this.pulses) {
      if (!p.active) continue;
      p.age += dt;
      p.z -= 118 * dt;
      p.amplitude *= Math.exp(-dt * 0.85);
      if (p.z < Z_END - 20 || p.amplitude < 0.25) {
        p.active = false;
      } else if (p.amplitude > strongestPulseAmp) {
        strongestPulseAmp = p.amplitude;
        strongestPulseZ = p.z;
      }
    }

    this.pulseMaterial.uniforms.uWaveZ.value = strongestPulseZ;
    this.pulseMaterial.uniforms.uIntensity.value = Math.min(1, strongestPulseAmp / 5.5);
    this.pulseMaterial.uniforms.uTime.value = elapsed;

    // Evaluate spline positions, banking, velocities, and accelerations
    const invDt = 1 / Math.max(0.001, dt);
    for (let i = 0; i < SLICE_COUNT; i += 1) {
      this.prevCenterX[i] = this.centerX[i];
      this.prevVelX[i] = this.velX[i];

      const z = this.sliceZ[i];
      // Action envelope: anchored smoothly behind camera (z >= 10), ramps dramatically ahead
      const forwardDist = Math.max(0, 12 - z);
      const s = Math.min(1, forwardDist / 138);
      const actionWeight = Math.min(1, forwardDist / 26);

      // 1. Primary sweeping arc controlled by player bend
      const curveX = this.bendPos * 36.0 * Math.pow(s, 1.55);

      // 2. Dynamic S-whip wave propagating through the pack
      const waveAmp = actionWeight * (1 - 0.25 * s);
      const whipOffset = this.waveLine[i] * 2.45 * waveAmp;

      // 3. Subtle organic canyon undulation + active Whip-Snap S-ripple
      let pulseOffsetX = 0;
      let pulseCrestY = 0;
      let crestVal = 0;
      for (const p of this.pulses) {
        if (!p.active) continue;
        const dz = z - p.z;
        const env = Math.exp(-(dz * dz) * 0.0042);
        // S-curve lateral snap wave!
        pulseOffsetX += p.direction * p.amplitude * Math.sin(dz * 0.14) * env;
        // Vertical traction-breaking bump crest!
        pulseCrestY += p.amplitude * 0.24 * env;
        crestVal = Math.max(crestVal, env * Math.min(1, p.amplitude / 5.5));
      }

      const ambientRollY = Math.sin(z * 0.035 - this.scrollDistance * 0.045) * 0.45 * actionWeight;

      const x = curveX + whipOffset + pulseOffsetX;
      this.centerX[i] = x;
      this.elevY[i] = ambientRollY + pulseCrestY;
      this.crestBoost[i] = crestVal;

      const vx = (x - this.prevCenterX[i]) * invDt;
      this.velX[i] = this.velX[i] * 0.52 + vx * 0.48;
      const ax = (this.velX[i] - this.prevVelX[i]) * invDt;
      this.accelX[i] = this.accelX[i] * 0.72 + Math.max(-78, Math.min(78, ax)) * 0.28;
    }

    // Compute curvature & banking per slice
    const dzStep = Math.abs((Z_END - Z_START) / (SLICE_COUNT - 1));
    const invDz2 = 1 / (dzStep * dzStep);
    for (let i = 0; i < SLICE_COUNT; i += 1) {
      const iPrev = Math.max(0, i - 1);
      const iNext = Math.min(SLICE_COUNT - 1, i + 1);
      const d2x = (this.centerX[iNext] - 2 * this.centerX[i] + this.centerX[iPrev]) * invDz2;
      this.curvature[i] = d2x;
      // Dramatic visual banking tilt proportional to local bend + whip velocity
      const targetBank = Math.max(-0.24, Math.min(0.24, d2x * 16 + this.velX[i] * 0.0042));
      this.bankAngle[i] += (targetBank - this.bankAngle[i]) * Math.min(1, dt * 10);
    }

    this.rebuildGeometry();
    this.updateBeacons();
  }

  sampleAtZ(z: number, out: RoadSample): RoadSample {
    const tRaw = (z - Z_START) / (Z_END - Z_START);
    const t = Math.max(0, Math.min(1, tRaw));
    const fIdx = t * (SLICE_COUNT - 1);
    const i0 = Math.min(SLICE_COUNT - 2, Math.floor(fIdx));
    const i1 = i0 + 1;
    const frac = fIdx - i0;

    const cx = this.centerX[i0] + (this.centerX[i1] - this.centerX[i0]) * frac;
    const y = this.elevY[i0] + (this.elevY[i1] - this.elevY[i0]) * frac;
    const dz = this.sliceZ[i1] - this.sliceZ[i0];
    const tangentX = (this.centerX[i1] - this.centerX[i0]) / dz;

    out.centerX = cx;
    out.y = y;
    out.tangentX = tangentX;
    out.curvature = this.curvature[i0] + (this.curvature[i1] - this.curvature[i0]) * frac;
    out.velX = this.velX[i0] + (this.velX[i1] - this.velX[i0]) * frac;
    out.accelX = this.accelX[i0] + (this.accelX[i1] - this.accelX[i0]) * frac;
    out.bankAngle = this.bankAngle[i0] + (this.bankAngle[i1] - this.bankAngle[i0]) * frac;
    out.crestBoost = this.crestBoost[i0] + (this.crestBoost[i1] - this.crestBoost[i0]) * frac;
    out.halfWidth = ROAD_HALF_WIDTH;
    return out;
  }

  private rebuildGeometry(): void {
    const deckArr = this.deckPosAttr.array as Float32Array;
    const normArr = this.deckNormAttr.array as Float32Array;
    const hullArr = this.hullPosAttr.array as Float32Array;
    const railLArr = this.railLeftPos.array as Float32Array;
    const railRArr = this.railRightPos.array as Float32Array;
    const colLArr = this.railLeftColor.array as Float32Array;
    const colRArr = this.railRightColor.array as Float32Array;

    const hw = ROAD_HALF_WIDTH;
    const railInner = hw + 0.04;
    const railOuter = hw + 0.42;

    for (let i = 0; i < SLICE_COUNT; i += 1) {
      const cx = this.centerX[i];
      const cy = this.elevY[i];
      const z = this.sliceZ[i];
      const bank = this.bankAngle[i];
      const cosB = Math.cos(bank);
      const sinB = Math.sin(bank);

      // Left & right deck edges rotated by bank
      const lx = cx - hw * cosB;
      const ly = cy - hw * sinB;
      const rx = cx + hw * cosB;
      const ry = cy + hw * sinB;

      const dBase = i * 6;
      deckArr[dBase + 0] = lx;
      deckArr[dBase + 1] = ly;
      deckArr[dBase + 2] = z;
      deckArr[dBase + 3] = rx;
      deckArr[dBase + 4] = ry;
      deckArr[dBase + 5] = z;

      const nx = -sinB;
      const ny = cosB;
      normArr[dBase + 0] = nx;
      normArr[dBase + 1] = ny;
      normArr[dBase + 2] = 0;
      normArr[dBase + 3] = nx;
      normArr[dBase + 4] = ny;
      normArr[dBase + 5] = 0;

      // Sculpted underside hull (4 pts per slice)
      const hBase = i * 12;
      const botHw = hw * 0.72;
      const dropX = sinB * DECK_THICKNESS;
      const dropY = -cosB * DECK_THICKNESS;

      // 0: Left top
      hullArr[hBase + 0] = lx - 0.25 * cosB;
      hullArr[hBase + 1] = ly - 0.25 * sinB - 0.04;
      hullArr[hBase + 2] = z;
      // 1: Left bottom
      hullArr[hBase + 3] = cx - botHw * cosB + dropX;
      hullArr[hBase + 4] = cy - botHw * sinB + dropY;
      hullArr[hBase + 5] = z;
      // 2: Right bottom
      hullArr[hBase + 6] = cx + botHw * cosB + dropX;
      hullArr[hBase + 7] = cy + botHw * sinB + dropY;
      hullArr[hBase + 8] = z;
      // 3: Right top
      hullArr[hBase + 9] = rx + 0.25 * cosB;
      hullArr[hBase + 10] = ry + 0.25 * sinB - 0.04;
      hullArr[hBase + 11] = z;

      // Edge tension energy rails (bright HDR amber-orange on outer bend edge, cyan calm)
      const rBase = i * 6;
      railLArr[rBase + 0] = cx - railOuter * cosB;
      railLArr[rBase + 1] = cy - railOuter * sinB + 0.16;
      railLArr[rBase + 2] = z;
      railLArr[rBase + 3] = cx - railInner * cosB;
      railLArr[rBase + 4] = cy - railInner * sinB + 0.12;
      railLArr[rBase + 5] = z;

      railRArr[rBase + 0] = cx + railInner * cosB;
      railRArr[rBase + 1] = cy + railInner * sinB + 0.12;
      railRArr[rBase + 2] = z;
      railRArr[rBase + 3] = cx + railOuter * cosB;
      railRArr[rBase + 4] = cy + railOuter * sinB + 0.16;
      railRArr[rBase + 5] = z;

      const tension = Math.min(1, Math.abs(this.curvature[i]) * 115 + Math.abs(this.velX[i]) * 0.025 + this.crestBoost[i] * 0.95);
      const leftHot = Math.min(1, tension * (this.velX[i] > 0 || this.curvature[i] > 0 ? 1.25 : 0.55));
      const rightHot = Math.min(1, tension * (this.velX[i] < 0 || this.curvature[i] < 0 ? 1.25 : 0.55));

      const lr = 0.16 + leftHot * 1.48;
      const lg = 0.62 + leftHot * 0.36;
      const lb = 0.88 - leftHot * 0.65;

      const rr = 0.16 + rightHot * 1.48;
      const rg = 0.62 + rightHot * 0.36;
      const rb = 0.88 - rightHot * 0.65;

      for (let v = 0; v < 2; v += 1) {
        colLArr[rBase + v * 3 + 0] = lr;
        colLArr[rBase + v * 3 + 1] = lg;
        colLArr[rBase + v * 3 + 2] = lb;

        colRArr[rBase + v * 3 + 0] = rr;
        colRArr[rBase + v * 3 + 1] = rg;
        colRArr[rBase + v * 3 + 2] = rb;
      }
    }

    this.deckPosAttr.needsUpdate = true;
    this.deckNormAttr.needsUpdate = true;
    this.hullPosAttr.needsUpdate = true;
    this.hullGeo.computeVertexNormals();
    this.railLeftPos.needsUpdate = true;
    this.railRightPos.needsUpdate = true;
    this.railLeftColor.needsUpdate = true;
    this.railRightColor.needsUpdate = true;
  }

  private updateBeacons(): void {
    const totalSpan = ARCH_COUNT * ARCH_SPACING;
    const scrollMod = this.scrollDistance % ARCH_SPACING;
    const sample: RoadSample = {
      centerX: 0,
      y: 0,
      tangentX: 0,
      curvature: 0,
      velX: 0,
      accelX: 0,
      bankAngle: 0,
      crestBoost: 0,
      halfWidth: ROAD_HALF_WIDTH,
    };

    let idx = 0;
    for (let i = 0; i < ARCH_COUNT; i += 1) {
      const z = Z_START - 8 - i * ARCH_SPACING + scrollMod;
      if (z < Z_END + 6 || z > Z_START + 4) {
        // Place safely off-range
      }
      const clampedZ = Math.max(Z_END + 2, Math.min(Z_START - 2, z));
      this.sampleAtZ(clampedZ, sample);
      const yaw = Math.atan2(-sample.tangentX, 1);
      const offset = ROAD_HALF_WIDTH + 0.58;
      const cosB = Math.cos(sample.bankAngle);
      const sinB = Math.sin(sample.bankAngle);
      const scaleFade = z > Z_START - 2 || z < Z_END + 10 ? 0.001 : 1;

      for (const side of [-1, 1]) {
        this.dummy.position.set(
          sample.centerX + side * offset * cosB,
          sample.y + side * offset * sinB - 0.15,
          clampedZ,
        );
        this.dummy.rotation.set(0, yaw, sample.bankAngle);
        this.dummy.scale.setScalar(scaleFade);
        this.dummy.updateMatrix();
        this.beaconMesh.setMatrixAt(idx, this.dummy.matrix);
        this.beaconGlowMesh.setMatrixAt(idx, this.dummy.matrix);
        idx += 1;
      }
    }
    void totalSpan;
    this.beaconMesh.instanceMatrix.needsUpdate = true;
    this.beaconGlowMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.textures.map.dispose();
    this.textures.roughnessMap.dispose();
    this.textures.bumpMap.dispose();
    this.deckGeo.dispose();
    this.hullGeo.dispose();
    this.railLeftGeo.dispose();
    this.railRightGeo.dispose();
    this.pulseMaterial.dispose();
    this.beaconMesh.geometry.dispose();
    (this.beaconMesh.material as THREE.Material).dispose();
    this.beaconGlowMesh.geometry.dispose();
    (this.beaconGlowMesh.material as THREE.Material).dispose();
  }
}

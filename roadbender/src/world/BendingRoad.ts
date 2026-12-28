import * as THREE from 'three';
import { createAsphaltTextures, RoadTextureSuite } from '../utils/textures';

export interface RoadSample {
  centerX: number;
  y: number;
  /** dx/dz as z increases toward the road head (+Z) */
  tangentX: number;
  /** dy/dz as z increases toward the road head (+Z) */
  slopeY: number;
  /** d2x/dz2 lateral curvature along the road */
  curvature: number;
  /** d2y/dz2 vertical crest curvature (negative = convex jump crest!) */
  crestCurvature: number;
  bankAngle: number;
  halfWidth: number;
  vergeHalfWidth: number;
}

const SLICE_COUNT = 124;
const SLICE_DZ = 2.0;
const Z_HEAD = 10;
const ROAD_HALF_WIDTH = 7.4;
const VERGE_EXTRA = 1.65;
const CLIFF_DROP = 6.5;
const ARCH_COUNT = 14;
const ARCH_SPACING = 18;

/**
 * True 3D Extruded Highway (inspired by "You Are The Road"):
 * The player steers the LEADING HEAD at z = +Z_HEAD left/right (curves) and
 * up/down (hills, climbs, steep plunge drops). Every curve and hill you sculpt
 * extrudes smoothly backward down the road (-Z) with zero numerical diffusion,
 * while the oncoming pack of vehicles chases forward (+Z) directly toward you!
 */
export class BendingRoad {
  readonly group = new THREE.Group();
  readonly halfWidth = ROAD_HALF_WIDTH;
  readonly vergeHalfWidth = ROAD_HALF_WIDTH + VERGE_EXTRA;
  readonly zHead = Z_HEAD;
  readonly zTail = Z_HEAD - (SLICE_COUNT - 1) * SLICE_DZ;

  // Exact extruded spline history (index 0 = head, index SLICE_COUNT-1 = far tail)
  private readonly nodeX = new Float32Array(SLICE_COUNT);
  private readonly nodeY = new Float32Array(SLICE_COUNT);
  private readonly nodeBank = new Float32Array(SLICE_COUNT);

  // Leading road head kinematic state
  private headX = 0;
  private headY = 2;
  private headVx = 0;
  private headVy = 0;
  private headBank = 0;
  private subOffset = 0;

  private roadSpeed = 42;
  private scrollDistance = 0;
  private steerNormX = 0;
  private steerNormY = 0;
  private curveIntensity = 0;

  // 3D Meshes & Dynamic Buffers
  private readonly textures: RoadTextureSuite;
  private readonly deckGeo: THREE.BufferGeometry;
  private readonly deckPosAttr: THREE.BufferAttribute;
  private readonly deckNormAttr: THREE.BufferAttribute;

  private readonly terrainGeo: THREE.BufferGeometry;
  private readonly terrainPosAttr: THREE.BufferAttribute;

  private readonly railLeftGeo: THREE.BufferGeometry;
  private readonly railRightGeo: THREE.BufferGeometry;
  private readonly railLeftPos: THREE.BufferAttribute;
  private readonly railRightPos: THREE.BufferAttribute;
  private readonly railLeftColor: THREE.BufferAttribute;
  private readonly railRightColor: THREE.BufferAttribute;

  // Instanced roadside distance beacons moving smoothly along the extruded ribbon
  private readonly beaconMesh: THREE.InstancedMesh;
  private readonly beaconGlowMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  constructor() {
    this.group.name = 'ExtrudedRoadGroup';

    this.textures = createAsphaltTextures();
    this.textures.map.repeat.set(1, 14.5);
    this.textures.roughnessMap.repeat.set(1, 14.5);
    this.textures.bumpMap.repeat.set(1, 14.5);

    // 1. Top Asphalt Deck Ribbon (2 vertices per slice: left & right curb edge)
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
    const deckMesh = new THREE.Mesh(this.deckGeo, deckMat);
    deckMesh.receiveShadow = true;
    deckMesh.frustumCulled = false;
    this.group.add(deckMesh);

    // 2. Sculpted Elevated Verge & Cliff Sidewall Ribbon (6 cross-section pts per slice!)
    //    0: Left cliff bottom, 1: Left outer shoulder lip, 2: Left curb edge
    //    3: Right curb edge,   4: Right outer shoulder lip, 5: Right cliff bottom
    const terrainVerts = new Float32Array(SLICE_COUNT * 6 * 3);
    const terrainColors = new Float32Array(SLICE_COUNT * 6 * 3);
    const terrainIndices: number[] = [];

    const cliffCol = new THREE.Color(0x5d3b2c);
    const vergeCol = new THREE.Color(0x526e3c);
    const curbTrimCol = new THREE.Color(0x3a4733);

    for (let i = 0; i < SLICE_COUNT; i += 1) {
      const cBase = i * 18;
      const cols = [cliffCol, vergeCol, curbTrimCol, curbTrimCol, vergeCol, cliffCol];
      for (let k = 0; k < 6; k += 1) {
        terrainColors[cBase + k * 3 + 0] = cols[k].r;
        terrainColors[cBase + k * 3 + 1] = cols[k].g;
        terrainColors[cBase + k * 3 + 2] = cols[k].b;
      }

      if (i < SLICE_COUNT - 1) {
        const r0 = i * 6;
        const r1 = (i + 1) * 6;
        // Left cliff wall (0->1) & left grassy verge (1->2)
        terrainIndices.push(r0 + 0, r0 + 1, r1 + 0, r0 + 1, r1 + 1, r1 + 0);
        terrainIndices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
        // Right grassy verge (3->4) & right cliff wall (4->5)
        terrainIndices.push(r0 + 3, r0 + 4, r1 + 3, r0 + 4, r1 + 4, r1 + 3);
        terrainIndices.push(r0 + 4, r0 + 5, r1 + 4, r0 + 5, r1 + 5, r1 + 4);
        // Underside belly closing bottom (5->0)
        terrainIndices.push(r0 + 5, r0 + 0, r1 + 5, r0 + 0, r1 + 0, r1 + 5);
      }
    }

    this.terrainGeo = new THREE.BufferGeometry();
    this.terrainPosAttr = new THREE.BufferAttribute(terrainVerts, 3);
    this.terrainPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.terrainGeo.setAttribute('position', this.terrainPosAttr);
    this.terrainGeo.setAttribute('color', new THREE.BufferAttribute(terrainColors, 3));
    this.terrainGeo.setIndex(terrainIndices);

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const terrainMesh = new THREE.Mesh(this.terrainGeo, terrainMat);
    terrainMesh.castShadow = true;
    terrainMesh.receiveShadow = true;
    terrainMesh.frustumCulled = false;
    this.group.add(terrainMesh);

    // 3. Luminous Edge Warning Trim Strips along outer cliff lip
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

    // 4. Roadside Chevron Guide Posts attached along the extruded cliff edges
    const pylonGeo = new THREE.BoxGeometry(0.28, 1.55, 0.36);
    pylonGeo.translate(0, 0.72, 0);
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x262d38,
      roughness: 0.48,
      metalness: 0.58,
    });
    this.beaconMesh = new THREE.InstancedMesh(pylonGeo, pylonMat, ARCH_COUNT * 2);
    this.beaconMesh.castShadow = true;
    this.beaconMesh.frustumCulled = false;

    const lampGeo = new THREE.BoxGeometry(0.16, 0.46, 0.22);
    lampGeo.translate(0, 1.24, 0);
    const lampMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.75, 1.05, 0.36),
      toneMapped: false,
    });
    this.beaconGlowMesh = new THREE.InstancedMesh(lampGeo, lampMat, ARCH_COUNT * 2);
    this.beaconGlowMesh.frustumCulled = false;

    this.group.add(this.beaconMesh, this.beaconGlowMesh);

    this.reset();
  }

  reset(): void {
    this.headX = 0;
    this.headY = 2.0;
    this.headVx = 0;
    this.headVy = 0;
    this.headBank = 0;
    this.subOffset = 0;
    this.roadSpeed = 42;
    this.scrollDistance = 0;
    this.steerNormX = 0;
    this.steerNormY = 0;
    this.curveIntensity = 0;

    // Initialize a gentle scenic straight highway leading toward the head
    for (let i = 0; i < SLICE_COUNT; i += 1) {
      this.nodeX[i] = 0;
      this.nodeY[i] = 2.0;
      this.nodeBank[i] = 0;
    }
    this.rebuildGeometry();
    this.updateBeacons();
  }

  getHeadX(): number {
    return this.headX;
  }

  getHeadY(): number {
    return this.headY;
  }

  getHeadBank(): number {
    return this.headBank;
  }

  getSteerX(): number {
    return this.steerNormX;
  }

  getSteerY(): number {
    return this.steerNormY;
  }

  getCurveIntensity(): number {
    return this.curveIntensity;
  }

  getRoadSpeed(): number {
    return this.roadSpeed;
  }

  getScrollDistance(): number {
    return this.scrollDistance;
  }

  update(dt: number, steerX: number, steerY: number, isSlowing: boolean): void {
    const sx = Math.max(-1, Math.min(1, steerX));
    const sy = Math.max(-1, Math.min(1, steerY));
    this.steerNormX += (sx - this.steerNormX) * Math.min(1, dt * 11);
    this.steerNormY += (sy - this.steerNormY) * Math.min(1, dt * 11);

    // Dynamic road speed (Slow down with Shift so chasing pack surges right up to the front!)
    const targetSpeed = isSlowing ? 26 : 44;
    this.roadSpeed += (targetSpeed - this.roadSpeed) * Math.min(1, dt * 5.0);
    const advance = this.roadSpeed * dt;
    this.scrollDistance += advance;

    // Scroll asphalt UV backward as road extrudes forward at head!
    const uvScroll = (this.scrollDistance * 0.056) % 1;
    this.textures.map.offset.y = uvScroll;
    this.textures.roughnessMap.offset.y = uvScroll;
    this.textures.bumpMap.offset.y = uvScroll;

    // Steer the LEADING HEAD of the road in 2D (Left/Right curves + Up/Down hills & plunges!)
    // Note: Camera looks from +Z toward -Z, so screen-Right is -X in world space!
    // We handle that sign cleanly here: steerX = +1 (Right on screen) moves headX toward -X!
    const maxTurnRate = 34.0;
    const maxClimbRate = 22.0;

    // Soft elastic canyon walls at |headX| > 46 so you stay inside the scenic canyon corridor
    const wallPushX =
      Math.abs(this.headX) > 42
        ? -Math.sign(this.headX) * (Math.abs(this.headX) - 42) * 3.8
        : 0;
    const targetVx = -sx * maxTurnRate + wallPushX;
    this.headVx += (targetVx - this.headVx) * Math.min(1, dt * 8.5);
    this.headX += this.headVx * dt;
    this.headX = Math.max(-56, Math.min(56, this.headX));

    // Elevation control (hills up to y = +22, sheer drops down to y = -5)
    let targetVy = sy * maxClimbRate;
    if (this.headY > 19 && targetVy > 0) targetVy *= Math.max(0, (23 - this.headY) / 4);
    if (this.headY < -2 && targetVy < 0) targetVy *= Math.max(0, (this.headY + 6) / 4);
    // Gentle drift toward neutral height when player isn't actively pitching up/down
    if (Math.abs(sy) < 0.08) {
      targetVy = (3.5 - this.headY) * 0.45;
    }
    this.headVy += (targetVy - this.headVy) * Math.min(1, dt * 8.5);
    this.headY = Math.max(-6.5, Math.min(23.5, this.headY + this.headVy * dt));

    // Banking tilts naturally into the curve
    const targetBank = Math.max(-0.26, Math.min(0.26, -this.headVx * 0.0046));
    this.headBank += (targetBank - this.headBank) * Math.min(1, dt * 7.5);

    this.curveIntensity = Math.min(
      1.5,
      Math.abs(this.headVx) / maxTurnRate + Math.abs(this.headVy) / (maxClimbRate * 1.4),
    );

    // Exact diffusion-free ring shift extrusion
    this.subOffset += advance;
    while (this.subOffset >= SLICE_DZ) {
      for (let i = SLICE_COUNT - 1; i >= 1; i -= 1) {
        this.nodeX[i] = this.nodeX[i - 1];
        this.nodeY[i] = this.nodeY[i - 1];
        this.nodeBank[i] = this.nodeBank[i - 1];
      }
      this.nodeX[0] = this.headX;
      this.nodeY[0] = this.headY;
      this.nodeBank[0] = this.headBank;
      this.subOffset -= SLICE_DZ;
    }

    this.rebuildGeometry();
    this.updateBeacons();
  }

  sampleAtZ(z: number, out: RoadSample): RoadSample {
    // Slice i sits at z_i = Z_HEAD - subOffset - i * SLICE_DZ (with slice 0 continuously interpolated to head)
    const distBehindHead = Math.max(0, Z_HEAD - z);

    // Interpolate seamlessly between live head (dist = 0) and node 0 (dist = subOffset)
    const getPos = (dist: number): { x: number; y: number; bank: number } => {
      if (dist <= this.subOffset && this.subOffset > 0.0001) {
        const f = dist / this.subOffset;
        return {
          x: this.headX + (this.nodeX[0] - this.headX) * f,
          y: this.headY + (this.nodeY[0] - this.headY) * f,
          bank: this.headBank + (this.nodeBank[0] - this.headBank) * f,
        };
      }
      const fIdx = Math.max(0, (dist - this.subOffset) / SLICE_DZ);
      const i0 = Math.min(SLICE_COUNT - 2, Math.floor(fIdx));
      const i1 = i0 + 1;
      const frac = Math.min(1, fIdx - i0);
      return {
        x: this.nodeX[i0] + (this.nodeX[i1] - this.nodeX[i0]) * frac,
        y: this.nodeY[i0] + (this.nodeY[i1] - this.nodeY[i0]) * frac,
        bank: this.nodeBank[i0] + (this.nodeBank[i1] - this.nodeBank[i0]) * frac,
      };
    };

    const eps = 2.0;
    const pMid = getPos(distBehindHead);
    // Ahead toward road head (+Z) has smaller distBehindHead; behind (-Z) has larger distBehindHead
    const pFwd = getPos(Math.max(0, distBehindHead - eps));
    const pBack = getPos(Math.min((SLICE_COUNT - 2) * SLICE_DZ, distBehindHead + eps));

    const spanZ = Math.max(0.5, (distBehindHead + eps) - Math.max(0, distBehindHead - eps));
    out.centerX = pMid.x;
    out.y = pMid.y;
    out.bankAngle = pMid.bank;
    out.tangentX = (pFwd.x - pBack.x) / spanZ;
    out.slopeY = (pFwd.y - pBack.y) / spanZ;
    out.curvature = (pFwd.x - 2 * pMid.x + pBack.x) / (eps * eps);
    out.crestCurvature = (pFwd.y - 2 * pMid.y + pBack.y) / (eps * eps);
    out.halfWidth = ROAD_HALF_WIDTH;
    out.vergeHalfWidth = ROAD_HALF_WIDTH + VERGE_EXTRA;
    return out;
  }

  private rebuildGeometry(): void {
    const deckArr = this.deckPosAttr.array as Float32Array;
    const normArr = this.deckNormAttr.array as Float32Array;
    const terArr = this.terrainPosAttr.array as Float32Array;
    const railLArr = this.railLeftPos.array as Float32Array;
    const railRArr = this.railRightPos.array as Float32Array;
    const colLArr = this.railLeftColor.array as Float32Array;
    const colRArr = this.railRightColor.array as Float32Array;

    const hw = ROAD_HALF_WIDTH;
    const vergeW = ROAD_HALF_WIDTH + VERGE_EXTRA;
    const railInner = vergeW - 0.14;
    const railOuter = vergeW + 0.18;

    for (let i = 0; i < SLICE_COUNT; i += 1) {
      let cx: number;
      let cy: number;
      let bank: number;
      let z: number;

      if (i === 0) {
        cx = this.headX;
        cy = this.headY;
        bank = this.headBank;
        z = Z_HEAD;
      } else {
        const nIdx = i - 1;
        cx = this.nodeX[nIdx];
        cy = this.nodeY[nIdx];
        bank = this.nodeBank[nIdx];
        z = Z_HEAD - this.subOffset - nIdx * SLICE_DZ;
      }

      const cosB = Math.cos(bank);
      const sinB = Math.sin(bank);

      // Left & right asphalt deck edges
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

      // Sculpted elevated verge & sheer cliff walls (6 pts per slice)
      const tBase = i * 18;
      const lVergeX = cx - vergeW * cosB;
      const lVergeY = cy - vergeW * sinB - 0.18;
      const rVergeX = cx + vergeW * cosB;
      const rVergeY = cy + vergeW * sinB - 0.18;

      const lCliffBotX = cx - (vergeW + 0.85) * cosB;
      const lCliffBotY = lVergeY - CLIFF_DROP;
      const rCliffBotX = cx + (vergeW + 0.85) * cosB;
      const rCliffBotY = rVergeY - CLIFF_DROP;

      // 0: Left cliff bottom
      terArr[tBase + 0] = lCliffBotX;
      terArr[tBase + 1] = lCliffBotY;
      terArr[tBase + 2] = z;
      // 1: Left shoulder lip
      terArr[tBase + 3] = lVergeX;
      terArr[tBase + 4] = lVergeY;
      terArr[tBase + 5] = z;
      // 2: Left curb join
      terArr[tBase + 6] = lx;
      terArr[tBase + 7] = ly - 0.03;
      terArr[tBase + 8] = z;
      // 3: Right curb join
      terArr[tBase + 9] = rx;
      terArr[tBase + 10] = ry - 0.03;
      terArr[tBase + 11] = z;
      // 4: Right shoulder lip
      terArr[tBase + 12] = rVergeX;
      terArr[tBase + 13] = rVergeY;
      terArr[tBase + 14] = z;
      // 5: Right cliff bottom
      terArr[tBase + 15] = rCliffBotX;
      terArr[tBase + 16] = rCliffBotY;
      terArr[tBase + 17] = z;

      // Subtle glowing cliff-lip guide rails (glow hotter on sharp bends!)
      const rBase = i * 6;
      railLArr[rBase + 0] = cx - railOuter * cosB;
      railLArr[rBase + 1] = cy - railOuter * sinB - 0.08;
      railLArr[rBase + 2] = z;
      railLArr[rBase + 3] = cx - railInner * cosB;
      railLArr[rBase + 4] = cy - railInner * sinB - 0.12;
      railLArr[rBase + 5] = z;

      railRArr[rBase + 0] = cx + railInner * cosB;
      railRArr[rBase + 1] = cy + railInner * sinB - 0.12;
      railRArr[rBase + 2] = z;
      railRArr[rBase + 3] = cx + railOuter * cosB;
      railRArr[rBase + 4] = cy + railOuter * sinB - 0.08;
      railRArr[rBase + 5] = z;

      const tension = Math.min(1, Math.abs(bank) * 4.5);
      const lr = 0.28 + tension * 1.45;
      const lg = 0.65 + tension * 0.35;
      const lb = 0.85 - tension * 0.58;

      for (let v = 0; v < 2; v += 1) {
        colLArr[rBase + v * 3 + 0] = lr;
        colLArr[rBase + v * 3 + 1] = lg;
        colLArr[rBase + v * 3 + 2] = lb;
        colRArr[rBase + v * 3 + 0] = lr;
        colRArr[rBase + v * 3 + 1] = lg;
        colRArr[rBase + v * 3 + 2] = lb;
      }
    }

    this.deckPosAttr.needsUpdate = true;
    this.deckNormAttr.needsUpdate = true;
    this.terrainPosAttr.needsUpdate = true;
    this.terrainGeo.computeVertexNormals();
    this.railLeftPos.needsUpdate = true;
    this.railRightPos.needsUpdate = true;
    this.railLeftColor.needsUpdate = true;
    this.railRightColor.needsUpdate = true;
  }

  private updateBeacons(): void {
    const scrollMod = this.scrollDistance % ARCH_SPACING;
    const sample: RoadSample = {
      centerX: 0,
      y: 0,
      tangentX: 0,
      slopeY: 0,
      curvature: 0,
      crestCurvature: 0,
      bankAngle: 0,
      halfWidth: ROAD_HALF_WIDTH,
      vergeHalfWidth: this.vergeHalfWidth,
    };

    let idx = 0;
    for (let i = 0; i < ARCH_COUNT; i += 1) {
      // Beacons move backward along -Z as the road extrudes forward at head!
      const z = Z_HEAD - 2 - i * ARCH_SPACING - scrollMod;
      const clampedZ = Math.max(this.zTail + 4, Math.min(Z_HEAD - 1, z));
      this.sampleAtZ(clampedZ, sample);
      const yaw = Math.atan2(sample.tangentX, 1);
      const offset = this.vergeHalfWidth - 0.15;
      const cosB = Math.cos(sample.bankAngle);
      const sinB = Math.sin(sample.bankAngle);
      const scaleFade = z > Z_HEAD - 1.5 || z < this.zTail + 14 ? 0.001 : 1;

      for (const side of [-1, 1]) {
        this.dummy.position.set(
          sample.centerX + side * offset * cosB,
          sample.y + side * offset * sinB - 0.16,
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
    this.beaconMesh.instanceMatrix.needsUpdate = true;
    this.beaconGlowMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.textures.map.dispose();
    this.textures.roughnessMap.dispose();
    this.textures.bumpMap.dispose();
    this.deckGeo.dispose();
    this.terrainGeo.dispose();
    this.railLeftGeo.dispose();
    this.railRightGeo.dispose();
    this.beaconMesh.geometry.dispose();
    (this.beaconMesh.material as THREE.Material).dispose();
    this.beaconGlowMesh.geometry.dispose();
    (this.beaconGlowMesh.material as THREE.Material).dispose();
  }
}

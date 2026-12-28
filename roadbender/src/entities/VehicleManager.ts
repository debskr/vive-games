import * as THREE from 'three';
import { SeededRng } from '../utils/random';
import { BendingRoad, RoadSample } from '../world/BendingRoad';
import {
  CONVOY_TEMPLATES_16,
  CONVOY_TEMPLATES_24,
  VEHICLE_CATALOG,
  VehicleClassId,
  VehicleSpec,
} from './VehicleCatalog';
import { buildVehicleRig, VehicleVisualRig } from './VehicleFactory';

export type VehicleState = 'queued' | 'active' | 'falling' | 'wrecked';

export interface CollisionEvent {
  x: number;
  y: number;
  z: number;
  intensity: number;
  isEdgeScrape: boolean;
}

export interface DriftEmitEvent {
  x: number;
  y: number;
  z: number;
  intensity: number;
  isCurb: boolean;
  isBackfire: boolean;
}

export interface WreckEvent {
  id: number;
  classId: VehicleClassId;
  label: string;
  x: number;
  y: number;
  z: number;
  scoreValue: number;
  wasWhipped: boolean;
  wasPackShove: boolean;
  remainingAfter: number;
}

export interface VehicleStatusPip {
  id: number;
  classId: VehicleClassId;
  badgeColor: string;
  shortLabel: string;
  state: VehicleState;
}

interface VehicleActor {
  id: number;
  spec: VehicleSpec;
  rig: VehicleVisualRig;
  state: VehicleState;

  // World position & velocity
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;

  // Road-relative tracking
  localX: number;
  localVx: number;
  yaw: number;
  slipAngle: number;
  steerAngle: number;
  bodyRoll: number;
  bodyPitch: number;
  wheelSpin: number;

  // AI racing & fighting personality
  preferredLane: number;
  laneTimer: number;
  boostTimer: number;
  targetZOffset: number;
  shoveCooldown: number;
  panicLevel: number;
  driftSmokeAccum: number;
  backfireCooldown: number;

  // Attribution for juicy kill feed
  lastWhippedTimer: number;
  lastBumpedTimer: number;

  // Freefall tumble state
  fallTime: number;
  rotX: number;
  rotZ: number;
  angVx: number;
  angVy: number;
  angVz: number;
}

const MAX_ACTIVE_ON_ROAD = 9;
const KILL_PLANE_Y = -23.5;

export class VehicleManager {
  readonly group = new THREE.Group();

  private readonly rng: SeededRng;
  private actors: VehicleActor[] = [];
  private spawnCooldown = 0;
  private totalConvoy = 16;
  private readonly sampleNow: RoadSample = {
    centerX: 0,
    y: 0,
    tangentX: 0,
    curvature: 0,
    velX: 0,
    accelX: 0,
    bankAngle: 0,
    crestBoost: 0,
    halfWidth: 7.4,
  };
  private readonly sampleAhead: RoadSample = {
    centerX: 0,
    y: 0,
    tangentX: 0,
    curvature: 0,
    velX: 0,
    accelX: 0,
    bankAngle: 0,
    crestBoost: 0,
    halfWidth: 7.4,
  };
  private readonly tmpVec = new THREE.Vector3();

  constructor(rng: SeededRng) {
    this.rng = rng;
    this.group.name = 'VehicleConvoyGroup';
  }

  setupConvoy(convoySize: 16 | 24, road: BendingRoad): void {
    this.clear();
    this.totalConvoy = convoySize;
    const template = convoySize === 24 ? CONVOY_TEMPLATES_24 : CONVOY_TEMPLATES_16;

    // Build all vehicles upfront so zero geometry/material allocations occur mid-run
    for (let i = 0; i < template.length; i += 1) {
      const classId = template[i];
      const spec = VEHICLE_CATALOG[classId];
      const rig = buildVehicleRig(classId, i);
      rig.root.visible = false;
      this.group.add(rig.root);

      const actor: VehicleActor = {
        id: i,
        spec,
        rig,
        state: 'queued',
        x: 0,
        y: 0,
        z: 18,
        vx: 0,
        vy: 0,
        vz: 0,
        localX: 0,
        localVx: 0,
        yaw: 0,
        slipAngle: 0,
        steerAngle: 0,
        bodyRoll: 0,
        bodyPitch: 0,
        wheelSpin: 0,
        preferredLane: this.rng.range(-4.2, 4.2),
        laneTimer: this.rng.range(0.8, 2.6),
        boostTimer: 0,
        targetZOffset: this.rng.range(-8, 7),
        shoveCooldown: this.rng.range(0.4, 1.4),
        panicLevel: 0,
        driftSmokeAccum: 0,
        backfireCooldown: this.rng.range(0.3, 1.2),
        lastWhippedTimer: 0,
        lastBumpedTimer: 0,
        fallTime: 0,
        rotX: 0,
        rotZ: 0,
        angVx: 0,
        angVy: 0,
        angVz: 0,
      };
      this.actors.push(actor);
    }

    // Place initial dramatic 7-vehicle pack staggered cleanly on the skyway right in front of the camera!
    const initialLanes = [-4.2, 3.6, -1.2, 1.8, -4.6, 4.1, 0.2];
    const initialZs = [-22, -28, -35, -42, -49, -56, -63];
    for (let i = 0; i < Math.min(7, this.actors.length); i += 1) {
      const a = this.actors[i];
      const z = initialZs[i];
      const lx = initialLanes[i];
      road.sampleAtZ(z, this.sampleNow);
      a.state = 'active';
      a.z = z;
      a.localX = lx;
      a.x = this.sampleNow.centerX + lx;
      a.y = this.sampleNow.y;
      a.preferredLane = lx * 0.65;
      a.rig.root.visible = true;
      a.rig.root.position.set(a.x, a.y, a.z);
    }
    this.spawnCooldown = 1.6;
  }

  getTotalConvoy(): number {
    return this.totalConvoy;
  }

  getCounts(): { remaining: number; active: number; falling: number; wrecked: number; queued: number } {
    let active = 0;
    let falling = 0;
    let wrecked = 0;
    let queued = 0;
    for (const a of this.actors) {
      if (a.state === 'active') active += 1;
      else if (a.state === 'falling') falling += 1;
      else if (a.state === 'wrecked') wrecked += 1;
      else queued += 1;
    }
    return {
      remaining: this.totalConvoy - wrecked,
      active,
      falling,
      wrecked,
      queued,
    };
  }

  getStatusPips(): VehicleStatusPip[] {
    return this.actors.map((a) => ({
      id: a.id,
      classId: a.spec.id,
      badgeColor: a.spec.badgeColor,
      shortLabel: a.spec.shortLabel,
      state: a.state,
    }));
  }

  getClassWreckBreakdown(): Record<VehicleClassId, number> {
    const counts: Record<VehicleClassId, number> = {
      racing: 0,
      muscle: 0,
      pickup: 0,
      suv: 0,
      bus: 0,
      truck: 0,
    };
    for (const a of this.actors) {
      if (a.state === 'wrecked') {
        counts[a.spec.id] += 1;
      }
    }
    return counts;
  }

  getMaxDriftIntensity(): number {
    let maxDrift = 0;
    for (const a of this.actors) {
      if (a.state !== 'active') continue;
      const d = Math.min(1, Math.abs(a.slipAngle) / 0.58);
      if (d > maxDrift) maxDrift = d;
    }
    return maxDrift;
  }

  getPackFocusPoint(out: THREE.Vector3): THREE.Vector3 {
    let sumX = 0;
    let sumZ = 0;
    let count = 0;
    for (const a of this.actors) {
      if (a.state !== 'active') continue;
      sumX += a.x;
      sumZ += a.z;
      count += 1;
    }
    if (count === 0) {
      out.set(0, 0, -40);
    } else {
      out.set(sumX / count, 0, sumZ / count);
    }
    return out;
  }

  /** Used by deterministic test hook to preview gameover state cleanly */
  forceWreckAll(): WreckEvent[] {
    const events: WreckEvent[] = [];
    for (const a of this.actors) {
      if (a.state !== 'wrecked') {
        a.state = 'wrecked';
        a.rig.root.visible = false;
        events.push({
          id: a.id,
          classId: a.spec.id,
          label: a.spec.label,
          x: a.x,
          y: -18,
          z: a.z,
          scoreValue: a.spec.scoreValue,
          wasWhipped: true,
          wasPackShove: false,
          remainingAfter: 0,
        });
      }
    }
    return events;
  }

  update(
    dt: number,
    road: BendingRoad,
    isDemoMode: boolean,
    outCollisions: CollisionEvent[],
    outDrifts: DriftEmitEvent[],
    outWrecks: WreckEvent[],
  ): void {
    const roadSpeed = road.getRoadSpeed();
    const whipEnergy = road.getWhipEnergy();

    // 1. Spawn queued convoy reinforcements smoothly from behind when road has capacity
    let activeCount = 0;
    for (const a of this.actors) {
      if (a.state === 'active') activeCount += 1;
    }

    this.spawnCooldown -= dt;
    if (activeCount < MAX_ACTIVE_ON_ROAD && this.spawnCooldown <= 0) {
      const nextQueued = this.actors.find((a) => a.state === 'queued');
      if (nextQueued) {
        const spawnZ = 14;
        road.sampleAtZ(spawnZ, this.sampleNow);
        const lane = this.rng.range(-4.2, 4.2);
        nextQueued.state = 'active';
        nextQueued.z = spawnZ;
        nextQueued.localX = lane;
        nextQueued.x = this.sampleNow.centerX + lane;
        nextQueued.y = this.sampleNow.y;
        nextQueued.vx = this.sampleNow.velX;
        nextQueued.vz = -24; // roaring onto the skyway to chase the pack!
        nextQueued.preferredLane = this.rng.range(-3.5, 3.5);
        nextQueued.rig.root.visible = true;
        this.spawnCooldown = 1.35;
      }
    }

    // 2. Update every active & falling vehicle
    for (const a of this.actors) {
      if (a.state === 'active') {
        this.updateActiveVehicle(a, dt, road, roadSpeed, whipEnergy, isDemoMode, outCollisions, outDrifts);
      } else if (a.state === 'falling') {
        this.updateFallingVehicle(a, dt, roadSpeed, outWrecks);
      }
    }

    // 3. Aggressive Car-vs-Car Collisions, Rubbing & Pack Shoving
    this.resolvePackCollisions(dt, outCollisions);
  }

  private updateActiveVehicle(
    a: VehicleActor,
    dt: number,
    road: BendingRoad,
    roadSpeed: number,
    whipEnergy: number,
    isDemoMode: boolean,
    outCollisions: CollisionEvent[],
    outDrifts: DriftEmitEvent[],
  ): void {
    const spec = a.spec;
    road.sampleAtZ(a.z, this.sampleNow);
    road.sampleAtZ(a.z - spec.lookahead, this.sampleAhead);

    if (a.lastWhippedTimer > 0) a.lastWhippedTimer = Math.max(0, a.lastWhippedTimer - dt);
    if (a.lastBumpedTimer > 0) a.lastBumpedTimer = Math.max(0, a.lastBumpedTimer - dt);
    if (a.shoveCooldown > 0) a.shoveCooldown = Math.max(0, a.shoveCooldown - dt);
    if (a.backfireCooldown > 0) a.backfireCooldown = Math.max(0, a.backfireCooldown - dt);

    // Mark vehicle as whipped if high road acceleration or seismic crest hits it
    if (Math.abs(this.sampleNow.accelX) > 22 || this.sampleNow.crestBoost > 0.25 || whipEnergy > 0.55) {
      a.lastWhippedTimer = 1.65;
    }

    // AI Forward Chase Dynamics: cars aggressively race to climb forward toward the front pack!
    a.laneTimer -= dt;
    if (a.laneTimer <= 0) {
      a.laneTimer = this.rng.range(1.1, 2.7);
      // Aim inside the upcoming bend to survive curves aggressively!
      const apexBias = -Math.sign(this.sampleAhead.curvature || 0) * Math.min(3.6, Math.abs(this.sampleAhead.curvature) * 520);
      a.preferredLane = Math.max(-4.3, Math.min(4.3, apexBias + this.rng.range(-2.6, 2.6)));
      if (this.rng.next() < 0.35) {
        a.boostTimer = this.rng.range(0.7, 1.5);
      }
    }

    const boosting = a.boostTimer > 0;
    if (boosting) a.boostTimer = Math.max(0, a.boostTimer - dt);

    // Target Z advances aggressively toward front pack (closer to front for racers/muscle, steady heavy pack for buses/trucks)
    const desiredZ = spec.cruiseZ + a.targetZOffset - (boosting ? 11 : 0);
    const zErr = desiredZ - a.z;
    const desiredVz = Math.max(-24, Math.min(16, zErr * 1.35 * spec.speedMul));
    a.vz += (desiredVz - a.vz) * Math.min(1, dt * 3.4);
    a.z += a.vz * dt;
    // Keep cars inside the visible combat highway corridor
    if (a.z < -88) {
      a.z = -88;
      a.vz = Math.max(0, a.vz);
    } else if (a.z > 18) {
      a.z = 18;
      a.vz = Math.min(-6, a.vz);
    }

    // Re-sample road at updated Z
    road.sampleAtZ(a.z, this.sampleNow);
    a.localX = a.x - this.sampleNow.centerX;
    a.localVx = a.vx - this.sampleNow.velX;

    // Effective forward speed along the asphalt
    const effectiveSpeed = Math.max(28, roadSpeed - a.vz);

    // 1. External Lateral Forces trying to fling the car off the curving/whipping road:
    //    - Centrifugal force from highway curvature
    //    - Inertial throw from sudden lateral road whip acceleration
    //    - Road banking tilt
    const centrifugalAccel = -this.sampleNow.curvature * effectiveSpeed * effectiveSpeed * 0.22;
    const whipThrowAccel = -this.sampleNow.accelX * 0.28;
    const bankGravityAccel = Math.sin(this.sampleNow.bankAngle) * 10.5;
    const totalRoadForce = centrifugalAccel + whipThrowAccel + bankGravityAccel;

    // 2. Aggressive AI Counter-Steer & Edge Survival Control
    const edgeProximity = Math.abs(a.localX) / (this.sampleNow.halfWidth - spec.width * 0.42);
    const panic = Math.max(0, Math.min(1.8, (edgeProximity - 0.48) * 2.6));
    a.panicLevel += (panic - a.panicLevel) * Math.min(1, dt * 10);

    // If near cliff edge, abandon lane preference and fight fiercely back toward center!
    const safeTargetLane = panic > 0.12 ? -Math.sign(a.localX) * 2.8 : a.preferredLane;
    const laneErr = safeTargetLane - a.localX;

    // Anticipate road movement ahead so cars aggressively drift INTO curves to try to stay on!
    const desiredLocalVx = Math.max(-28, Math.min(28, laneErr * (4.4 + panic * 5.6) * spec.driftResponsiveness));
    const desiredTireAccel = (desiredLocalVx - a.localVx) * (6.6 + panic * 4.8);

    // Tire Grip Envelope: fierce on dry asphalt, broken dramatically on Whip-Snap crests or violent S-whips!
    const crestTractionLoss = 1 - this.sampleNow.crestBoost * 0.72;
    const massFactor = 1 / Math.sqrt(spec.mass);
    const maxTireGrip = spec.grip * 1.62 * crestTractionLoss * (0.86 + 0.26 * massFactor);
    const clampedTireAccel = Math.max(-maxTireGrip, Math.min(maxTireGrip, desiredTireAccel));

    // In title demo mode, add gentle invisible safety nudge so cars drift dramatically without emptying the road
    let demoGuard = 0;
    if (isDemoMode && Math.abs(a.localX) > this.sampleNow.halfWidth - 2.0) {
      demoGuard = -Math.sign(a.localX) * 32;
    }

    // Integrate lateral velocity in road-relative frame & convert back to world X
    // Heavy vehicles (trucks/buses) resist rapid velocity change slightly more once sliding!
    const netLocalAccel = clampedTireAccel + totalRoadForce * (0.88 + 0.16 * spec.mass) + demoGuard;
    a.localVx += netLocalAccel * dt;
    a.localVx *= Math.exp(-dt * (1.25 / Math.sqrt(spec.mass)));
    a.localX += a.localVx * dt;
    a.x = this.sampleNow.centerX + a.localX;
    a.vx = this.sampleNow.velX + a.localVx;

    // Height follows curving & banked road surface cleanly
    const cosB = Math.cos(this.sampleNow.bankAngle);
    const sinB = Math.sin(this.sampleNow.bankAngle);
    a.y = this.sampleNow.y + a.localX * sinB;

    // 3. Expressive Drift Slip Angle, Counter-Steer Wheel Angle & Suspension Roll
    const roadHeading = Math.atan2(-this.sampleNow.tangentX, 1);
    const lateralSlideRatio = a.localVx / Math.max(18, effectiveSpeed * 0.55);
    const targetSlip = Math.max(-0.74, Math.min(0.74, -lateralSlideRatio * (1.28 / spec.driftResponsiveness)));
    a.slipAngle += (targetSlip - a.slipAngle) * Math.min(1, dt * 8.5);
    a.yaw = roadHeading + a.slipAngle;

    // Front wheels visibly counter-steer into the drift!
    const targetSteer = Math.max(-0.56, Math.min(0.56, -a.slipAngle * 1.15 - laneErr * 0.04));
    a.steerAngle += (targetSteer - a.steerAngle) * Math.min(1, dt * 14);

    // Body roll leans outward on suspension springs!
    const targetRoll = Math.max(-0.24, Math.min(0.24, -clampedTireAccel * 0.0068 * (spec.height / 1.5)));
    a.bodyRoll += (targetRoll - a.bodyRoll) * Math.min(1, dt * 11);

    // Pitch squats slightly on boost, dips on hard drift braking
    const driftMag = Math.min(1, Math.abs(a.slipAngle) / 0.45);
    const targetPitch = boosting ? 0.045 : -driftMag * 0.04;
    a.bodyPitch += (targetPitch - a.bodyPitch) * Math.min(1, dt * 8);

    // Wheel spin
    a.wheelSpin -= (effectiveSpeed / 0.44) * dt;

    // Apply transform to visual rig
    a.rig.root.position.set(a.x, a.y, a.z);
    a.rig.root.rotation.set(0, a.yaw, this.sampleNow.bankAngle);
    a.rig.bodyGroup.rotation.set(a.bodyPitch, 0, a.bodyRoll);
    a.rig.bodyGroup.position.y = Math.sin(a.wheelSpin * 0.35) * 0.025 + this.sampleNow.crestBoost * 0.16;

    for (const pivot of a.rig.frontWheelPivots) {
      pivot.rotation.y = a.steerAngle;
    }
    for (const w of a.rig.wheelMeshes) {
      w.rotation.x = a.wheelSpin;
    }

    // Reactive brake lights flare bright HDR crimson when drifting hard or fighting edge panic!
    const brakeIntensity = 0.65 + driftMag * 2.4 + a.panicLevel * 2.1;
    a.rig.brakeLightMat.emissiveIntensity = brakeIntensity;

    // Edge-danger strobe ring beneath vehicle when close to plummeting off the skyway!
    a.rig.dangerRingMat.opacity = Math.max(0, Math.min(0.85, (edgeProximity - 0.72) * 2.6));

    // Emit Tire Smoke, Curb Sparks, and Exhaust Backfires during aggressive drifts!
    const onCurb = Math.abs(a.localX) > this.sampleNow.halfWidth - spec.width * 0.48 - 0.35;
    if (driftMag > 0.24 || onCurb) {
      a.driftSmokeAccum += dt * (10 + driftMag * 22);
      if (a.driftSmokeAccum >= 1) {
        a.driftSmokeAccum = 0;
        const cosY = Math.cos(a.yaw);
        const sinY = Math.sin(a.yaw);
        for (const offset of a.rig.rearWheelOffsets) {
          const wx = a.x + offset.x * cosY + offset.z * sinY;
          const wz = a.z - offset.x * sinY + offset.z * cosY;
          outDrifts.push({
            x: wx,
            y: a.y + 0.14,
            z: wz,
            intensity: Math.max(driftMag, onCurb ? 0.85 : 0.35),
            isCurb: onCurb,
            isBackfire: false,
          });
        }
        if (onCurb && this.rng.next() < 0.55) {
          outCollisions.push({
            x: a.x + Math.sign(a.localX) * spec.width * 0.48,
            y: a.y + 0.18,
            z: a.z,
            intensity: 0.55,
            isEdgeScrape: true,
          });
        }
      }
    }

    // Racing & Muscle cars pop HDR exhaust backfires during hard counter-steer!
    if ((spec.id === 'racing' || spec.id === 'muscle') && driftMag > 0.46 && a.backfireCooldown <= 0) {
      a.backfireCooldown = this.rng.range(0.28, 0.75);
      const cosY = Math.cos(a.yaw);
      const sinY = Math.sin(a.yaw);
      for (const ex of a.rig.exhaustOffsets) {
        outDrifts.push({
          x: a.x + ex.x * cosY + ex.z * sinY,
          y: a.y + ex.y,
          z: a.z - ex.x * sinY + ex.z * cosY,
          intensity: 1.0,
          isCurb: false,
          isBackfire: true,
        });
      }
    }

    // 4. Check if Vehicle Fell Off the Skyway Edge!
    const fallThreshold = this.sampleNow.halfWidth + 0.22;
    if (!isDemoMode && Math.abs(a.localX) > fallThreshold) {
      a.state = 'falling';
      a.fallTime = 0;
      const side = Math.sign(a.localX);
      // Launch dramatically off the skyway lip with authentic outward fling + upward curb kick + tumble spin!
      a.vx = this.sampleNow.velX + side * Math.max(8.5, Math.abs(a.localVx) * 0.92);
      a.vy = 2.8 + this.sampleNow.crestBoost * 5.2;
      a.vz = a.vz - 5;
      a.rotX = a.bodyPitch;
      a.rotZ = this.sampleNow.bankAngle + a.bodyRoll;
      a.angVx = this.rng.range(-2.2, 1.8);
      a.angVy = -side * this.rng.range(2.2, 4.4);
      a.angVz = -side * this.rng.range(3.2, 6.2);
      a.rig.dangerRingMat.opacity = 0;

      // Curb breakaway spark burst
      outCollisions.push({
        x: this.sampleNow.centerX + side * this.sampleNow.halfWidth * cosB,
        y: a.y + 0.3,
        z: a.z,
        intensity: 1.0,
        isEdgeScrape: true,
      });
    }
  }

  private updateFallingVehicle(
    a: VehicleActor,
    dt: number,
    roadSpeed: number,
    outWrecks: WreckEvent[],
  ): void {
    a.fallTime += dt;
    a.vy -= 36 * dt;
    a.x += a.vx * dt;
    a.y += a.vy * dt;
    // Slight relative drift backward as it loses asphalt propulsion
    a.z += (a.vz + roadSpeed * 0.28) * dt;

    a.rotX += a.angVx * dt;
    a.yaw += a.angVy * dt;
    a.rotZ += a.angVz * dt;

    a.rig.root.position.set(a.x, a.y, a.z);
    a.rig.root.rotation.set(a.rotX, a.yaw, a.rotZ);
    a.rig.brakeLightMat.emissiveIntensity = 3.2;

    if (a.y <= KILL_PLANE_Y || a.fallTime >= 1.35) {
      a.state = 'wrecked';
      a.rig.root.visible = false;
      const counts = this.getCounts();
      outWrecks.push({
        id: a.id,
        classId: a.spec.id,
        label: a.spec.label,
        x: a.x,
        y: Math.max(KILL_PLANE_Y, a.y),
        z: a.z,
        scoreValue: a.spec.scoreValue,
        wasWhipped: a.lastWhippedTimer > 0,
        wasPackShove: a.lastBumpedTimer > 0,
        remainingAfter: counts.remaining,
      });
    }
  }

  private resolvePackCollisions(dt: number, outCollisions: CollisionEvent[]): void {
    const active = this.actors.filter((a) => a.state === 'active');
    const n = active.length;

    for (let i = 0; i < n; i += 1) {
      const a = active[i];
      for (let j = i + 1; j < n; j += 1) {
        const b = active[j];

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const minDistX = (a.spec.width + b.spec.width) * 0.52;
        const minDistZ = (a.spec.length + b.spec.length) * 0.48;

        // Aggressive side-by-side proximity shoving (cars fight each other for apex & survival!)
        if (Math.abs(dz) < minDistZ * 1.15 && Math.abs(dx) < minDistX * 1.42 && Math.abs(dx) > minDistX * 0.88) {
          const dir = dx >= 0 ? 1 : -1;
          // If car A is near cliff edge or aggressive, it leans into car B to save itself!
          if (a.shoveCooldown <= 0 && (a.panicLevel > 0.2 || a.spec.aggression > 0.85)) {
            a.localVx += dir * 6.5 * dt * (1 + a.panicLevel);
          }
          if (b.shoveCooldown <= 0 && (b.panicLevel > 0.2 || b.spec.aggression > 0.85)) {
            b.localVx -= dir * 6.5 * dt * (1 + b.panicLevel);
          }
        }

        if (Math.abs(dx) < minDistX && Math.abs(dz) < minDistZ) {
          const overlapX = minDistX - Math.abs(dx);
          const overlapZ = minDistZ - Math.abs(dz);
          const invMassA = 1 / a.spec.mass;
          const invMassB = 1 / b.spec.mass;
          const invSum = invMassA + invMassB;

          if (overlapX < overlapZ) {
            // Dramatic door-to-door sideswipe slam!
            const nx = dx >= 0 ? 1 : -1;
            const sepA = overlapX * (invMassA / invSum);
            const sepB = overlapX * (invMassB / invSum);
            a.x -= nx * sepA;
            a.localX -= nx * sepA;
            b.x += nx * sepB;
            b.localX += nx * sepB;

            const relVx = b.localVx - a.localVx;
            const approach = relVx * nx;
            // Aggressive bounce + deliberate ramming kick!
            const ramBoost = 5.4 * (0.5 + 0.5 * Math.max(a.spec.aggression, b.spec.aggression));
            const impulse = (approach < 0 ? -1.45 * approach : 0) + ramBoost;

            a.localVx -= nx * impulse * (invMassA / invSum);
            b.localVx += nx * impulse * (invMassB / invSum);
            a.bodyRoll += nx * 0.14;
            b.bodyRoll -= nx * 0.14;
            a.shoveCooldown = 0.5;
            b.shoveCooldown = 0.5;
            a.lastBumpedTimer = 2.2;
            b.lastBumpedTimer = 2.2;

            outCollisions.push({
              x: (a.x + b.x) * 0.5,
              y: Math.max(a.y, b.y) + 0.85,
              z: (a.z + b.z) * 0.5,
              intensity: Math.min(1.2, 0.45 + Math.abs(approach) * 0.08),
              isEdgeScrape: false,
            });
          } else {
            // Rear-end / bumper-shunt collision!
            const nz = dz >= 0 ? 1 : -1;
            const sepA = overlapZ * (invMassA / invSum);
            const sepB = overlapZ * (invMassB / invSum);
            a.z -= nz * sepA;
            b.z += nz * sepB;

            const relVz = b.vz - a.vz;
            if (relVz * nz < 0) {
              const jImp = -1.35 * relVz * nz;
              a.vz -= nz * jImp * (invMassA / invSum);
              b.vz += nz * jImp * (invMassB / invSum);
            }
            // Rear-ending nudges target laterally into a fishtail!
            const nudgeSide = dx >= 0 ? 1 : -1;
            a.localVx -= nudgeSide * 3.2 * (invMassA / invSum);
            b.localVx += nudgeSide * 3.2 * (invMassB / invSum);
            a.lastBumpedTimer = 2.0;
            b.lastBumpedTimer = 2.0;

            outCollisions.push({
              x: (a.x + b.x) * 0.5,
              y: Math.max(a.y, b.y) + 0.72,
              z: (a.z + b.z) * 0.5,
              intensity: 0.65,
              isEdgeScrape: false,
            });
          }
        }
      }
    }
  }

  clear(): void {
    for (const a of this.actors) {
      this.group.remove(a.rig.root);
      a.rig.dispose();
    }
    this.actors = [];
  }

  dispose(): void {
    this.clear();
    void this.tmpVec;
  }
}

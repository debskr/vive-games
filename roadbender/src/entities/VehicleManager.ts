import * as THREE from 'three';
import { SeededRng } from '../utils/random';
import { BendingRoad, RoadSample } from '../world/BendingRoad';
import { HazardCubeManager } from './HazardCubes';
import {
  CONVOY_TEMPLATES_12,
  CONVOY_TEMPLATES_20,
  DriverEmotion,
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

export interface CubeHitEvent {
  x: number;
  y: number;
  z: number;
}

export interface WreckEvent {
  id: number;
  classId: VehicleClassId;
  label: string;
  x: number;
  y: number;
  z: number;
  scoreValue: number;
  wasCubeHit: boolean;
  wasAirborne: boolean;
  wasPackShove: boolean;
  remainingAfter: number;
}

export interface VehicleStatusPip {
  id: number;
  classId: VehicleClassId;
  badgeColor: string;
  shortLabel: string;
  label: string;
  state: VehicleState;
  emotion: DriverEmotion;
}

interface VehicleActor {
  id: number;
  spec: VehicleSpec;
  rig: VehicleVisualRig;
  state: VehicleState;
  emotion: DriverEmotion;

  // World position & velocity (cars drive toward +Z head-on!)
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;

  // Road-relative & airborne dynamics
  localX: number;
  yaw: number;
  slipAngle: number;
  steerAngle: number;
  bodyRoll: number;
  bodyPitch: number;
  wheelSpin: number;

  // Airborne & flip state (from hill crests OR green hazard cubes!)
  airborne: boolean;
  airTime: number;
  flipRotX: number;
  flipRotZ: number;
  flipAngVx: number;
  flipAngVz: number;

  // AI racing & fighting personality
  preferredLane: number;
  laneTimer: number;
  boostTimer: number;
  targetZOffset: number;
  shoveCooldown: number;
  panicLevel: number;
  driftSmokeAccum: number;
  backfireCooldown: number;

  // Attribution for juicy kill feed & emotions
  cubeHitTimer: number;
  lastBumpedTimer: number;
  airborneTagTimer: number;

  // Freefall cliff plunge state
  fallTime: number;
  rotX: number;
  rotZ: number;
  angVx: number;
  angVy: number;
  angVz: number;
}

const MAX_ACTIVE_ON_ROAD = 8;
const KILL_PLANE_Y = -25.5;

export class VehicleManager {
  readonly group = new THREE.Group();

  private readonly rng: SeededRng;
  private actors: VehicleActor[] = [];
  private spawnCooldown = 0;
  private totalConvoy = 12;

  private readonly sampleNow: RoadSample = {
    centerX: 0,
    y: 0,
    tangentX: 0,
    slopeY: 0,
    curvature: 0,
    crestCurvature: 0,
    bankAngle: 0,
    halfWidth: 7.4,
    vergeHalfWidth: 9.05,
  };
  private readonly sampleAhead: RoadSample = {
    centerX: 0,
    y: 0,
    tangentX: 0,
    slopeY: 0,
    curvature: 0,
    crestCurvature: 0,
    bankAngle: 0,
    halfWidth: 7.4,
    vergeHalfWidth: 9.05,
  };

  constructor(rng: SeededRng) {
    this.rng = rng;
    this.group.name = 'VehicleConvoyGroup';
  }

  setupConvoy(convoySize: 12 | 20, road: BendingRoad): void {
    this.clear();
    this.totalConvoy = convoySize;
    const template = convoySize === 20 ? CONVOY_TEMPLATES_20 : CONVOY_TEMPLATES_12;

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
        emotion: 'confident',
        x: 0,
        y: 2,
        z: -110,
        vx: 0,
        vy: 0,
        vz: 0,
        localX: 0,
        yaw: 0,
        slipAngle: 0,
        steerAngle: 0,
        bodyRoll: 0,
        bodyPitch: 0,
        wheelSpin: 0,
        airborne: false,
        airTime: 0,
        flipRotX: 0,
        flipRotZ: 0,
        flipAngVx: 0,
        flipAngVz: 0,
        preferredLane: this.rng.range(-4.0, 4.0),
        laneTimer: this.rng.range(0.8, 2.5),
        boostTimer: 0,
        targetZOffset: this.rng.range(-9, 7),
        shoveCooldown: this.rng.range(0.4, 1.4),
        panicLevel: 0,
        driftSmokeAccum: 0,
        backfireCooldown: this.rng.range(0.3, 1.2),
        cubeHitTimer: 0,
        lastBumpedTimer: 0,
        airborneTagTimer: 0,
        fallTime: 0,
        rotX: 0,
        rotZ: 0,
        angVx: 0,
        angVy: 0,
        angVz: 0,
      };
      this.actors.push(actor);
    }

    // Spawn dramatic initial 8-vehicle pack head-on racing toward the road head!
    const initialLanes = [-3.6, 3.4, -0.8, 2.2, -4.1, 3.8, -1.5, 1.4];
    const initialZs = [-22, -30, -39, -48, -58, -68, -79, -90];
    for (let i = 0; i < Math.min(8, this.actors.length); i += 1) {
      const a = this.actors[i];
      const z = initialZs[i];
      const lx = initialLanes[i];
      road.sampleAtZ(z, this.sampleNow);
      a.state = 'active';
      a.emotion = i % 2 === 0 ? 'bold' : 'confident';
      a.z = z;
      a.localX = lx;
      a.x = this.sampleNow.centerX + lx;
      a.y = this.sampleNow.y;
      a.preferredLane = lx * 0.65;
      a.rig.root.visible = true;
      a.rig.root.position.set(a.x, a.y, a.z);
    }
    this.spawnCooldown = 1.5;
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
      label: a.spec.label,
      state: a.state,
      emotion: a.emotion,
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
      if (a.state === 'wrecked') counts[a.spec.id] += 1;
    }
    return counts;
  }

  getMaxDriftIntensity(): number {
    let maxDrift = 0;
    for (const a of this.actors) {
      if (a.state !== 'active' || a.airborne) continue;
      const d = Math.min(1, Math.abs(a.slipAngle) / 0.56);
      if (d > maxDrift) maxDrift = d;
    }
    return maxDrift;
  }

  forceWreckAll(): WreckEvent[] {
    const events: WreckEvent[] = [];
    for (const a of this.actors) {
      if (a.state !== 'wrecked') {
        a.state = 'wrecked';
        a.emotion = 'wrecked';
        a.rig.root.visible = false;
        events.push({
          id: a.id,
          classId: a.spec.id,
          label: a.spec.label,
          x: a.x,
          y: -18,
          z: a.z,
          scoreValue: a.spec.scoreValue,
          wasCubeHit: false,
          wasAirborne: true,
          wasPackShove: false,
          remainingAfter: 0,
        });
      }
    }
    return events;
  }

  /** Used by deterministic showcase hook to launch a car mid-flip with green cubes just like You Are The Road! */
  triggerShowcaseFlip(road: BendingRoad): void {
    const lead = this.actors.find((a) => a.state === 'active');
    if (!lead) return;
    road.sampleAtZ(-24, this.sampleNow);
    lead.z = -24;
    lead.localX = -2.2;
    lead.x = this.sampleNow.centerX - 2.2;
    lead.y = this.sampleNow.y + 3.4;
    lead.vy = 7.5;
    lead.vx = -6.5;
    lead.airborne = true;
    lead.airTime = 0.25;
    lead.flipRotX = 0.45;
    lead.flipRotZ = 0.88;
    lead.flipAngVx = 4.2;
    lead.flipAngVz = 6.5;
    lead.cubeHitTimer = 2.0;
    lead.emotion = 'terrified';
  }

  update(
    dt: number,
    road: BendingRoad,
    hazardCubes: HazardCubeManager,
    isDemoMode: boolean,
    outCollisions: CollisionEvent[],
    outDrifts: DriftEmitEvent[],
    outCubeHits: CubeHitEvent[],
    outWrecks: WreckEvent[],
  ): void {
    const roadSpeed = road.getRoadSpeed();

    // 1. Spawn queued reinforcements roaring in from the distant highway horizon (-Z)
    let activeCount = 0;
    for (const a of this.actors) {
      if (a.state === 'active') activeCount += 1;
    }

    this.spawnCooldown -= dt;
    if (activeCount < MAX_ACTIVE_ON_ROAD && this.spawnCooldown <= 0) {
      const nextQueued = this.actors.find((a) => a.state === 'queued');
      if (nextQueued) {
        const spawnZ = -108;
        road.sampleAtZ(spawnZ, this.sampleNow);
        const lane = this.rng.range(-4.0, 4.0);
        nextQueued.state = 'active';
        nextQueued.emotion = 'enthusiastic';
        nextQueued.z = spawnZ;
        nextQueued.localX = lane;
        nextQueued.x = this.sampleNow.centerX + lane;
        nextQueued.y = this.sampleNow.y;
        nextQueued.vx = 0;
        nextQueued.vy = 0;
        nextQueued.vz = 22; // roaring forward toward the camera!
        nextQueued.preferredLane = this.rng.range(-3.4, 3.4);
        nextQueued.rig.root.visible = true;
        this.spawnCooldown = 1.4;
      }
    }

    // 2. Update every active & falling vehicle
    for (const a of this.actors) {
      if (a.state === 'active') {
        this.updateActiveVehicle(a, dt, road, roadSpeed, isDemoMode, outCollisions, outDrifts);
      } else if (a.state === 'falling') {
        this.updateFallingVehicle(a, dt, roadSpeed, outWrecks);
      }
    }

    // 3. Check clickable glowing green kinetic hazard cubes hitting oncoming vehicles!
    this.resolveHazardCubeHits(hazardCubes, outCubeHits);

    // 4. Aggressive Car-vs-Car Pack Fighting & Mass-Weighted Collisions
    this.resolvePackCollisions(dt, outCollisions);
  }

  private updateActiveVehicle(
    a: VehicleActor,
    dt: number,
    road: BendingRoad,
    roadSpeed: number,
    isDemoMode: boolean,
    outCollisions: CollisionEvent[],
    outDrifts: DriftEmitEvent[],
  ): void {
    const spec = a.spec;

    if (a.cubeHitTimer > 0) a.cubeHitTimer = Math.max(0, a.cubeHitTimer - dt);
    if (a.lastBumpedTimer > 0) a.lastBumpedTimer = Math.max(0, a.lastBumpedTimer - dt);
    if (a.airborneTagTimer > 0) a.airborneTagTimer = Math.max(0, a.airborneTagTimer - dt);
    if (a.shoveCooldown > 0) a.shoveCooldown = Math.max(0, a.shoveCooldown - dt);
    if (a.backfireCooldown > 0) a.backfireCooldown = Math.max(0, a.backfireCooldown - dt);

    // Sample road underneath and ahead (+Z toward the road head!)
    road.sampleAtZ(a.z, this.sampleNow);
    road.sampleAtZ(Math.min(road.zHead - 1, a.z + spec.lookahead), this.sampleAhead);

    // AI Forward Chase toward road head (+Z): faster cars surge toward front (-16), slower trucks/buses hold mid-pack (-45)
    a.laneTimer -= dt;
    if (a.laneTimer <= 0) {
      a.laneTimer = this.rng.range(1.0, 2.6);
      const apexBias = Math.sign(this.sampleAhead.curvature || 0) * Math.min(3.5, Math.abs(this.sampleAhead.curvature) * 420);
      a.preferredLane = Math.max(-4.2, Math.min(4.2, apexBias + this.rng.range(-2.6, 2.6)));
      if (this.rng.next() < 0.35) a.boostTimer = this.rng.range(0.7, 1.4);
    }
    const boosting = a.boostTimer > 0;
    if (boosting) a.boostTimer = Math.max(0, a.boostTimer - dt);

    // When road slows down (Shift), cars surge aggressively closer to the front!
    const paceBonusZ = roadSpeed < 34 ? 14 : 0;
    const desiredZ = Math.min(-10, spec.cruiseZ + a.targetZOffset + (boosting ? 9 : 0) + paceBonusZ);
    const zErr = desiredZ - a.z;
    const desiredVz = Math.max(-18, Math.min(22, zErr * 1.15 * spec.speedMul));

    if (!a.airborne) {
      // Climbing steep uphill slows cars slightly; plunging downhill accelerates them!
      const slopeDrag = -this.sampleNow.slopeY * 14;
      a.vz += (desiredVz + slopeDrag - a.vz) * Math.min(1, dt * 3.0);
    } else {
      // In mid-air, cars maintain forward ballistic momentum (no traction braking!)
      a.vz *= Math.exp(-dt * 0.25);
    }

    a.z += a.vz * dt;
    // Keep cars safely behind the live extrusion nozzle (z <= -6) and in front of far fog
    if (a.z > -6.5) {
      a.z = -6.5;
      a.vz = Math.min(0, a.vz);
    } else if (a.z < -135) {
      a.z = -135;
      a.vz = Math.max(6, a.vz);
    }

    // Re-sample road at updated Z
    road.sampleAtZ(a.z, this.sampleNow);
    const effectiveRoadSpeed = Math.max(24, roadSpeed + a.vz);
    const roadSurfaceY = this.sampleNow.y + (a.x - this.sampleNow.centerX) * Math.sin(this.sampleNow.bankAngle);

    // Check Hill Crest Launch -> TRUE 3D AIRBORNE PHYSICS!
    if (!a.airborne) {
      const targetRoadVy = this.sampleNow.slopeY * effectiveRoadSpeed;
      // If we were climbing and road drops sharply away underneath us -> LAUNCH AIRBORNE!
      if (a.vy - targetRoadVy > 5.2 && this.sampleNow.crestCurvature < -0.012) {
        a.airborne = true;
        a.airTime = 0;
        a.airborneTagTimer = 2.4;
        a.flipAngVx = Math.max(-2.6, Math.min(2.6, -this.sampleNow.crestCurvature * 48));
        a.flipAngVz = (a.vx - this.sampleNow.tangentX * effectiveRoadSpeed) * 0.08;
      } else {
        a.y = roadSurfaceY;
        a.vy = a.vy * 0.35 + targetRoadVy * 0.65;
      }
    }

    if (a.airborne) {
      // Ballistic flight — zero tire control! If you bent the road sideways below them, they miss the road!
      a.airTime += dt;
      a.airborneTagTimer = 2.0;
      a.vy -= 30 * dt;
      a.x += a.vx * dt;
      a.y += a.vy * dt;

      a.flipRotX += a.flipAngVx * dt;
      a.flipRotZ += a.flipAngVz * dt;
      a.localX = a.x - this.sampleNow.centerX;

      // Landing check when descending back onto road elevation
      if (a.vy <= 0 && a.y <= roadSurfaceY + 0.15) {
        if (Math.abs(a.localX) <= this.sampleNow.vergeHalfWidth) {
          // Landed back on the road deck! Suspension jolt & potential spin-out if tilted hard
          a.airborne = false;
          a.y = roadSurfaceY;
          const impact = Math.min(1, Math.abs(a.vy) / 18);
          a.vy = this.sampleNow.slopeY * effectiveRoadSpeed;
          a.bodyPitch = -0.18 * impact;
          a.flipRotX *= 0.35;
          a.flipRotZ *= 0.35;
          a.flipAngVx = 0;
          a.flipAngVz = 0;
          outCollisions.push({
            x: a.x,
            y: a.y + 0.25,
            z: a.z,
            intensity: 0.45 + impact * 0.65,
            isEdgeScrape: true,
          });
        } else if (!isDemoMode && a.y < roadSurfaceY - 0.8) {
          // Missed the curving road while airborne -> PLUNGE INTO THE GORGE!
          this.enterFallingState(a, Math.sign(a.localX || 1), outCollisions);
          return;
        }
      }
    } else {
      // GROUNDED DRIFT & AGGRESSIVE COUNTER-STEER PHYSICS
      // Because the extruded road shifts backward along -Z, a car driving forward at `effectiveRoadSpeed`
      // along a road with slope `tangentX = dx/dz` needs world lateral speed `roadFollowVx = tangentX * effectiveRoadSpeed`
      // just to stay parallel to the centerline!
      const roadFollowVx = this.sampleNow.tangentX * effectiveRoadSpeed;
      a.localX = a.x - this.sampleNow.centerX;
      const localVx = a.vx - roadFollowVx;

      // Aggressive AI looks ahead toward the road head (+Z) to anticipate curves & fight to stay on!
      const edgeLimit = this.sampleNow.halfWidth - spec.width * 0.42;
      const edgeProximity = Math.abs(a.localX) / edgeLimit;
      const onVerge = Math.abs(a.localX) > this.sampleNow.halfWidth;
      const panic = Math.max(0, Math.min(1.8, (edgeProximity - 0.52) * 2.4));
      a.panicLevel += (panic - a.panicLevel) * Math.min(1, dt * 10);

      // Steer fiercely back toward center if near the curb or skidding on the grassy verge!
      const targetLane = panic > 0.14 ? -Math.sign(a.localX) * 2.5 : a.preferredLane;
      const laneErr = targetLane - a.localX;

      // Lookahead anticipation of upcoming road curve
      const aheadRoadFollowVx = this.sampleAhead.tangentX * effectiveRoadSpeed;
      const desiredVx =
        roadFollowVx * 0.55 +
        aheadRoadFollowVx * 0.45 +
        Math.max(-24, Math.min(24, laneErr * (3.6 + panic * 4.8) * spec.driftResponsiveness));

      // Bank gravity pulls slightly downslope
      const bankAccel = Math.sin(this.sampleNow.bankAngle) * 12;
      const desiredTireAccel = (desiredVx - a.vx) * (5.4 + panic * 3.8);

      // Tire friction circle: strong grip on dry asphalt, drops sharply on grassy verge or right after cube hit!
      const surfaceGripMul = onVerge ? 0.52 : 1.0;
      const stunMul = a.cubeHitTimer > 0.8 ? 0.45 : 1.0;
      const massFactor = 1 / Math.sqrt(spec.mass);
      const maxTireGrip = spec.grip * 1.48 * surfaceGripMul * stunMul * (0.85 + 0.25 * massFactor);
      const clampedTireAccel = Math.max(-maxTireGrip, Math.min(maxTireGrip, desiredTireAccel));

      let demoGuard = 0;
      if (isDemoMode && Math.abs(a.localX) > this.sampleNow.halfWidth - 1.6) {
        demoGuard = -Math.sign(a.localX) * 38;
      }

      a.vx += (clampedTireAccel + bankAccel + demoGuard) * dt;
      a.x += a.vx * dt;
      a.localX = a.x - this.sampleNow.centerX;

      // Expressive drift slip angle & visible counter-steering front wheels!
      const roadHeading = Math.atan2(this.sampleNow.tangentX, 1);
      const slideVel = a.vx - roadFollowVx;
      const targetSlip = Math.max(-0.78, Math.min(0.78, (slideVel / Math.max(18, effectiveRoadSpeed * 0.52)) * 1.25));
      a.slipAngle += (targetSlip - a.slipAngle) * Math.min(1, dt * 8.5);
      a.yaw = roadHeading + a.slipAngle;

      // Front wheels counter-steer dramatically into the slide (clearly visible head-on!)
      const targetSteer = Math.max(-0.58, Math.min(0.58, -a.slipAngle * 1.25 + laneErr * 0.04));
      a.steerAngle += (targetSteer - a.steerAngle) * Math.min(1, dt * 14);

      // Suspension body roll & road-slope pitch
      const targetRoll = Math.max(-0.26, Math.min(0.26, -clampedTireAccel * 0.0072 * (spec.height / 1.5)));
      a.bodyRoll += (targetRoll - a.bodyRoll) * Math.min(1, dt * 11);
      const roadSlopePitch = -Math.atan(this.sampleNow.slopeY);
      a.bodyPitch += (roadSlopePitch - a.bodyPitch) * Math.min(1, dt * 10);

      // Smoothly damp any lingering post-landing flip angles
      a.flipRotX *= Math.exp(-dt * 10);
      a.flipRotZ *= Math.exp(-dt * 10);

      // Emit billowing tire smoke, verge dirt, and curb sparks during aggressive drifts!
      const driftMag = Math.min(1, Math.abs(a.slipAngle) / 0.42);
      const onCurb = Math.abs(a.localX) > this.sampleNow.halfWidth - spec.width * 0.46;
      if (driftMag > 0.22 || onCurb) {
        a.driftSmokeAccum += dt * (11 + driftMag * 22);
        if (a.driftSmokeAccum >= 1) {
          a.driftSmokeAccum = 0;
          const cosY = Math.cos(a.yaw + Math.PI);
          const sinY = Math.sin(a.yaw + Math.PI);
          for (const offset of a.rig.rearWheelOffsets) {
            const wx = a.x + offset.x * cosY + offset.z * sinY;
            const wz = a.z - offset.x * sinY + offset.z * cosY;
            outDrifts.push({
              x: wx,
              y: a.y + 0.16,
              z: wz,
              intensity: Math.max(driftMag, onCurb ? 0.9 : 0.35),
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

      // Check sheer cliff drop-off beyond the verge!
      if (!isDemoMode && Math.abs(a.localX) > this.sampleNow.vergeHalfWidth) {
        this.enterFallingState(a, Math.sign(a.localX), outCollisions);
        return;
      }

      void localVx;
    }

    // Update live Driver Emotion (signature You Are The Road personality!)
    const driftMagNow = Math.abs(a.slipAngle);
    if (a.airborne) {
      a.emotion = a.cubeHitTimer > 0 ? 'confused' : 'terrified';
    } else if (a.panicLevel > 0.72) {
      a.emotion = 'terrified';
    } else if (a.cubeHitTimer > 0.2) {
      a.emotion = 'confused';
    } else if (a.lastBumpedTimer > 0.6) {
      a.emotion = 'agitated';
    } else if (driftMagNow > 0.28) {
      a.emotion = 'tenacious';
    } else if (boosting || a.z > -24) {
      a.emotion = a.id % 2 === 0 ? 'bold' : 'enthusiastic';
    } else {
      a.emotion = 'confident';
    }

    // Wheel spin forward toward +Z
    a.wheelSpin -= (effectiveRoadSpeed / 0.44) * dt;

    // Apply transform to visual rig
    a.rig.root.position.set(a.x, a.y, a.z);
    a.rig.root.rotation.set(a.bodyPitch + a.flipRotX, a.yaw, this.sampleNow.bankAngle + a.flipRotZ);
    a.rig.bodyGroup.rotation.set(0, 0, a.bodyRoll);
    a.rig.bodyGroup.position.y = a.airborne ? 0 : Math.sin(a.wheelSpin * 0.35) * 0.025;

    for (const pivot of a.rig.frontWheelPivots) {
      pivot.rotation.y = a.steerAngle;
    }
    for (const w of a.rig.wheelMeshes) {
      w.rotation.x = a.wheelSpin;
    }

    a.rig.brakeLightMat.emissiveIntensity = 0.7 + driftMagNow * 3.2 + a.panicLevel * 2.0;
    const edgeProx = Math.abs(a.localX) / this.sampleNow.vergeHalfWidth;
    a.rig.dangerRingMat.opacity = a.airborne ? 0 : Math.max(0, Math.min(0.85, (edgeProx - 0.72) * 2.8));
  }

  private enterFallingState(a: VehicleActor, side: number, outCollisions: CollisionEvent[]): void {
    a.state = 'falling';
    a.emotion = 'doomed';
    a.fallTime = 0;
    a.vx = a.vx + side * 6.5;
    a.vy = Math.max(a.vy, 2.5);
    a.rotX = a.bodyPitch + a.flipRotX;
    a.rotZ = this.sampleNow.bankAngle + a.bodyRoll + a.flipRotZ;
    a.angVx = this.rng.range(-2.4, 2.2);
    a.angVy = -side * this.rng.range(2.2, 4.6);
    a.angVz = -side * this.rng.range(3.6, 6.8);
    a.rig.dangerRingMat.opacity = 0;

    outCollisions.push({
      x: a.x,
      y: a.y + 0.35,
      z: a.z,
      intensity: 1.0,
      isEdgeScrape: true,
    });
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
    // As it falls off the moving road, it drifts backward along -Z into the canyon gorge!
    a.z += (a.vz - roadSpeed * 0.42) * dt;

    a.rotX += a.angVx * dt;
    a.yaw += a.angVy * dt;
    a.rotZ += a.angVz * dt;

    a.rig.root.position.set(a.x, a.y, a.z);
    a.rig.root.rotation.set(a.rotX, a.yaw, a.rotZ);
    a.rig.brakeLightMat.emissiveIntensity = 3.2;

    if (a.y <= KILL_PLANE_Y || a.fallTime >= 1.35) {
      a.state = 'wrecked';
      a.emotion = 'wrecked';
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
        wasCubeHit: a.cubeHitTimer > 0,
        wasAirborne: a.airborneTagTimer > 0,
        wasPackShove: a.lastBumpedTimer > 0,
        remainingAfter: counts.remaining,
      });
    }
  }

  private resolveHazardCubeHits(
    hazardCubes: HazardCubeManager,
    outCubeHits: CubeHitEvent[],
  ): void {
    for (const c of hazardCubes.cubes) {
      if (!c.active) continue;
      for (const a of this.actors) {
        if (a.state !== 'active') continue;
        const dx = Math.abs(a.x - c.x);
        const dy = Math.abs(a.y + a.spec.height * 0.5 - c.y);
        const dz = Math.abs(a.z - c.z);
        if (dx < a.spec.width * 0.65 + 0.75 && dz < a.spec.length * 0.55 + 0.85 && dy < a.spec.height + 1.2) {
          // BOOM! Launch vehicle into a wild mid-air flip & barrel roll!
          const side = a.x >= c.x ? 1 : -1;
          const massScale = 1 / Math.sqrt(a.spec.mass);
          a.airborne = true;
          a.airTime = 0;
          a.airborneTagTimer = 2.8;
          a.cubeHitTimer = 2.8;
          a.emotion = 'confused';
          a.vy = Math.max(a.vy, 0) + (12.5 + this.rng.range(0, 4.5)) * massScale;
          a.vx += side * (11.5 + this.rng.range(0, 5.5)) * massScale;
          a.vz -= 6.0 * massScale;
          a.flipAngVx = this.rng.range(3.2, 6.2) * massScale;
          a.flipAngVz = -side * this.rng.range(4.5, 8.2) * massScale;

          outCubeHits.push({ x: c.x, y: c.y, z: c.z });
          hazardCubes.consumeCube(c);
          break;
        }
      }
    }
  }

  private resolvePackCollisions(dt: number, outCollisions: CollisionEvent[]): void {
    const active = this.actors.filter((a) => a.state === 'active');
    const n = active.length;

    for (let i = 0; i < n; i += 1) {
      const a = active[i];
      for (let j = i + 1; j < n; j += 1) {
        const b = active[j];
        if (Math.abs(a.y - b.y) > 2.6) continue;

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const minDistX = (a.spec.width + b.spec.width) * 0.52;
        const minDistZ = (a.spec.length + b.spec.length) * 0.48;

        // Aggressive side-by-side proximity shoving!
        if (!a.airborne && !b.airborne && Math.abs(dz) < minDistZ * 1.15 && Math.abs(dx) < minDistX * 1.42 && Math.abs(dx) > minDistX * 0.88) {
          const dir = dx >= 0 ? 1 : -1;
          if (a.shoveCooldown <= 0 && (a.panicLevel > 0.2 || a.spec.aggression > 0.84)) {
            a.vx += dir * 6.5 * dt * (1 + a.panicLevel);
          }
          if (b.shoveCooldown <= 0 && (b.panicLevel > 0.2 || b.spec.aggression > 0.84)) {
            b.vx -= dir * 6.5 * dt * (1 + b.panicLevel);
          }
        }

        if (Math.abs(dx) < minDistX && Math.abs(dz) < minDistZ) {
          const overlapX = minDistX - Math.abs(dx);
          const overlapZ = minDistZ - Math.abs(dz);
          const invMassA = 1 / a.spec.mass;
          const invMassB = 1 / b.spec.mass;
          const invSum = invMassA + invMassB;

          if (overlapX < overlapZ) {
            const nx = dx >= 0 ? 1 : -1;
            const sepA = overlapX * (invMassA / invSum);
            const sepB = overlapX * (invMassB / invSum);
            a.x -= nx * sepA;
            b.x += nx * sepB;

            const relVx = b.vx - a.vx;
            const approach = relVx * nx;
            const ramBoost = 6.2 * (0.5 + 0.5 * Math.max(a.spec.aggression, b.spec.aggression));
            const impulse = (approach < 0 ? -1.45 * approach : 0) + ramBoost;

            a.vx -= nx * impulse * (invMassA / invSum);
            b.vx += nx * impulse * (invMassB / invSum);
            a.bodyRoll += nx * 0.16;
            b.bodyRoll -= nx * 0.16;
            a.shoveCooldown = 0.48;
            b.shoveCooldown = 0.48;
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
            const nudgeSide = dx >= 0 ? 1 : -1;
            a.vx -= nudgeSide * 3.6 * (invMassA / invSum);
            b.vx += nudgeSide * 3.6 * (invMassB / invSum);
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
  }
}

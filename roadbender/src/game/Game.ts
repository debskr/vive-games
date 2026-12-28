import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import GUI from 'lil-gui';

import { createRenderer, resizeRenderer } from '../core/Renderer';
import { GameLoop } from '../core/Loop';
import { InputController } from '../core/InputController';
import { SeededRng } from '../utils/random';
import { BendingRoad, RoadSample } from '../world/BendingRoad';
import { CanyonWorld } from '../world/CanyonWorld';
import { HazardCubeManager } from '../entities/HazardCubes';
import {
  CollisionEvent,
  CubeHitEvent,
  DriftEmitEvent,
  VehicleManager,
  WreckEvent,
} from '../entities/VehicleManager';
import { VfxSystem } from '../vfx/VfxSystem';
import { ImpactPostPass } from '../vfx/ImpactPostPass';
import { FeelSystem } from '../systems/FeelSystem';
import { AudioSystem } from '../systems/AudioSystem';
import { Hud } from '../systems/Hud';
import { GamePhase, RoadbenderDiagnostics } from '../vite-env';

const BASE_FOV = 54;
const FIXED_DT = 1 / 60;
const CUBE_COOLDOWN_SEC = 0.55;
const COMBO_WINDOW_SEC = 5.0;

export class Game {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly impactPass: ImpactPostPass;
  private readonly pmremEnv: THREE.WebGLRenderTarget;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly maxDpr: number;

  private readonly rng = new SeededRng(2026);
  private readonly road: BendingRoad;
  private readonly canyon: CanyonWorld;
  private readonly hazardCubes: HazardCubeManager;
  private readonly vehicles: VehicleManager;
  private readonly vfx: VfxSystem;
  private readonly feel = new FeelSystem();
  private readonly audio = new AudioSystem();
  private readonly input: InputController;
  private readonly hud: Hud;
  private readonly loop: GameLoop;
  private debugGui: GUI | null = null;

  // Game state
  private phase: GamePhase = 'title';
  private convoySize: 12 | 20 = 12;
  private elapsedSec = 0;
  private simTime = 0;
  private frameCount = 0;
  private score = 0;
  private combo = 0;
  private maxCombo = 1;
  private comboTimer = 0;
  private cubeCharge = 1;
  private finishDelayTimer = -1;
  private pausedForScreenshot = false;
  private fpsSmooth = 60;

  // Reverse-chase camera smoothing (anchored at road head looking back at oncoming pack!)
  private camX = 0;
  private camY = 14;
  private camLookX = 0;
  private camLookY = 2;
  private readonly backSample: RoadSample = {
    centerX: 0,
    y: 2,
    tangentX: 0,
    slopeY: 0,
    curvature: 0,
    crestCurvature: 0,
    bankAngle: 0,
    halfWidth: 7.4,
    vergeHalfWidth: 9.05,
  };
  private readonly projScratch = new THREE.Vector3();

  // Reusable per-tick event buffers
  private readonly collisionBuf: CollisionEvent[] = [];
  private readonly driftBuf: DriftEmitEvent[] = [];
  private readonly cubeHitBuf: CubeHitEvent[] = [];
  private readonly wreckBuf: WreckEvent[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = createRenderer(canvas);
    this.renderer.toneMappingExposure = 1.02;

    const isMobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 820;
    const gl = this.renderer.getContext();
    const dbgInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = String(
      (dbgInfo ? gl.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL) : '') ||
        gl.getParameter(gl.RENDERER) ||
        '',
    );
    const isSoftwareRenderer = /swiftshader|llvmpipe|software/i.test(rendererStr);
    this.maxDpr = isSoftwareRenderer ? 1 : isMobile ? 1.5 : 2;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xb66a44, 0.0028);

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 16 / 9, 0.5, 580);
    this.camera.position.set(0, 14, 21);
    this.camera.lookAt(0, 2, -38);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmremEnv = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.pmremEnv.texture;
    this.scene.environmentIntensity = 0.8;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0x9bc8ff, 0x6b3a24, 0.88);
    this.scene.add(hemi);

    const shadowRes = isSoftwareRenderer || isMobile ? 1024 : 2048;
    this.sunLight = new THREE.DirectionalLight(0xffcb8c, 2.35);
    this.sunLight.position.set(-48, 56, 25);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 220;
    this.sunLight.shadow.camera.left = -64;
    this.sunLight.shadow.camera.right = 64;
    this.sunLight.shadow.camera.top = 64;
    this.sunLight.shadow.camera.bottom = -64;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight, this.sunLight.target);

    const rimFill = new THREE.DirectionalLight(0x6eb8ff, 0.62);
    rimFill.position.set(42, 24, -40);
    this.scene.add(rimFill);

    // World, Extruded 3D Road, Kinetic Cubes, Head-On Convoy, VFX
    this.canyon = new CanyonWorld(this.rng);
    this.road = new BendingRoad();
    this.hazardCubes = new HazardCubeManager();
    this.vehicles = new VehicleManager(this.rng);
    this.vfx = new VfxSystem(this.rng);

    this.scene.add(
      this.canyon.group,
      this.road.group,
      this.hazardCubes.group,
      this.vehicles.group,
      this.vfx.group,
    );

    // HalfFloatType HDR Composer + Selective Bloom + ImpactPostPass
    const initResize = resizeRenderer(this.renderer, this.camera, this.maxDpr);
    const rt = new THREE.WebGLRenderTarget(initResize.width, initResize.height, {
      type: THREE.HalfFloatType,
      samples: this.renderer.capabilities.isWebGL2 && !isMobile && !isSoftwareRenderer ? 4 : 0,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.setPixelRatio(initResize.dpr);
    this.composer.setSize(initResize.width, initResize.height);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(initResize.width * 0.5)), Math.max(1, Math.floor(initResize.height * 0.5))),
      0.28,
      0.26,
      1.15,
    );
    this.impactPass = new ImpactPostPass();
    this.impactPass.setAspect(initResize.width / Math.max(1, initResize.height));
    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.impactPass.pass);
    this.composer.addPass(outputPass);

    // Input & HUD
    this.input = new InputController(this.canvas, {
      onPauseToggle: () => this.togglePause(),
      onMuteToggle: () => this.toggleMute(),
      onRestart: () => {
        if (this.phase === 'playing' || this.phase === 'gameover' || this.phase === 'paused') {
          this.startNewRun(this.convoySize);
        }
      },
    });

    this.hud = new Hud({
      onStart: (size) => this.startNewRun(size),
      onResume: () => this.togglePause(),
      onRestart: () => this.startNewRun(this.convoySize),
      onReturnTitle: () => this.returnToTitle(),
      onPauseClick: () => this.togglePause(),
      onMuteClick: () => this.toggleMute(),
      onDropCubeClick: () => this.input.queueDropCube(0),
    });
    this.input.attachTouchControls(this.hud.touchPadEl, this.hud.touchCubeBtn);

    // Boot live head-on attract scene behind title screen
    this.vehicles.setupConvoy(12, this.road);
    this.hud.setPhase('title');

    this.setupTestHooks();
    if (new URLSearchParams(window.location.search).get('debug') === '1') {
      this.setupDebugGui();
    }

    this.loop = new GameLoop(
      FIXED_DT,
      (dt) => this.fixedUpdate(dt),
      (realDt) => this.renderFrame(realDt),
    );
  }

  start(): void {
    this.loop.start();
  }

  private startNewRun(convoySize: 12 | 20): void {
    this.audio.unlock();
    this.convoySize = convoySize;
    this.phase = 'playing';
    this.elapsedSec = 0;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 1;
    this.comboTimer = 0;
    this.cubeCharge = 1;
    this.finishDelayTimer = -1;

    this.input.resetTransient();
    this.road.reset();
    this.hazardCubes.reset();
    this.vfx.reset();
    this.feel.reset();
    this.impactPass.reset();
    this.vehicles.setupConvoy(convoySize, this.road);

    this.camX = this.road.getHeadX();
    this.camY = this.road.getHeadY() + 12.5;
    this.camLookX = this.road.getHeadX();
    this.camLookY = this.road.getHeadY();

    this.hud.clearKillFeed();
    this.hud.initPips(this.vehicles.getStatusPips());
    this.hud.setPhase('playing');
    this.syncHud();
  }

  private returnToTitle(): void {
    this.phase = 'title';
    this.finishDelayTimer = -1;
    this.road.reset();
    this.hazardCubes.reset();
    this.vfx.reset();
    this.feel.reset();
    this.impactPass.reset();
    this.vehicles.setupConvoy(this.hud.getSelectedConvoySize(), this.road);
    this.hud.setPhase('title');
  }

  private togglePause(): void {
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.hud.setPhase('paused');
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.hud.setPhase('playing');
    }
  }

  private toggleMute(): void {
    this.audio.unlock();
    const muted = this.audio.toggleMute();
    this.hud.setMuted(muted);
  }

  private fixedUpdate(rawDt: number): void {
    if (this.pausedForScreenshot || this.phase === 'paused') {
      this.audio.updateContinuous(false, 0, 0, 0);
      return;
    }

    const dt = this.feel.stepSimulationDelta(rawDt);
    this.simTime += dt;

    let steerX = 0;
    let steerY = 0;
    let slowPace = false;
    const isDemo = this.phase === 'title' || this.phase === 'gameover';

    if (this.phase === 'playing') {
      this.elapsedSec += dt;
      const inputState = this.input.sample();
      steerX = inputState.steerX;
      steerY = inputState.steerY;
      slowPace = inputState.slowPace;

      this.cubeCharge = Math.min(1, this.cubeCharge + dt / CUBE_COOLDOWN_SEC);

      if (inputState.dropCubeTriggered && this.cubeCharge >= 0.99) {
        this.cubeCharge = 0;
        const pos = this.hazardCubes.spawnOnRoad(this.road, inputState.dropLaneX);
        this.vfx.emitTireSmoke(pos.x, pos.y - 1.2, pos.z, 0.5, false);
        this.audio.playWhipSnap();
      }

      if (this.comboTimer > 0) {
        this.comboTimer = Math.max(0, this.comboTimer - dt);
        if (this.comboTimer === 0) this.combo = 0;
      }
    } else if (this.phase === 'title') {
      // Scenic rolling hills & gentle curves in attract mode with oncoming headlights!
      steerX = Math.sin(this.simTime * 0.65) * 0.45;
      steerY = Math.sin(this.simTime * 0.92) * 0.42;
    } else {
      steerX = Math.sin(this.simTime * 0.4) * 0.3;
      steerY = Math.cos(this.simTime * 0.5) * 0.25;
    }

    // 1. Extrude 3D highway ribbon (curves + hills/drops!)
    this.road.update(dt, steerX, steerY, slowPace);
    this.canyon.update(dt, this.simTime, this.road.getRoadSpeed(), this.road.getHeadX());
    this.hazardCubes.update(dt, this.road);

    // 2. Simulate oncoming chasing pack
    this.collisionBuf.length = 0;
    this.driftBuf.length = 0;
    this.cubeHitBuf.length = 0;
    this.wreckBuf.length = 0;

    this.vehicles.update(
      dt,
      this.road,
      this.hazardCubes,
      isDemo,
      this.collisionBuf,
      this.driftBuf,
      this.cubeHitBuf,
      this.wreckBuf,
    );

    // 3. Emit VFX & Audio
    for (const c of this.collisionBuf) {
      this.vfx.emitCollisionSparks(c.x, c.y, c.z, c.intensity, c.isEdgeScrape);
      if (!isDemo) {
        this.audio.playCollision(c.intensity);
        if (!c.isEdgeScrape && c.intensity > 0.6) {
          this.feel.addTrauma(0.11);
        }
      }
    }

    for (const h of this.cubeHitBuf) {
      this.vfx.emitCubeShatter(h.x, h.y, h.z);
      if (!isDemo) {
        this.audio.playCollision(1.2);
        this.feel.addTrauma(0.24);
        this.feel.punchFov(2.8);
      }
    }

    for (const d of this.driftBuf) {
      if (d.isBackfire) {
        this.vfx.emitExhaustBackfire(d.x, d.y, d.z);
      } else {
        this.vfx.emitTireSmoke(d.x, d.y, d.z, d.intensity, d.isCurb);
      }
    }

    for (const w of this.wreckBuf) {
      this.handleVehicleWreck(w);
    }

    // 4. Transition to Game Over once the last car explodes
    if (this.phase === 'playing' && this.finishDelayTimer >= 0) {
      this.finishDelayTimer -= rawDt;
      if (this.finishDelayTimer <= 0) {
        this.finishDelayTimer = -1;
        this.phase = 'gameover';
        this.hud.showGameOver({
          score: this.score,
          elapsedSec: this.elapsedSec,
          maxCombo: this.maxCombo,
          totalConvoy: this.vehicles.getTotalConvoy(),
          breakdown: this.vehicles.getClassWreckBreakdown(),
        });
        this.hud.setPhase('gameover');
      }
    }

    const intensity = this.road.getCurveIntensity();
    this.vfx.update(dt, this.camera, this.road.getRoadSpeed(), intensity);
    this.impactPass.update(rawDt, intensity * 0.7);
    this.audio.updateContinuous(
      this.phase === 'playing',
      this.road.getRoadSpeed(),
      intensity,
      this.vehicles.getMaxDriftIntensity(),
    );

    if (this.phase === 'playing') {
      this.syncHud();
    }
  }

  private handleVehicleWreck(w: WreckEvent): void {
    const massScale =
      w.classId === 'truck' || w.classId === 'bus' ? 1.45 : w.classId === 'suv' || w.classId === 'pickup' ? 1.15 : 0.95;
    this.vfx.emitCanyonExplosion(w.x, w.y, w.z, massScale);

    if (this.phase !== 'playing') return;

    this.combo += 1;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboTimer = COMBO_WINDOW_SEC;

    const styleBonus = (w.wasCubeHit ? 180 : 0) + (w.wasAirborne ? 150 : 0) + (w.wasPackShove ? 120 : 0);
    const awarded = (w.scoreValue + styleBonus) * this.combo;
    this.score += awarded;

    this.projScratch.set(w.x, w.y, w.z).project(this.camera);
    const sx = (this.projScratch.x + 1) * 0.5;
    const sy = (this.projScratch.y + 1) * 0.5;

    const isFinalCar = w.remainingAfter <= 0;
    this.feel.addTrauma(isFinalCar ? 0.78 : 0.44);
    this.feel.hitstop(isFinalCar ? 240 : 60, isFinalCar ? 0.16 : 0.25);
    this.feel.punchFov(isFinalCar ? 8 : 4.0);
    this.impactPass.triggerImpact(sx, sy, isFinalCar ? 1.25 : 0.85, 0xff6b26);
    this.audio.playExplosion(this.combo);

    const tag = w.wasCubeHit ? 'CUBE FLIP' : w.wasAirborne ? 'AIR LAUNCH' : w.wasPackShove ? 'PACK SHOVE' : 'CLIFF DROP';
    const comboStr = this.combo >= 2 ? ` · x${this.combo}` : '';
    this.hud.pushKillToast(`<strong>${w.label}</strong> ${tag} +${awarded}${comboStr}`);

    if (isFinalCar && this.finishDelayTimer < 0) {
      this.finishDelayTimer = 0.85;
    }
  }

  private updateCamera(realDt: number): void {
    // Signature "You Are The Road" Reverse-Chase Perspective:
    // Camera rides just ahead of the leading road head (+Z) looking BACKWARDS (-Z)
    // along the extruded curves & hills as all vehicles chase head-on toward you!
    const headX = this.road.getHeadX();
    const headY = this.road.getHeadY();
    this.road.sampleAtZ(-34, this.backSample);

    const isPortrait = this.camera.aspect < 0.85;
    const camHeight = isPortrait ? 14.8 : 11.8;
    const camDistZ = isPortrait ? 24.0 : 20.5;

    const targetCamX = headX * 0.88 + this.backSample.centerX * 0.12;
    const targetCamY = headY + camHeight;
    const targetLookX = headX * 0.45 + this.backSample.centerX * 0.55;
    const targetLookY = headY * 0.35 + this.backSample.y * 0.65 + 1.2;

    const smooth = Math.min(1, realDt * 6.5);
    this.camX += (targetCamX - this.camX) * smooth;
    this.camY += (targetCamY - this.camY) * smooth;
    this.camLookX += (targetLookX - this.camLookX) * smooth;
    this.camLookY += (targetLookY - this.camLookY) * smooth;

    this.camera.position.set(this.camX, this.camY, camDistZ);
    this.camera.lookAt(this.camLookX, this.camLookY, -36);
    this.camera.rotation.z = this.road.getHeadBank() * 0.24;

    // Keep shadow map frustum locked onto the oncoming pack corridor
    this.sunLight.target.position.set(this.camLookX, this.camLookY, -32);
    this.sunLight.position.set(this.camLookX - 46, this.camLookY + 54, 18);

    this.feel.applyCameraFeel(realDt, this.camera, BASE_FOV + Math.min(4.5, this.road.getCurveIntensity() * 2.6));
  }

  private renderFrame(realDt: number): void {
    const resize = resizeRenderer(this.renderer, this.camera, this.maxDpr);
    if (resize.resized) {
      this.composer.setPixelRatio(resize.dpr);
      this.composer.setSize(resize.width, resize.height);
      this.bloomPass.setSize(
        Math.max(1, Math.floor(resize.width * 0.5)),
        Math.max(1, Math.floor(resize.height * 0.5)),
      );
      this.impactPass.setAspect(resize.width / Math.max(1, resize.height));
    }

    this.updateCamera(realDt);
    this.composer.render();

    this.frameCount += 1;
    const instFps = 1 / Math.max(0.001, realDt);
    this.fpsSmooth = this.fpsSmooth * 0.9 + instFps * 0.1;
    this.publishDiagnostics();
  }

  private syncHud(): void {
    const counts = this.vehicles.getCounts();
    this.hud.updateHud({
      remaining: counts.remaining,
      total: this.vehicles.getTotalConvoy(),
      score: this.score,
      combo: this.combo,
      elapsedSec: this.elapsedSec,
      roadSpeed: this.road.getRoadSpeed(),
      steerX: this.road.getSteerX(),
      steerY: this.road.getSteerY(),
      cubeCharge: this.cubeCharge,
      pips: this.vehicles.getStatusPips(),
    });
  }

  private publishDiagnostics(): void {
    const counts = this.vehicles.getCounts();
    const diag: RoadbenderDiagnostics = {
      frame: this.frameCount,
      phase: this.phase,
      elapsedSec: Number(this.elapsedSec.toFixed(2)),
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      totalConvoy: this.vehicles.getTotalConvoy(),
      remainingCars: counts.remaining,
      activeCars: counts.active,
      fallingCars: counts.falling,
      wreckedCars: counts.wrecked,
      roadBend: Number(this.road.getSteerX().toFixed(3)),
      roadWhipEnergy: Number(this.road.getCurveIntensity().toFixed(3)),
      roadSpeed: Number(this.road.getRoadSpeed().toFixed(1)),
      whipCharge: Number(this.cubeCharge.toFixed(2)),
      fps: Math.round(this.fpsSmooth),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
    };
    window.__THREE_GAME_DIAGNOSTICS__ = diag;
  }

  private setupTestHooks(): void {
    window.__THREE_GAME_TEST_HOOKS__ = {
      seed: (seed: number) => {
        this.rng.reseed(seed);
      },
      setState: async (state) => {
        this.pausedForScreenshot = false;
        if (state === 'title') {
          this.returnToTitle();
        } else if (state === 'playing') {
          this.startNewRun(12);
          for (let i = 0; i < 36; i += 1) {
            this.road.update(FIXED_DT, Math.sin(i * 0.08) * 0.55, Math.sin(i * 0.1) * 0.45, false);
            this.fixedUpdate(FIXED_DT);
          }
        } else if (state === 'whip') {
          // Showcase state: sculpted uphill-to-downhill curve + glowing green cubes + mid-air flipping car!
          this.startNewRun(12);
          for (let i = 0; i < 50; i += 1) {
            const sx = i < 25 ? 0.55 : -0.65;
            const sy = i < 22 ? 0.72 : -0.78;
            this.road.update(FIXED_DT, sx, sy, false);
          }
          this.hazardCubes.spawnOnRoad(this.road, -0.35);
          this.hazardCubes.spawnOnRoad(this.road, 0.2);
          this.vehicles.triggerShowcaseFlip(this.road);
          this.vfx.emitCubeShatter(this.road.getHeadX() - 2, this.road.getHeadY() + 1, -22);
          for (let i = 0; i < 10; i += 1) this.fixedUpdate(FIXED_DT);
        } else if (state === 'gameover') {
          this.startNewRun(12);
          const wrecks = this.vehicles.forceWreckAll();
          this.score = wrecks.reduce((acc, w) => acc + w.scoreValue, 0) * 2;
          this.maxCombo = 4;
          this.elapsedSec = 54.2;
          this.phase = 'gameover';
          this.hud.showGameOver({
            score: this.score,
            elapsedSec: this.elapsedSec,
            maxCombo: this.maxCombo,
            totalConvoy: this.vehicles.getTotalConvoy(),
            breakdown: this.vehicles.getClassWreckBreakdown(),
          });
          this.hud.setPhase('gameover');
        }
        this.renderFrame(FIXED_DT);
      },
      setPausedForScreenshot: (paused: boolean) => {
        this.pausedForScreenshot = paused;
      },
      setReducedMotion: (enabled: boolean) => {
        this.feel.setReducedMotion(enabled);
        this.impactPass.setReducedMotion(enabled);
      },
      triggerWhipSnap: () => {
        this.cubeCharge = 1;
        this.input.queueDropCube(0);
      },
      stepFrames: (count: number) => {
        this.loop.stepManually(count);
      },
    };
  }

  private setupDebugGui(): void {
    const gui = new GUI({ title: 'Roadbender Debug' });
    this.debugGui = gui;
    const params = {
      bloomStrength: this.bloomPass.strength,
      bloomThreshold: this.bloomPass.threshold,
      exposure: this.renderer.toneMappingExposure,
      dropCube: () => {
        this.cubeCharge = 1;
        this.input.queueDropCube(0);
      },
    };
    gui.add(params, 'bloomStrength', 0, 1.2, 0.02).onChange((v: number) => {
      this.bloomPass.strength = v;
    });
    gui.add(params, 'bloomThreshold', 0.5, 1.5, 0.02).onChange((v: number) => {
      this.bloomPass.threshold = v;
    });
    gui.add(params, 'exposure', 0.6, 1.6, 0.02).onChange((v: number) => {
      this.renderer.toneMappingExposure = v;
    });
    gui.add(params, 'dropCube').name('Drop Green Flip Cube');
  }

  dispose(): void {
    this.loop.stop();
    this.input.dispose();
    this.audio.dispose();
    this.road.dispose();
    this.canyon.dispose();
    this.hazardCubes.dispose();
    this.vehicles.dispose();
    this.vfx.dispose();
    this.pmremEnv.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.debugGui?.destroy();
  }
}

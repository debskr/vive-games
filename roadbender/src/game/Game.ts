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
import {
  CollisionEvent,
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

const BASE_FOV = 56;
const FIXED_DT = 1 / 60;
const WHIP_COOLDOWN_SEC = 3.2;
const COMBO_WINDOW_SEC = 4.6;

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

  private readonly rng = new SeededRng(2026);
  private readonly road: BendingRoad;
  private readonly canyon: CanyonWorld;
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
  private convoySize: 16 | 24 = 16;
  private elapsedSec = 0;
  private simTime = 0;
  private frameCount = 0;
  private score = 0;
  private combo = 0;
  private maxCombo = 1;
  private comboTimer = 0;
  private whipCharge = 1;
  private finishDelayTimer = -1;
  private pausedForScreenshot = false;
  private fpsSmooth = 60;

  // Camera smoothing scratch
  private camX = 0;
  private camLookX = 0;
  private readonly packFocus = new THREE.Vector3();
  private readonly midSample: RoadSample = {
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
  private readonly projScratch = new THREE.Vector3();

  // Reusable per-tick event arrays (zero GC allocations)
  private readonly collisionBuf: CollisionEvent[] = [];
  private readonly driftBuf: DriftEmitEvent[] = [];
  private readonly wreckBuf: WreckEvent[] = [];

  private readonly maxDpr: number;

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
    this.scene.fog = new THREE.FogExp2(0xb66a44, 0.0025);

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 16 / 9, 0.5, 580);
    this.camera.position.set(0, 17.5, 16.5);
    this.camera.lookAt(0, 0, -42);

    // RoomEnvironment IBL for realistic metallic clearcoat paint & glass reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmremEnv = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.pmremEnv.texture;
    this.scene.environmentIntensity = 0.78;
    pmrem.dispose();

    // Golden-Hour Coastal Canyon Lighting Rig
    const hemi = new THREE.HemisphereLight(0x9bc8ff, 0x6b3a24, 0.85);
    this.scene.add(hemi);

    const shadowRes = isSoftwareRenderer || isMobile ? 1024 : 2048;
    this.sunLight = new THREE.DirectionalLight(0xffcb8c, 2.35);
    this.sunLight.position.set(-48, 52, -45);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 210;
    this.sunLight.shadow.camera.left = -56;
    this.sunLight.shadow.camera.right = 56;
    this.sunLight.shadow.camera.top = 56;
    this.sunLight.shadow.camera.bottom = -56;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight, this.sunLight.target);

    // Subtle cool canyon rim fill light from opposite flank
    const rimFill = new THREE.DirectionalLight(0x6eb8ff, 0.62);
    rimFill.position.set(42, 22, 30);
    this.scene.add(rimFill);

    // World, Dynamic Road, Vehicles, VFX
    this.canyon = new CanyonWorld(this.rng);
    this.road = new BendingRoad();
    this.vehicles = new VehicleManager(this.rng);
    this.vfx = new VfxSystem(this.rng);

    this.scene.add(this.canyon.group, this.road.group, this.vehicles.group, this.vfx.group);

    // HalfFloatType HDR EffectComposer + Selective Bloom + ImpactPostPass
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
      onWhipClick: () => this.input.queueWhipSnap(),
    });
    this.input.attachTouchControls(this.hud.touchSliderEl, this.hud.touchWhipBtn);

    // Start live animated background scene on Title screen
    this.vehicles.setupConvoy(16, this.road);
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

  private startNewRun(convoySize: 16 | 24): void {
    this.audio.unlock();
    this.convoySize = convoySize;
    this.phase = 'playing';
    this.elapsedSec = 0;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 1;
    this.comboTimer = 0;
    this.whipCharge = 1;
    this.finishDelayTimer = -1;
    this.camX = 0;
    this.camLookX = 0;

    this.input.resetTransient();
    this.road.reset();
    this.vfx.reset();
    this.feel.reset();
    this.impactPass.reset();
    this.vehicles.setupConvoy(convoySize, this.road);

    this.hud.clearKillFeed();
    this.hud.initPips(this.vehicles.getStatusPips());
    this.hud.setPhase('playing');
    this.syncHud();
  }

  private returnToTitle(): void {
    this.phase = 'title';
    this.finishDelayTimer = -1;
    this.road.reset();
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

    let bendInput = 0;
    let paceDelta = 0;
    const isDemo = this.phase === 'title' || this.phase === 'gameover';

    if (this.phase === 'playing') {
      this.elapsedSec += dt;
      const inputState = this.input.sample();
      bendInput = inputState.bendTarget;
      paceDelta = inputState.paceDelta;

      // Recharge Whip-Snap shockwave
      this.whipCharge = Math.min(1, this.whipCharge + dt / WHIP_COOLDOWN_SEC);

      if (inputState.whipSnapTriggered && this.whipCharge >= 0.99) {
        this.whipCharge = 0;
        this.road.triggerWhipSnap(bendInput);
        this.feel.addTrauma(0.42);
        this.feel.punchFov(5.2);
        this.impactPass.triggerImpact(0.5, 0.56, 0.85, 0xffaa44);
        this.audio.playWhipSnap();
      }

      if (this.comboTimer > 0) {
        this.comboTimer = Math.max(0, this.comboTimer - dt);
        if (this.comboTimer === 0) {
          this.combo = 0;
        }
      }
    } else if (this.phase === 'title') {
      // Dramatic living attract-mode S-curves on the Title screen!
      bendInput = Math.sin(this.simTime * 0.72) * 0.62 + Math.sin(this.simTime * 1.45) * 0.22;
      paceDelta = 0.25;
    } else {
      // Gentle cinematic road sway behind Game Over screen
      bendInput = Math.sin(this.simTime * 0.45) * 0.35;
      paceDelta = -0.3;
    }

    // Update Bending Road & Canyon Environment
    this.road.update(dt, this.simTime, bendInput, paceDelta);
    this.canyon.update(dt, this.simTime, this.road.getRoadSpeed());

    // Simulate Drifting & Fighting Convoy Vehicles
    this.collisionBuf.length = 0;
    this.driftBuf.length = 0;
    this.wreckBuf.length = 0;

    this.vehicles.update(dt, this.road, isDemo, this.collisionBuf, this.driftBuf, this.wreckBuf);

    // Emit VFX & Audio from simulation events
    for (const c of this.collisionBuf) {
      this.vfx.emitCollisionSparks(c.x, c.y, c.z, c.intensity, c.isEdgeScrape);
      if (!isDemo) {
        this.audio.playCollision(c.intensity);
        if (!c.isEdgeScrape && c.intensity > 0.6) {
          this.feel.addTrauma(0.11);
        }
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

    // Check delayed transition to Game Over once the final vehicle detonates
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

    // Update VFX, Optical Post-Pass & Continuous Motorsport Audio
    const whipEnergy = this.road.getWhipEnergy();
    this.vfx.update(dt, this.camera, this.road.getRoadSpeed(), whipEnergy);
    this.impactPass.update(rawDt, whipEnergy);
    this.audio.updateContinuous(
      this.phase === 'playing',
      this.road.getRoadSpeed(),
      whipEnergy,
      this.vehicles.getMaxDriftIntensity(),
    );

    if (this.phase === 'playing') {
      this.syncHud();
    }
  }

  private handleVehicleWreck(w: WreckEvent): void {
    const massScale = w.classId === 'truck' || w.classId === 'bus' ? 1.45 : w.classId === 'suv' || w.classId === 'pickup' ? 1.15 : 0.95;
    this.vfx.emitCanyonExplosion(w.x, w.y, w.z, massScale);

    if (this.phase !== 'playing') return;

    this.combo += 1;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboTimer = COMBO_WINDOW_SEC;

    // Bonus Whip-Snap recharge on every takedown to reward aggressive chaining!
    this.whipCharge = Math.min(1, this.whipCharge + 0.3);

    const styleBonus = (w.wasWhipped ? 120 : 0) + (w.wasPackShove ? 150 : 0);
    const awarded = (w.scoreValue + styleBonus) * this.combo;
    this.score += awarded;

    // Project explosion to screen UV for targeted optical shockwave ripple
    this.projScratch.set(w.x, w.y, w.z).project(this.camera);
    const sx = (this.projScratch.x + 1) * 0.5;
    const sy = (this.projScratch.y + 1) * 0.5;

    const isFinalCar = w.remainingAfter <= 0;
    this.feel.addTrauma(isFinalCar ? 0.78 : 0.45);
    this.feel.hitstop(isFinalCar ? 240 : 65, isFinalCar ? 0.16 : 0.25);
    this.feel.punchFov(isFinalCar ? 8 : 4.2);
    this.impactPass.triggerImpact(sx, sy, isFinalCar ? 1.25 : 0.85, 0xff6b26);
    this.audio.playExplosion(this.combo);

    const tag = w.wasPackShove ? 'PACK SHOVE' : w.wasWhipped ? 'WHIPLASH' : 'CLIFF DROP';
    const comboStr = this.combo >= 2 ? ` · x${this.combo}` : '';
    this.hud.pushKillToast(`<strong>${w.label}</strong> ${tag} +${awarded}${comboStr}`);

    if (isFinalCar && this.finishDelayTimer < 0) {
      this.finishDelayTimer = 0.85;
    }
  }

  private updateCamera(realDt: number): void {
    this.road.sampleAtZ(-44, this.midSample);
    this.vehicles.getPackFocusPoint(this.packFocus);

    const bend = this.road.getBendNormalized();
    const targetCamX = this.midSample.centerX * 0.24 - bend * 2.2;
    const targetLookX = this.midSample.centerX * 0.62 + this.packFocus.x * 0.2;

    const smooth = Math.min(1, realDt * 4.8);
    this.camX += (targetCamX - this.camX) * smooth;
    this.camLookX += (targetLookX - this.camLookX) * smooth;

    const isPortrait = this.camera.aspect < 0.85;
    const camY = isPortrait ? 21.5 : 17.2;
    const camZ = isPortrait ? 20.5 : 15.8;

    this.camera.position.set(this.camX, camY, camZ);
    this.camera.lookAt(this.camLookX, 0.8, -46);
    // Subtle thrilling camera Dutch roll matching road bend
    this.camera.rotation.z = -bend * 0.055;

    // Keep shadow frustum centered on the active pack corridor
    this.sunLight.target.position.set(this.midSample.centerX * 0.5, 0, -40);
    this.sunLight.position.set(this.midSample.centerX * 0.5 - 46, 52, -82);

    this.feel.applyCameraFeel(realDt, this.camera, BASE_FOV + Math.min(5, this.road.getWhipEnergy() * 3.5));
  }

  private renderFrame(realDt: number): void {
    const resize = resizeRenderer(this.renderer, this.camera, this.maxDpr);
    if (resize.resized) {
      this.composer.setPixelRatio(resize.dpr);
      this.composer.setSize(resize.width, resize.height);
      this.bloomPass.setSize(Math.max(1, Math.floor(resize.width * 0.5)), Math.max(1, Math.floor(resize.height * 0.5)));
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
      bendNorm: this.road.getBendNormalized(),
      whipCharge: this.whipCharge,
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
      roadBend: Number(this.road.getBendNormalized().toFixed(3)),
      roadWhipEnergy: Number(this.road.getWhipEnergy().toFixed(3)),
      roadSpeed: Number(this.road.getRoadSpeed().toFixed(1)),
      whipCharge: Number(this.whipCharge.toFixed(2)),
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
          this.startNewRun(16);
          for (let i = 0; i < 30; i += 1) this.fixedUpdate(FIXED_DT);
        } else if (state === 'whip') {
          this.startNewRun(16);
          for (let i = 0; i < 20; i += 1) {
            this.road.update(FIXED_DT, this.simTime + i * FIXED_DT, 0.95, 0.8);
          }
          this.road.triggerWhipSnap(-1);
          this.feel.addTrauma(0.35);
          this.impactPass.triggerImpact(0.5, 0.54, 0.9, 0xffaa44);
          this.vfx.emitCanyonExplosion(-14, -10, -44, 1.35);
          for (let i = 0; i < 12; i += 1) this.fixedUpdate(FIXED_DT);
        } else if (state === 'gameover') {
          this.startNewRun(16);
          const wrecks = this.vehicles.forceWreckAll();
          this.score = wrecks.reduce((acc, w) => acc + w.scoreValue, 0) * 2;
          this.maxCombo = 4;
          this.elapsedSec = 58.4;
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
        this.whipCharge = 1;
        this.input.queueWhipSnap();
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
      whipSnap: () => {
        this.whipCharge = 1;
        this.input.queueWhipSnap();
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
    gui.add(params, 'whipSnap').name('Trigger Whip-Snap');
  }

  dispose(): void {
    this.loop.stop();
    this.input.dispose();
    this.audio.dispose();
    this.road.dispose();
    this.canyon.dispose();
    this.vehicles.dispose();
    this.vfx.dispose();
    this.pmremEnv.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.debugGui?.destroy();
  }
}

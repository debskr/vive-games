import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

import { InputController } from '../core/InputController';
import { Loop } from '../core/Loop';
import { createRenderer, resizeRenderer } from '../core/Renderer';
import { Enemy, type EnemyKind } from '../entities/Enemy';
import { Pickup } from '../entities/Pickup';
import { Player } from '../entities/Player';
import { ProjectileManager } from '../entities/Projectile';
import { AudioSystem } from '../systems/AudioSystem';
import { CameraRig } from '../systems/CameraRig';
import { DebugTools, type DebugTuning } from '../systems/DebugTools';
import { FeelSystem } from '../systems/FeelSystem';
import { Hud } from '../systems/Hud';
import { VfxSystem } from '../systems/VfxSystem';
import { createSeededRandom } from '../utils/random';
import { createCitadelTextures, type CitadelTextures } from '../utils/textures';
import { createImpactPostPass } from '../vfx';
import type { GamePhase } from '../vite-env';
import { CitadelArena } from '../world/CitadelArena';

interface WaveDefinition {
  title: string;
  spawns: EnemyKind[];
  isBoss?: boolean;
}

const WAVES: readonly WaveDefinition[] = [
  {
    title: 'FIRST CONTACT',
    spawns: ['striker', 'striker', 'striker', 'striker', 'striker'],
  },
  {
    title: 'CITADEL CROSSFIRE',
    spawns: ['striker', 'striker', 'striker', 'striker', 'sentinel', 'sentinel'],
  },
  {
    title: 'ORBITAL MORTAR',
    spawns: ['striker', 'striker', 'striker', 'striker', 'sentinel', 'sentinel', 'mortar', 'mortar'],
  },
  {
    title: 'VANGUARD SURGE',
    spawns: [
      'striker',
      'striker',
      'striker',
      'striker',
      'striker',
      'striker',
      'sentinel',
      'sentinel',
      'sentinel',
      'mortar',
      'mortar',
      'mortar',
    ],
  },
  {
    title: 'SOLARIS DREADNOUGHT',
    spawns: ['dreadnought', 'striker', 'striker', 'striker'],
    isBoss: true,
  },
];

const BEST_SCORE_KEY = 'solaris-vanguard-best-score';
const BASE_FOV = 48;
const NOVA_RADIUS = 12.2;

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.1, 240);
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly impactPass: ShaderPass;
  private readonly envTexture: THREE.Texture;

  private readonly textures: CitadelTextures;
  private readonly arena: CitadelArena;
  private readonly player: Player;
  private readonly projectiles = new ProjectileManager();
  private readonly enemies: Enemy[] = [];
  private readonly pickups: Pickup[] = [];

  private readonly input: InputController;
  private readonly audio = new AudioSystem();
  private readonly feel = new FeelSystem();
  private readonly vfx: VfxSystem;
  private readonly cameraRig = new CameraRig(this.camera);
  private readonly hud: Hud;
  private readonly debugTools: DebugTools;
  private readonly loop: Loop;

  private readonly tuning: DebugTuning = {
    speed: 11.4,
    dashSpeed: 28.5,
    dashDuration: 0.21,
    dashCooldown: 1.35,
    acceleration: 15,
    fireInterval: 0.14,
    cameraLag: 0.12,
    exposure: 1.0,
    bloomStrength: 0.28,
    maxDpr: 2,
  };

  private phase: GamePhase = 'title';
  private frame = 0;
  private elapsed = 0;
  private realElapsed = 0;
  private score = 0;
  private bestScore = 0;
  private combo = 1;
  private maxCombo = 1;
  private comboTimer = 0;
  private kills = 0;
  private currentWave = 1;
  private nextWaveDelay = 0;

  private rng = createSeededRandom(42);
  private pausedForScreenshot = false;
  private reducedMotion = false;

  private readonly raycaster = new THREE.Raycaster();
  private readonly aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.9);
  private readonly tmpAimHit = new THREE.Vector3();
  private readonly tmpMuzzle = new THREE.Vector3();
  private readonly tmpLeftTrail = new THREE.Vector3();
  private readonly tmpRightTrail = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly isSoftwareRenderer: boolean;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const isMobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 820;

    this.renderer = createRenderer(canvas);
    this.renderer.toneMappingExposure = this.tuning.exposure;

    const gl = this.renderer.getContext();
    const dbgInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = String(
      (dbgInfo ? gl.getParameter(dbgInfo.UNMASKED_RENDERER_WEBGL) : '') ||
        gl.getParameter(gl.RENDERER) ||
        '',
    );
    this.isSoftwareRenderer = /swiftshader|llvmpipe|software/i.test(rendererStr);
    if (this.isSoftwareRenderer) {
      this.tuning.maxDpr = 1;
    } else if (isMobile) {
      this.tuning.maxDpr = 1.5;
    }

    // Neutral studio IBL via RoomEnvironment so PBR metals & clearcoat hulls gleam
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.85;
    pmrem.dispose();

    // Explicit HalfFloatType MSAA target preserves HDR > 1.0 values for selective bloom
    const initW = Math.max(1, Math.floor(canvas.clientWidth || window.innerWidth));
    const initH = Math.max(1, Math.floor(canvas.clientHeight || window.innerHeight));
    const hdrTarget = new THREE.WebGLRenderTarget(initW, initH, {
      type: THREE.HalfFloatType,
      samples: this.renderer.capabilities.isWebGL2 && !isMobile && !this.isSoftwareRenderer ? 4 : 0,
    });
    this.composer = new EffectComposer(this.renderer, hdrTarget);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.tuning.maxDpr));
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(initW * 0.5)), Math.max(1, Math.floor(initH * 0.5))),
      this.tuning.bloomStrength,
      0.24,
      1.38,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.impactPass = createImpactPostPass(initW / initH);
    this.composer.addPass(this.impactPass);

    // Load best score
    try {
      const saved = window.localStorage.getItem(BEST_SCORE_KEY);
      if (saved) this.bestScore = Math.max(0, Number.parseInt(saved, 10) || 0);
    } catch {
      // Ignore storage restrictions
    }

    // Textures, world, entities, VFX
    this.textures = createCitadelTextures();
    this.arena = new CitadelArena(this.textures);
    this.player = new Player(this.textures.contactShadow);
    this.vfx = new VfxSystem(isMobile || this.isSoftwareRenderer);

    this.setupLightingAndScene();

    // Input & UI
    this.input = new InputController(
      canvas,
      this.getEl('#touch-stick'),
      this.getEl('#touch-knob'),
      this.getEl('#fire-button'),
      this.getEl('#dash-button'),
      this.getEl('#nova-button'),
      {
        onPauseToggle: () => this.togglePause(),
        onMuteToggle: () => this.toggleMute(),
        onRestart: () => {
          if (this.phase === 'gameover' || this.phase === 'victory' || this.phase === 'paused') {
            this.startNewSortie();
          }
        },
        onUserGesture: () => this.audio.unlock(),
      },
    );

    this.hud = new Hud({
      onStart: () => {
        this.audio.unlock();
        this.startNewSortie();
      },
      onResume: () => this.setPaused(false),
      onRestart: () => {
        this.audio.unlock();
        this.startNewSortie();
      },
      onPauseToggle: () => this.togglePause(),
      onMuteToggle: () => this.toggleMute(),
    });

    this.debugTools = new DebugTools(this.tuning, () => {
      this.renderer.toneMappingExposure = this.tuning.exposure;
      this.bloomPass.strength = this.tuning.bloomStrength;
      this.syncResize();
    });

    this.loop = new Loop(
      (delta, elapsed) => this.update(delta, elapsed),
      () => this.render(),
    );

    this.syncResize();
    this.setupTitleShowcase();
    this.installTestHooks();
    this.updateHud();
    this.publishDiagnostics();
  }

  start(): void {
    this.loop.start();
  }

  dispose(): void {
    this.loop.stop();
    this.input.dispose();
    this.audio.dispose();
    this.debugTools.dispose();
    this.clearDynamicEntities();
    this.projectiles.dispose();
    this.vfx.dispose();
    this.player.dispose();
    this.arena.dispose();
    this.textures.dispose();
    this.envTexture.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    window.__THREE_GAME_DIAGNOSTICS__ = undefined;
    window.__THREE_GAME_TEST_HOOKS__ = undefined;
  }

  private setupLightingAndScene(): void {
    this.scene.background = new THREE.Color('#111829');
    this.scene.fog = new THREE.FogExp2('#151f33', 0.0085);

    // Sky/ground hemisphere fill
    const hemi = new THREE.HemisphereLight('#9bc2f2', '#262030', 0.88);
    this.scene.add(hemi);

    // Warm golden sunset key light matching sky sun direction
    const sun = new THREE.DirectionalLight('#ffd7a0', 2.05);
    sun.position.set(-16, 26, -24);
    sun.castShadow = true;
    const shadowSize = this.isSoftwareRenderer ? 1024 : 2048;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.camera.near = 4;
    sun.shadow.camera.far = 75;
    sun.shadow.camera.left = -24;
    sun.shadow.camera.right = 24;
    sun.shadow.camera.top = 24;
    sun.shadow.camera.bottom = -24;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    // Subtle cool cyan back-rim light from opposite side for ship silhouettes
    const rim = new THREE.DirectionalLight('#5cc0ff', 0.78);
    rim.position.set(18, 12, 20);
    this.scene.add(rim);

    this.scene.add(this.arena.group);
    this.scene.add(this.player.group);
    this.scene.add(this.player.aimReticle);
    this.scene.add(this.projectiles.group);
    this.scene.add(this.vfx.group);
  }

  private setupTitleShowcase(): void {
    this.phase = 'title';
    this.clearDynamicEntities();
    this.player.reset();
    this.player.group.position.set(0, 0, 0);
    this.player.aimReticle.visible = false;
    this.vfx.reset(this.player.group.position);
    this.vfx.resetPostPass(this.impactPass);
    this.hud.hideWaveBanner();
    this.audio.setAmbientIntensity(false);
  }

  private startNewSortie(startingWave = 1): void {
    this.clearDynamicEntities();
    this.feel.reset();
    this.player.reset();
    this.player.aimReticle.visible = true;
    this.vfx.reset(this.player.group.position);
    this.vfx.resetPostPass(this.impactPass);

    this.phase = 'playing';
    this.elapsed = 0;
    this.score = 0;
    this.combo = 1;
    this.maxCombo = 1;
    this.comboTimer = 0;
    this.kills = 0;
    this.currentWave = startingWave;
    this.nextWaveDelay = 0;

    this.spawnWave(this.currentWave);
    this.cameraRig.snapTo(this.player.group.position);
    this.audio.setAmbientIntensity(true);
    this.updateHud();
    this.publishDiagnostics();
  }

  private togglePause(): void {
    if (this.phase === 'playing') this.setPaused(true);
    else if (this.phase === 'paused') this.setPaused(false);
  }

  private setPaused(paused: boolean): void {
    if (paused && this.phase === 'playing') {
      this.phase = 'paused';
      this.audio.setAmbientIntensity(false);
    } else if (!paused && this.phase === 'paused') {
      this.phase = 'playing';
      this.audio.setAmbientIntensity(true);
    }
    this.updateHud();
    this.publishDiagnostics();
  }

  private toggleMute(): void {
    this.audio.toggleMute();
    this.updateHud();
  }

  private clearDynamicEntities(): void {
    for (const enemy of this.enemies) {
      this.scene.remove(enemy.group);
      enemy.dispose();
    }
    this.enemies.length = 0;

    for (const pickup of this.pickups) {
      this.scene.remove(pickup.group);
      pickup.dispose();
    }
    this.pickups.length = 0;

    this.projectiles.clearAll();
  }

  private spawnWave(waveNum: number): void {
    const def = WAVES[Math.min(waveNum - 1, WAVES.length - 1)];
    const count = def.spawns.length;

    def.spawns.forEach((kind, index) => {
      const spawnPos = this.chooseWaveSpawnPosition(kind, index, count);
      const enemy = new Enemy(kind, spawnPos, this.textures.contactShadow, this.rng);
      this.enemies.push(enemy);
      this.scene.add(enemy.group);
      this.vfx.spawnRingWave(spawnPos, enemy.accentColor, '#ffe8b8', 0.4, kind === 'dreadnought' ? 4.4 : 2.1, 0.5);
    });

    this.audio.playWaveStart(Boolean(def.isBoss));
    this.hud.showWaveBanner(def.isBoss ? 'WARNING — BOSS DETECTED' : `WAVE ${waveNum} OF ${WAVES.length}`, def.title);
  }

  private chooseWaveSpawnPosition(kind: EnemyKind, index: number, total: number): THREE.Vector3 {
    if (kind === 'dreadnought') {
      return new THREE.Vector3(0, 0, -4.2);
    }
    // Distribute around the northern & lateral flanks away from player
    const spread = Math.PI * 1.45;
    const baseAngle = -Math.PI * 0.5 - spread * 0.5 + ((index + 0.5) / Math.max(1, total)) * spread;
    const dist = kind === 'mortar' ? 14.5 : 12.2 + (this.rng() - 0.5) * 2.8;
    const pos = new THREE.Vector3(Math.cos(baseAngle) * dist, 0, Math.sin(baseAngle) * dist);
    this.arena.resolveEntityBounds(pos, 1.5);
    return pos;
  }

  private update(delta: number, _loopElapsed: number): void {
    this.frame += 1;
    this.syncResize();

    if (this.pausedForScreenshot) {
      this.publishDiagnostics();
      return;
    }

    const animDelta = this.reducedMotion ? 0 : delta;
    this.realElapsed += animDelta;

    if (this.phase === 'title') {
      this.arena.update(this.realElapsed, this.reducedMotion);
      this.player.visualRoot.position.y = 0.86 + Math.sin(this.realElapsed * 2.6) * 0.1;
      this.player.visualRoot.rotation.y = this.realElapsed * 0.45;
      this.cameraRig.update(delta, this.player.group.position, null, this.tuning.cameraLag, this.realElapsed);
      this.publishDiagnostics();
      return;
    }

    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'gameover') {
      this.arena.update(this.realElapsed, this.reducedMotion);
      this.vfx.update(animDelta, this.realElapsed, this.camera, this.impactPass, this.rng);
      this.feel.updateTweens(delta);
      this.publishDiagnostics();
      return;
    }

    // Active play!
    this.input.sample();
    const gameplayDelta = this.feel.stepSimulationDelta(delta);
    this.audio.setDuck(this.feel.isHitstopActive() ? 0.58 : 1);
    this.elapsed += gameplayDelta;

    // 1. Arena ambient animation
    this.arena.update(this.realElapsed, this.reducedMotion);

    // 2. Resolve player aim target (desktop mouse plane raycast OR auto-target nearest threat for touch/keyboard)
    const aimTarget = this.resolveAimTarget();

    // 3. Thruster Dash
    if (this.input.dashPressed && this.player.tryDash(this.input, this.tuning)) {
      this.audio.playDash(this.rng);
      this.feel.punchFov(5.8);
      this.feel.squash(this.player.visualRoot, 1.15, 0.18);
      this.feel.addTrauma(0.18);
      this.feel.rumble(110, 0.25, 0.45);
      this.vfx.spawnRingWave(this.player.group.position, '#32e6ff', '#ffe294', 0.5, 2.9, 0.34);
      this.vfx.spawnBurst(this.player.group.position, '#46f2ff', 14, 10, 0.26, this.rng);
    }

    // 4. Solar Nova Pulse trigger (requires 100% charge)
    if (this.input.novaPressed && this.player.novaCharge >= 100) {
      this.player.novaCharge = 0;
      this.audio.playNovaStart();
      this.vfx.startSolarNova(this.player.group.position);
      this.feel.addTrauma(0.25);
    }

    // 5. Update Player
    this.player.update(gameplayDelta, this.realElapsed, this.input, this.tuning, this.arena, aimTarget);

    // Push twin camera-facing thruster trails
    this.tmpLeftTrail.set(-0.34, 0.04, 1.28);
    this.tmpRightTrail.set(0.34, 0.04, 1.28);
    this.player.visualRoot.localToWorld(this.tmpLeftTrail);
    this.player.visualRoot.localToWorld(this.tmpRightTrail);
    this.vfx.updatePlayerTrails(
      this.tmpLeftTrail,
      this.tmpRightTrail,
      this.camera.position,
      this.player.isDashing(),
    );

    // 6. Primary twin plasma cannon fire
    if (this.input.firing && this.player.fireCooldown <= 0) {
      this.player.fireCooldown = this.tuning.fireInterval;
      this.player.getNextMuzzleWorldPosition(this.tmpMuzzle);
      this.projectiles.spawnBolt(this.tmpMuzzle, this.player.aimDir, 33, true, 18);
      this.audio.playPlasmaShot(this.rng);
      this.vfx.spawnBurst(this.tmpMuzzle, '#66f6ff', 4, 5.5, 0.14, this.rng);
      this.vfx.triggerFlashLight(this.tmpMuzzle, '#54f0ff', 2.4);
    }

    // 7. Update Enemies & process enemy attacks
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const intent = enemy.update(
        gameplayDelta,
        this.realElapsed,
        this.player.group.position,
        this.camera,
        this.arena,
        this.enemies,
        this.rng,
      );
      if (intent) {
        this.executeEnemyAttack(intent);
      }
    }

    // 8. Update Projectiles & Mortars + collisions
    this.updateProjectilesAndMortars(gameplayDelta);

    // 9. Update Solar Core Pickups
    this.updatePickups(gameplayDelta);

    // 10. Combo decay
    if (this.combo > 1) {
      this.comboTimer -= gameplayDelta;
      if (this.comboTimer <= 0) {
        this.combo = 1;
      }
    }

    // 11. Wave progression check
    const aliveEnemies = this.enemies.filter((e) => e.alive);
    if (aliveEnemies.length === 0) {
      if (this.currentWave >= WAVES.length) {
        this.triggerVictory();
      } else {
        this.nextWaveDelay += gameplayDelta;
        if (this.nextWaveDelay >= 1.6) {
          this.nextWaveDelay = 0;
          this.currentWave += 1;
          this.player.addShield(18);
          this.spawnWave(this.currentWave);
        }
      }
    }

    // 12. Advance VFX on REAL delta & handle 5-beat Nova climax frame!
    const novaClimax = this.vfx.update(animDelta, this.realElapsed, this.camera, this.impactPass, this.rng);
    if (novaClimax) {
      this.resolveNovaDetonation();
    }

    // 13. Camera + Feel tweens on REAL delta
    this.cameraRig.update(delta, this.player.group.position, aimTarget, this.tuning.cameraLag, null);
    this.feel.applyCameraFeel(delta, this.camera, BASE_FOV);
    this.feel.updateTweens(delta);

    this.updateHud();
    this.publishDiagnostics();
  }

  private resolveAimTarget(): THREE.Vector3 | null {
    if (this.input.pointerActive) {
      this.raycaster.setFromCamera(this.input.pointerNdc, this.camera);
      if (this.raycaster.ray.intersectPlane(this.aimPlane, this.tmpAimHit)) {
        const len = Math.hypot(this.tmpAimHit.x, this.tmpAimHit.z);
        if (len > 19) {
          this.tmpAimHit.x = (this.tmpAimHit.x / len) * 19;
          this.tmpAimHit.z = (this.tmpAimHit.z / len) * 19;
        }
        return this.tmpAimHit;
      }
    }

    // Auto-target nearest living enemy for mobile touch / keyboard-only play
    let nearest: Enemy | null = null;
    let bestDistSq = Infinity;
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dSq = enemy.group.position.distanceToSquared(this.player.group.position);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        nearest = enemy;
      }
    }
    if (nearest) {
      this.tmpAimHit.copy(nearest.group.position).setY(0.9);
      return this.tmpAimHit;
    }
    return null;
  }

  private executeEnemyAttack(intent: {
    type: 'bolt' | 'spread' | 'mortar' | 'radial' | 'summon';
    origin: THREE.Vector3;
    dir: THREE.Vector3;
    targetPos: THREE.Vector3;
    speed: number;
    damage: number;
  }): void {
    if (intent.type === 'bolt') {
      this.projectiles.spawnBolt(intent.origin, intent.dir, intent.speed, false, intent.damage);
    } else if (intent.type === 'spread') {
      for (const offsetDeg of [-16, 0, 16]) {
        const rad = THREE.MathUtils.degToRad(offsetDeg);
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        this.tmpDir.set(intent.dir.x * c - intent.dir.z * s, 0, intent.dir.x * s + intent.dir.z * c);
        this.projectiles.spawnBolt(intent.origin, this.tmpDir, intent.speed, false, intent.damage);
      }
    } else if (intent.type === 'radial') {
      const count = 12;
      const baseAngle = this.realElapsed * 0.7;
      for (let i = 0; i < count; i += 1) {
        const a = baseAngle + (i / count) * Math.PI * 2;
        this.tmpDir.set(Math.cos(a), 0, Math.sin(a));
        this.projectiles.spawnBolt(intent.origin, this.tmpDir, 10.6, false, intent.damage);
      }
    } else if (intent.type === 'mortar') {
      const leadPos = intent.targetPos.clone();
      leadPos.x += (this.rng() - 0.5) * 1.8;
      leadPos.z += (this.rng() - 0.5) * 1.8;
      this.arena.resolveEntityBounds(leadPos, 2.2);
      this.projectiles.spawnMortar(intent.origin, leadPos, intent.damage);
    }
  }

  private updateProjectilesAndMortars(delta: number): void {
    // Direct-fire bolts
    for (const bolt of this.projectiles.bolts) {
      if (!bolt.active) continue;
      bolt.life -= delta;
      if (bolt.life <= 0) {
        this.projectiles.removeBolt(bolt);
        continue;
      }

      bolt.position.addScaledVector(bolt.velocity, delta);
      bolt.mesh.position.copy(bolt.position);

      if (this.arena.hitsObstacle(bolt.position.x, bolt.position.z, bolt.radius)) {
        this.vfx.spawnBurst(bolt.position, bolt.fromPlayer ? '#4ceeff' : '#ff6854', 5, 6.5, 0.16, this.rng);
        this.projectiles.removeBolt(bolt);
        continue;
      }

      if (bolt.fromPlayer) {
        for (const enemy of this.enemies) {
          if (!enemy.alive) continue;
          const dx = bolt.position.x - enemy.group.position.x;
          const dz = bolt.position.z - enemy.group.position.z;
          const hitR = enemy.radius + bolt.radius;
          if (dx * dx + dz * dz <= hitR * hitR) {
            this.projectiles.removeBolt(bolt);
            this.damageEnemy(enemy, bolt.damage, bolt.position);
            break;
          }
        }
      } else {
        const dx = bolt.position.x - this.player.group.position.x;
        const dz = bolt.position.z - this.player.group.position.z;
        const hitR = this.player.radius + bolt.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          this.projectiles.removeBolt(bolt);
          this.damagePlayer(bolt.damage);
        }
      }
    }

    // Arcing mortars with growing danger ring telegraph
    for (const mortar of this.projectiles.mortars) {
      if (!mortar.active) continue;
      mortar.elapsed += delta;
      const k = Math.min(1, mortar.elapsed / mortar.duration);
      mortar.shellMesh.position.lerpVectors(mortar.startPos, mortar.targetPos, k);
      mortar.shellMesh.position.y += Math.sin(k * Math.PI) * 9.5;
      mortar.shellMesh.rotation.x += delta * 6;
      mortar.shellMesh.rotation.z += delta * 4;
      mortar.innerRing.scale.setScalar(Math.max(0.05, k));

      if (k >= 1) {
        const blastPos = mortar.targetPos.clone();
        const blastR = mortar.blastRadius;
        const dmg = mortar.damage;
        this.projectiles.removeMortar(mortar);

        this.audio.playEnemyKill(this.rng, false);
        this.feel.addTrauma(0.32);
        this.vfx.spawnRingWave(blastPos, '#c44cff', '#ff98f0', 0.4, blastR * 1.15, 0.44);
        this.vfx.spawnBurst(blastPos, '#e472ff', 20, 11, 0.28, this.rng);
        this.vfx.triggerFlashLight(blastPos, '#d866ff', 5.5);

        const dx = this.player.group.position.x - blastPos.x;
        const dz = this.player.group.position.z - blastPos.z;
        if (dx * dx + dz * dz <= (blastR + this.player.radius * 0.7) ** 2) {
          this.damagePlayer(dmg);
        }
      }
    }

    this.projectiles.compact();
  }

  private damageEnemy(enemy: Enemy, amount: number, hitPos: THREE.Vector3): void {
    const killed = enemy.takeDamage(amount);
    this.player.addNovaCharge(killed ? 12 : 2.2);

    if (killed) {
      const isBoss = enemy.kind === 'dreadnought';
      this.kills += 1;
      this.combo = Math.min(8, this.combo + 1);
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      this.comboTimer = 5.2;
      this.addScore(enemy.scoreValue * this.combo);

      const pos = enemy.group.position.clone();
      pos.y = 1.0;
      this.scene.remove(enemy.group);
      enemy.dispose();

      this.audio.playEnemyKill(this.rng, isBoss);
      this.feel.hitstop(isBoss ? 95 : 42, 0.05);
      this.feel.addTrauma(isBoss ? 0.78 : 0.36);
      this.feel.punchFov(isBoss ? 7.5 : 2.2);
      this.feel.rumble(isBoss ? 260 : 110, isBoss ? 0.9 : 0.45, 0.3);

      this.vfx.spawnRingWave(pos, enemy.accentColor, '#ffe294', 0.5, isBoss ? 8.5 : 3.6, isBoss ? 0.65 : 0.42);
      this.vfx.spawnBurst(pos, enemy.accentColor, isBoss ? 52 : 22, isBoss ? 18 : 12, isBoss ? 0.44 : 0.28, this.rng);
      this.vfx.spawnBurst(pos, '#ffe08a', isBoss ? 30 : 10, 14, 0.24, this.rng);
      this.vfx.triggerFlashLight(pos, '#ffad54', isBoss ? 10 : 5.2);
      if (isBoss) {
        this.vfx.triggerShockwavePost(pos, 0.052, 0.78, 0.3);
      }

      // Drop Solar Core pickups
      const dropCount = isBoss ? 5 : enemy.kind === 'striker' ? 1 : 2;
      for (let i = 0; i < dropCount; i += 1) {
        const dropPos = pos.clone();
        if (dropCount > 1) {
          const a = (i / dropCount) * Math.PI * 2 + this.rng();
          dropPos.x += Math.cos(a) * 1.1;
          dropPos.z += Math.sin(a) * 1.1;
        }
        const core = new Pickup(dropPos, this.rng() * Math.PI * 2);
        this.pickups.push(core);
        this.scene.add(core.group);
      }
    } else {
      this.audio.playHit(this.rng, enemy.kind === 'dreadnought');
      this.vfx.spawnBurst(hitPos, '#ffd66b', 7, 8.5, 0.18, this.rng);
    }
  }

  private resolveNovaDetonation(): void {
    const origin = this.player.group.position.clone();
    this.audio.playNovaDetonate();
    this.feel.hitstop(75, 0.05);
    this.feel.addTrauma(0.68);
    this.feel.punchFov(7.5);
    this.feel.rumble(240, 0.85, 0.5);

    // Vaporize all enemy projectiles within Nova radius
    const cleared = this.projectiles.clearEnemyProjectilesNear(origin, NOVA_RADIUS);
    if (cleared > 0) this.addScore(cleared * 25);

    // Heavy AoE damage + knockback to all enemies in Nova radius
    const rSq = NOVA_RADIUS * NOVA_RADIUS;
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const dx = enemy.group.position.x - origin.x;
      const dz = enemy.group.position.z - origin.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= rSq) {
        const dist = Math.sqrt(distSq) || 0.001;
        enemy.velocity.x += (dx / dist) * 16;
        enemy.velocity.z += (dz / dist) * 16;
        this.damageEnemy(enemy, enemy.kind === 'dreadnought' ? 110 : 95, enemy.group.position);
      }
    }
  }

  private damagePlayer(amount: number): void {
    const res = this.player.takeDamage(amount);
    if (!res.tookDamage) return;

    this.combo = 1;
    this.audio.playPlayerHit(this.rng, res.shieldAbsorbed);
    this.hud.flashDamage();
    this.feel.hitstop(68, 0.06);
    this.feel.addTrauma(0.46);
    this.feel.squash(this.player.visualRoot, 0.84, 0.2);
    this.feel.flashMaterial(this.player.hullMat, 2.4, 0.18);
    this.feel.rumble(180, 0.7, 0.4);
    this.vfx.spawnBurst(this.player.group.position, res.shieldAbsorbed ? '#46ecff' : '#ff4d62', 16, 11, 0.24, this.rng);

    if (res.dead) {
      this.triggerGameOver();
    }
  }

  private updatePickups(delta: number): void {
    for (let i = this.pickups.length - 1; i >= 0; i -= 1) {
      const p = this.pickups[i];
      if (!p.active) {
        this.scene.remove(p.group);
        p.dispose();
        this.pickups.splice(i, 1);
        continue;
      }

      const collected = p.update(delta, this.realElapsed, this.player.group.position);
      if (collected) {
        p.active = false;
        this.combo = Math.min(8, this.combo + 1);
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.comboTimer = 5.2;
        this.addScore(p.value * this.combo);
        this.player.addShield(p.shieldGain);
        this.player.addNovaCharge(p.novaGain);
        this.audio.playPickup(this.rng, this.combo);
        this.feel.addTrauma(0.12);
        this.vfx.spawnBurst(p.group.position, '#ffe078', 10, 7.5, 0.18, this.rng);

        this.scene.remove(p.group);
        p.dispose();
        this.pickups.splice(i, 1);
      }
    }
  }

  private addScore(points: number): void {
    this.score += Math.round(points);
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      try {
        window.localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
      } catch {
        // Ignore storage errors
      }
    }
  }

  private triggerVictory(): void {
    this.phase = 'victory';
    this.player.aimReticle.visible = false;
    this.audio.setAmbientIntensity(false);
    this.audio.playVictory();
    this.hud.hideWaveBanner();
    this.updateHud();
    this.publishDiagnostics();
  }

  private triggerGameOver(): void {
    this.phase = 'gameover';
    this.player.aimReticle.visible = false;
    this.audio.setAmbientIntensity(false);
    this.audio.playGameOver();
    this.hud.hideWaveBanner();
    this.vfx.spawnRingWave(this.player.group.position, '#ff485e', '#ffd478', 0.5, 5.5, 0.55);
    this.vfx.spawnBurst(this.player.group.position, '#ff5268', 36, 15, 0.35, this.rng);
    this.updateHud();
    this.publishDiagnostics();
  }

  private render(): void {
    this.composer.render();
  }

  private syncResize(): void {
    const resized = resizeRenderer(this.renderer, this.camera, this.tuning.maxDpr);
    if (!resized) return;
    const width = Math.max(1, Math.floor(this.canvas.clientWidth));
    const height = Math.max(1, Math.floor(this.canvas.clientHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, this.tuning.maxDpr);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5)));
    this.impactPass.uniforms.uAspect.value = width / height;
  }

  private updateHud(): void {
    const boss = this.enemies.find((e) => e.alive && e.kind === 'dreadnought') ?? null;
    const hostilesAlive = this.enemies.filter((e) => e.alive).length;

    this.hud.update({
      phase: this.phase,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      shield: this.player.shield,
      maxShield: this.player.maxShield,
      novaCharge: this.player.novaCharge,
      dashReadyRatio: this.player.getDashReadyRatio(),
      wave: this.currentWave,
      maxWaves: WAVES.length,
      hostilesAlive,
      bossHpRatio: boss ? boss.hp / boss.maxHp : null,
      score: this.score,
      bestScore: this.bestScore,
      combo: this.combo,
      maxCombo: this.maxCombo,
      kills: this.kills,
      elapsed: this.elapsed,
      muted: this.audio.isMuted(),
    });
  }

  private installTestHooks(): void {
    window.__THREE_GAME_TEST_HOOKS__ = {
      seed: (value: number) => {
        this.rng = createSeededRandom(value);
      },
      setState: (name: string) => {
        if (name === 'title') {
          this.setupTitleShowcase();
          this.cameraRig.update(0.016, this.player.group.position, null, this.tuning.cameraLag, 0.5);
        } else if (name === 'active-play') {
          this.startNewSortie(2);
          this.player.novaCharge = 100;
          this.score = 1850;
          this.combo = 3;
          this.hud.hideWaveBanner();
        } else if (name === 'boss') {
          this.startNewSortie(5);
          this.player.novaCharge = 100;
          this.score = 12400;
          this.combo = 5;
          this.hud.hideWaveBanner();
        } else if (name === 'victory' || name === 'complete') {
          this.startNewSortie(5);
          this.clearDynamicEntities();
          this.score = 24850;
          this.maxCombo = 7;
          this.kills = 31;
          this.elapsed = 142;
          this.triggerVictory();
        } else if (name === 'gameover') {
          this.startNewSortie(3);
          this.player.hp = 0;
          this.player.shield = 0;
          this.score = 4620;
          this.kills = 11;
          this.elapsed = 64;
          this.triggerGameOver();
        } else if (name === 'paused') {
          this.startNewSortie(2);
          this.setPaused(true);
        } else {
          throw new Error(`Unknown test state: ${name}`);
        }

        this.updateHud();
        this.render();
        this.publishDiagnostics();
        return { state: name };
      },
      setPausedForScreenshot: (paused: boolean) => {
        this.pausedForScreenshot = paused;
      },
      setReducedMotion: (enabled: boolean) => {
        this.reducedMotion = enabled;
        this.feel.setReducedMotion(enabled);
        this.vfx.setReducedMotion(enabled);
        if (enabled) {
          this.player.stabilizeVisuals();
          for (const enemy of this.enemies) enemy.stabilizeVisuals();
          for (const pickup of this.pickups) pickup.stabilizeVisuals();
        }
        this.render();
        this.publishDiagnostics();
      },
      hideDebugUi: (hidden: boolean) => {
        this.debugTools.setHidden(hidden);
      },
    };
  }

  private publishDiagnostics(): void {
    const info = this.renderer.info;
    const hostilesAlive = this.enemies.filter((e) => e.alive).length;
    window.__THREE_GAME_DIAGNOSTICS__ = {
      frame: this.frame,
      elapsed: this.elapsed,
      phase: this.phase,
      score: this.score,
      targetScore: WAVES.length,
      wave: this.currentWave,
      maxWaves: WAVES.length,
      enemiesAlive: hostilesAlive,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      shield: this.player.shield,
      maxShield: this.player.maxShield,
      novaCharge: this.player.novaCharge,
      combo: this.combo,
      complete: this.phase === 'victory',
      player: {
        position: {
          x: this.player.group.position.x,
          y: this.player.group.position.y,
          z: this.player.group.position.z,
        },
        speed: this.player.velocity.length(),
      },
      renderer: {
        calls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
      },
      canvas: {
        clientWidth: this.canvas.clientWidth,
        clientHeight: this.canvas.clientHeight,
        width: this.canvas.width,
        height: this.canvas.height,
        dpr: Math.min(window.devicePixelRatio || 1, this.tuning.maxDpr),
      },
    };
  }

  private getEl(selector: string): HTMLElement {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`Missing required element: ${selector}`);
    return el;
  }
}

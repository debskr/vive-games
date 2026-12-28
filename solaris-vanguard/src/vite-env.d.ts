/// <reference types="vite/client" />

export type GamePhase = 'title' | 'playing' | 'paused' | 'victory' | 'gameover';

declare global {
  interface ThreeGameDiagnostics {
    frame: number;
    elapsed: number;
    phase: GamePhase;
    score: number;
    targetScore: number;
    wave: number;
    maxWaves: number;
    enemiesAlive: number;
    hp: number;
    maxHp: number;
    shield: number;
    maxShield: number;
    novaCharge: number;
    combo: number;
    complete: boolean;
    player: {
      position: { x: number; y: number; z: number };
      speed: number;
    };
    renderer: {
      calls: number;
      triangles: number;
      geometries: number;
      textures: number;
    };
    canvas: {
      clientWidth: number;
      clientHeight: number;
      width: number;
      height: number;
      dpr: number;
    };
  }

  interface ThreeGameTestHooks {
    /** Re-seed the game RNG; all gameplay randomness must flow through it. */
    seed(value: number): void | Promise<void>;
    /** Acknowledge after setup/assets are ready; throw for unknown states. */
    setState(name: string): { state: string } | Promise<{ state: string }>;
    /** Stop simulation/state transitions immediately; keep rendering. */
    setPausedForScreenshot(paused: boolean): void | Promise<void>;
    /** Stabilize ambient/idle visuals without requiring an unpaused simulation tick. */
    setReducedMotion(enabled: boolean): void | Promise<void>;
    /** Hide debug UI (lil-gui) before capturing. */
    hideDebugUi(hidden: boolean): void | Promise<void>;
  }

  interface Window {
    __THREE_GAME_DIAGNOSTICS__?: ThreeGameDiagnostics;
    __THREE_GAME_TEST_HOOKS__?: ThreeGameTestHooks;
  }
}

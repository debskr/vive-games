/// <reference types="vite/client" />

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export interface RoadbenderDiagnostics {
  frame: number;
  phase: GamePhase;
  elapsedSec: number;
  score: number;
  combo: number;
  maxCombo: number;
  totalConvoy: number;
  remainingCars: number;
  activeCars: number;
  fallingCars: number;
  wreckedCars: number;
  roadBend: number;
  roadWhipEnergy: number;
  roadSpeed: number;
  whipCharge: number;
  fps: number;
  drawCalls: number;
  triangles: number;
}

export interface RoadbenderTestHooks {
  seed: (seed: number) => void;
  setState: (state: 'title' | 'playing' | 'whip' | 'gameover') => Promise<void>;
  setPausedForScreenshot: (paused: boolean) => void;
  setReducedMotion: (enabled: boolean) => void;
  triggerWhipSnap: () => void;
  stepFrames: (count: number) => void;
}

declare global {
  interface Window {
    __THREE_GAME_DIAGNOSTICS__?: RoadbenderDiagnostics;
    __THREE_GAME_TEST_HOOKS__?: RoadbenderTestHooks;
  }
}

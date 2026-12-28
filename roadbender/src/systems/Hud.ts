import { VEHICLE_CATALOG, VehicleClassId } from '../entities/VehicleCatalog';
import { VehicleStatusPip } from '../entities/VehicleManager';
import { GamePhase } from '../vite-env';

export interface HudCallbacks {
  onStart: (convoySize: 12 | 20) => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onPauseClick: () => void;
  onMuteClick: () => void;
  onDropCubeClick: () => void;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const tenths = Math.floor((sec * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
}

export class Hud {
  readonly touchPadEl: HTMLElement | null;
  readonly touchCubeBtn: HTMLElement | null;

  private readonly hudEl: HTMLElement;
  private readonly titleOverlay: HTMLElement;
  private readonly pauseOverlay: HTMLElement;
  private readonly gameoverOverlay: HTMLElement;

  private readonly convoyCountEl: HTMLElement;
  private readonly convoyPipsEl: HTMLElement;
  private readonly emotionRosterEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly comboEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly killFeedEl: HTMLElement;
  private readonly steerDotEl: HTMLElement;
  private readonly touchKnobEl: HTMLElement | null;
  private readonly cubeHudBtn: HTMLElement;
  private readonly cubeFillEl: HTMLElement;
  private readonly muteBtn: HTMLElement;

  private readonly endRankEl: HTMLElement;
  private readonly endScoreEl: HTMLElement;
  private readonly endTimeEl: HTMLElement;
  private readonly endComboEl: HTMLElement;
  private readonly endBreakdownEl: HTMLElement;

  private selectedConvoySize: 12 | 20 = 12;
  private pipElements: HTMLElement[] = [];
  private emotionFrameCounter = 0;

  constructor(callbacks: HudCallbacks) {
    this.hudEl = document.getElementById('hud')!;
    this.titleOverlay = document.getElementById('title-overlay')!;
    this.pauseOverlay = document.getElementById('pause-overlay')!;
    this.gameoverOverlay = document.getElementById('gameover-overlay')!;

    this.convoyCountEl = document.getElementById('convoy-count')!;
    this.convoyPipsEl = document.getElementById('convoy-pips')!;
    this.emotionRosterEl = document.getElementById('emotion-roster')!;
    this.scoreEl = document.getElementById('hud-score')!;
    this.comboEl = document.getElementById('hud-combo')!;
    this.speedEl = document.getElementById('hud-speed')!;
    this.timerEl = document.getElementById('hud-timer')!;
    this.killFeedEl = document.getElementById('kill-feed')!;
    this.steerDotEl = document.getElementById('steer-dot')!;
    this.cubeHudBtn = document.getElementById('cube-hud-button')!;
    this.cubeFillEl = document.getElementById('cube-fill')!;
    this.muteBtn = document.getElementById('mute-button')!;

    this.touchPadEl = document.getElementById('touch-pad');
    this.touchKnobEl = document.getElementById('touch-knob');
    this.touchCubeBtn = document.getElementById('touch-cube-btn');

    this.endRankEl = document.getElementById('end-rank')!;
    this.endScoreEl = document.getElementById('end-score')!;
    this.endTimeEl = document.getElementById('end-time')!;
    this.endComboEl = document.getElementById('end-combo')!;
    this.endBreakdownEl = document.getElementById('end-breakdown')!;

    const mode12 = document.getElementById('mode-12')!;
    const mode20 = document.getElementById('mode-20')!;
    const selectMode = (size: 12 | 20) => {
      this.selectedConvoySize = size;
      mode12.classList.toggle('active', size === 12);
      mode20.classList.toggle('active', size === 20);
    };
    mode12.addEventListener('click', () => selectMode(12));
    mode20.addEventListener('click', () => selectMode(20));

    document.getElementById('start-button')!.addEventListener('click', () => {
      callbacks.onStart(this.selectedConvoySize);
    });
    document.getElementById('resume-button')!.addEventListener('click', callbacks.onResume);
    document.getElementById('pause-restart-button')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('replay-button')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('menu-button')!.addEventListener('click', callbacks.onReturnTitle);
    document.getElementById('pause-button')!.addEventListener('click', callbacks.onPauseClick);
    this.muteBtn.addEventListener('click', callbacks.onMuteClick);
    this.cubeHudBtn.addEventListener('click', callbacks.onDropCubeClick);
  }

  getSelectedConvoySize(): 12 | 20 {
    return this.selectedConvoySize;
  }

  setPhase(phase: GamePhase): void {
    this.titleOverlay.classList.toggle('hidden', phase !== 'title');
    this.pauseOverlay.classList.toggle('hidden', phase !== 'paused');
    this.gameoverOverlay.classList.toggle('hidden', phase !== 'gameover');
    this.hudEl.classList.toggle('hidden', phase === 'title' || phase === 'gameover');
  }

  setMuted(muted: boolean): void {
    this.muteBtn.textContent = muted ? 'OFF' : 'SFX';
  }

  initPips(pips: VehicleStatusPip[]): void {
    this.convoyPipsEl.innerHTML = '';
    this.pipElements = [];
    for (const p of pips) {
      const el = document.createElement('span');
      el.className = `convoy-pip ${p.state}`;
      el.style.background = p.badgeColor;
      el.style.color = p.badgeColor;
      el.title = p.label;
      this.convoyPipsEl.appendChild(el);
      this.pipElements.push(el);
    }
    this.renderEmotionRoster(pips);
  }

  clearKillFeed(): void {
    this.killFeedEl.innerHTML = '';
  }

  pushKillToast(html: string): void {
    const toast = document.createElement('div');
    toast.className = 'kill-toast';
    toast.innerHTML = html;
    this.killFeedEl.prepend(toast);
    while (this.killFeedEl.children.length > 3) {
      this.killFeedEl.lastElementChild?.remove();
    }
    window.setTimeout(() => {
      toast.remove();
    }, 2400);
  }

  updateHud(params: {
    remaining: number;
    total: number;
    score: number;
    combo: number;
    elapsedSec: number;
    roadSpeed: number;
    steerX: number;
    steerY: number;
    cubeCharge: number;
    pips: VehicleStatusPip[];
  }): void {
    this.convoyCountEl.textContent = `${params.remaining} / ${params.total}`;
    this.scoreEl.textContent = params.score.toLocaleString();
    this.speedEl.textContent = String(Math.round(params.roadSpeed));
    this.timerEl.textContent = formatTime(params.elapsedSec);

    if (params.combo >= 2) {
      this.comboEl.classList.remove('hidden');
      const tag = params.combo >= 4 ? 'UNSTOPPABLE' : params.combo === 3 ? 'TRIPLE' : 'DOUBLE';
      this.comboEl.textContent = `x${params.combo} ${tag}`;
    } else {
      this.comboEl.classList.add('hidden');
    }

    if (this.pipElements.length !== params.pips.length) {
      this.initPips(params.pips);
    } else {
      for (let i = 0; i < params.pips.length; i += 1) {
        const cls = `convoy-pip ${params.pips[i].state}`;
        if (this.pipElements[i].className !== cls) {
          this.pipElements[i].className = cls;
        }
      }
    }

    // Refresh live emotion stack at ~10 Hz (smooth and zero DOM churn)
    this.emotionFrameCounter += 1;
    if (this.emotionFrameCounter >= 6) {
      this.emotionFrameCounter = 0;
      this.renderEmotionRoster(params.pips);
    }

    // Update 2D Road Steer Reticle & Mobile Touch Knob
    const pctX = 50 + Math.max(-1, Math.min(1, params.steerX)) * 38;
    const pctY = 50 - Math.max(-1, Math.min(1, params.steerY)) * 36;
    this.steerDotEl.style.left = `${pctX.toFixed(1)}%`;
    this.steerDotEl.style.top = `${pctY.toFixed(1)}%`;
    if (this.touchKnobEl) {
      this.touchKnobEl.style.left = `${pctX.toFixed(1)}%`;
      this.touchKnobEl.style.top = `${pctY.toFixed(1)}%`;
    }

    // Update Green Cube Drop Cooldown Bar
    const charge = Math.max(0, Math.min(1, params.cubeCharge));
    this.cubeFillEl.style.transform = `scaleX(${charge.toFixed(3)})`;
    const isReady = charge >= 0.99;
    this.cubeHudBtn.classList.toggle('ready', isReady);
    if (this.touchCubeBtn) {
      this.touchCubeBtn.classList.toggle('charging', !isReady);
    }
  }

  private renderEmotionRoster(pips: VehicleStatusPip[]): void {
    const active = pips.filter((p) => p.state === 'active' || p.state === 'falling').slice(0, 8);
    let html = '';
    for (const p of active) {
      html += `<div class="emotion-row ${p.emotion}" style="border-left-color:${p.badgeColor}"><span class="emo-class">${p.shortLabel}</span><span class="emo-word" style="color:${p.badgeColor}">${p.emotion}</span></div>`;
    }
    this.emotionRosterEl.innerHTML = html;
  }

  showGameOver(params: {
    score: number;
    elapsedSec: number;
    maxCombo: number;
    totalConvoy: number;
    breakdown: Record<VehicleClassId, number>;
  }): void {
    const scorePerCar = params.score / Math.max(1, params.totalConvoy);
    const speedBonus = params.elapsedSec < params.totalConvoy * 5.0;
    let rank = 'B';
    if (scorePerCar >= 700 || (scorePerCar >= 540 && speedBonus)) rank = 'S';
    else if (scorePerCar >= 480 || params.maxCombo >= 3) rank = 'A';
    else if (scorePerCar < 350) rank = 'C';

    this.endRankEl.textContent = rank;
    this.endScoreEl.textContent = params.score.toLocaleString();
    this.endTimeEl.textContent = formatTime(params.elapsedSec);
    this.endComboEl.textContent = `x${Math.max(1, params.maxCombo)}`;

    const order: VehicleClassId[] = ['racing', 'muscle', 'pickup', 'suv', 'bus', 'truck'];
    this.endBreakdownEl.innerHTML = '';
    for (const id of order) {
      const spec = VEHICLE_CATALOG[id];
      const chip = document.createElement('div');
      chip.className = 'breakdown-chip';
      chip.style.borderLeftColor = spec.badgeColor;
      chip.innerHTML = `<span>${spec.label}</span><strong>${params.breakdown[id]}</strong>`;
      this.endBreakdownEl.appendChild(chip);
    }
  }
}

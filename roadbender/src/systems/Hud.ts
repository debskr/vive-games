import { VEHICLE_CATALOG, VehicleClassId } from '../entities/VehicleCatalog';
import { VehicleStatusPip } from '../entities/VehicleManager';
import { GamePhase } from '../vite-env';

export interface HudCallbacks {
  onStart: (convoySize: 16 | 24) => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onPauseClick: () => void;
  onMuteClick: () => void;
  onWhipClick: () => void;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const tenths = Math.floor((sec * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
}

export class Hud {
  readonly touchSliderEl: HTMLElement | null;
  readonly touchWhipBtn: HTMLElement | null;

  private readonly hudEl: HTMLElement;
  private readonly titleOverlay: HTMLElement;
  private readonly pauseOverlay: HTMLElement;
  private readonly gameoverOverlay: HTMLElement;

  private readonly convoyCountEl: HTMLElement;
  private readonly convoyPipsEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly comboEl: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly killFeedEl: HTMLElement;
  private readonly bendIndicatorEl: HTMLElement;
  private readonly touchKnobEl: HTMLElement | null;
  private readonly whipHudBtn: HTMLElement;
  private readonly whipFillEl: HTMLElement;
  private readonly muteBtn: HTMLElement;

  private readonly endRankEl: HTMLElement;
  private readonly endScoreEl: HTMLElement;
  private readonly endTimeEl: HTMLElement;
  private readonly endComboEl: HTMLElement;
  private readonly endBreakdownEl: HTMLElement;

  private selectedConvoySize: 16 | 24 = 16;
  private pipElements: HTMLElement[] = [];

  constructor(callbacks: HudCallbacks) {
    this.hudEl = document.getElementById('hud')!;
    this.titleOverlay = document.getElementById('title-overlay')!;
    this.pauseOverlay = document.getElementById('pause-overlay')!;
    this.gameoverOverlay = document.getElementById('gameover-overlay')!;

    this.convoyCountEl = document.getElementById('convoy-count')!;
    this.convoyPipsEl = document.getElementById('convoy-pips')!;
    this.scoreEl = document.getElementById('hud-score')!;
    this.comboEl = document.getElementById('hud-combo')!;
    this.timerEl = document.getElementById('hud-timer')!;
    this.killFeedEl = document.getElementById('kill-feed')!;
    this.bendIndicatorEl = document.getElementById('bend-indicator')!;
    this.whipHudBtn = document.getElementById('whip-hud-button')!;
    this.whipFillEl = document.getElementById('whip-fill')!;
    this.muteBtn = document.getElementById('mute-button')!;

    this.touchSliderEl = document.getElementById('touch-slider');
    this.touchKnobEl = document.getElementById('touch-knob');
    this.touchWhipBtn = document.getElementById('touch-whip-btn');

    this.endRankEl = document.getElementById('end-rank')!;
    this.endScoreEl = document.getElementById('end-score')!;
    this.endTimeEl = document.getElementById('end-time')!;
    this.endComboEl = document.getElementById('end-combo')!;
    this.endBreakdownEl = document.getElementById('end-breakdown')!;

    const mode16 = document.getElementById('mode-16')!;
    const mode24 = document.getElementById('mode-24')!;
    const selectMode = (size: 16 | 24) => {
      this.selectedConvoySize = size;
      mode16.classList.toggle('active', size === 16);
      mode24.classList.toggle('active', size === 24);
    };
    mode16.addEventListener('click', () => selectMode(16));
    mode24.addEventListener('click', () => selectMode(24));

    document.getElementById('start-button')!.addEventListener('click', () => {
      callbacks.onStart(this.selectedConvoySize);
    });
    document.getElementById('resume-button')!.addEventListener('click', callbacks.onResume);
    document.getElementById('pause-restart-button')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('replay-button')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('menu-button')!.addEventListener('click', callbacks.onReturnTitle);
    document.getElementById('pause-button')!.addEventListener('click', callbacks.onPauseClick);
    this.muteBtn.addEventListener('click', callbacks.onMuteClick);
    this.whipHudBtn.addEventListener('click', callbacks.onWhipClick);
  }

  getSelectedConvoySize(): 16 | 24 {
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
      el.title = p.shortLabel;
      this.convoyPipsEl.appendChild(el);
      this.pipElements.push(el);
    }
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
    bendNorm: number;
    whipCharge: number;
    pips: VehicleStatusPip[];
  }): void {
    this.convoyCountEl.textContent = `${params.remaining} / ${params.total}`;
    this.scoreEl.textContent = params.score.toLocaleString();
    this.timerEl.textContent = formatTime(params.elapsedSec);

    if (params.combo >= 2) {
      this.comboEl.classList.remove('hidden');
      const tag = params.combo >= 4 ? 'UNSTOPPABLE' : params.combo === 3 ? 'TRIPLE WHIP' : 'DOUBLE WHIP';
      this.comboEl.textContent = `x${params.combo} ${tag}`;
    } else {
      this.comboEl.classList.add('hidden');
    }

    // Update vehicle roster pip states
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

    // Update road bend indicator (center 50%, range 12%..88%)
    const pct = 50 + Math.max(-1, Math.min(1, params.bendNorm)) * 40;
    this.bendIndicatorEl.style.left = `${pct.toFixed(1)}%`;
    if (this.touchKnobEl) {
      this.touchKnobEl.style.left = `${pct.toFixed(1)}%`;
    }

    // Update Whip-Snap charge bar
    const chargeClamped = Math.max(0, Math.min(1, params.whipCharge));
    this.whipFillEl.style.transform = `scaleX(${chargeClamped.toFixed(3)})`;
    const isReady = chargeClamped >= 0.99;
    this.whipHudBtn.classList.toggle('ready', isReady);
    if (this.touchWhipBtn) {
      this.touchWhipBtn.classList.toggle('charging', !isReady);
    }
  }

  showGameOver(params: {
    score: number;
    elapsedSec: number;
    maxCombo: number;
    totalConvoy: number;
    breakdown: Record<VehicleClassId, number>;
  }): void {
    const scorePerCar = params.score / Math.max(1, params.totalConvoy);
    const speedBonus = params.elapsedSec < params.totalConvoy * 4.5;
    let rank = 'B';
    if (scorePerCar >= 720 || (scorePerCar >= 560 && speedBonus)) rank = 'S';
    else if (scorePerCar >= 500 || params.maxCombo >= 3) rank = 'A';
    else if (scorePerCar < 360) rank = 'C';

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

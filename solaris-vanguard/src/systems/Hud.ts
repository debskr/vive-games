import type { GamePhase } from '../vite-env';

export interface HudSnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  novaCharge: number;
  dashReadyRatio: number;
  wave: number;
  maxWaves: number;
  hostilesAlive: number;
  bossHpRatio: number | null;
  score: number;
  bestScore: number;
  combo: number;
  maxCombo: number;
  kills: number;
  elapsed: number;
  muted: boolean;
}

export interface HudCallbacks {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onPauseToggle: () => void;
  onMuteToggle: () => void;
}

export class Hud {
  private readonly hudRoot = this.el('#hud');
  private readonly touchControls = this.el('#touch-controls');
  private readonly damageVignette = this.el('#damage-vignette');

  private readonly hullFill = this.el('#hull-fill');
  private readonly hullValue = this.el('#hull-value');
  private readonly shieldFill = this.el('#shield-fill');
  private readonly shieldValue = this.el('#shield-value');
  private readonly novaFill = this.el('#nova-fill');
  private readonly novaValue = this.el('#nova-value');
  private readonly novaRow = this.el('.nova-row');
  private readonly dashIndicator = this.el('#dash-indicator');
  private readonly dashFill = this.el('#dash-fill');
  private readonly novaTouchBtn = this.el('#nova-button');

  private readonly waveValue = this.el('#wave-value');
  private readonly hostilesValue = this.el('#hostiles-value');
  private readonly bossBar = this.el('#boss-bar');
  private readonly bossHpFill = this.el('#boss-hp-fill');
  private readonly bossHpText = this.el('#boss-hp-text');

  private readonly scoreValue = this.el('#score-value');
  private readonly comboBadge = this.el('#combo-badge');
  private readonly muteIcon = this.el('#mute-icon');

  private readonly waveBanner = this.el('#wave-banner');
  private readonly waveBannerKicker = this.el('#wave-banner-kicker');
  private readonly waveBannerTitle = this.el('#wave-banner-title');

  private readonly titleOverlay = this.el('#title-overlay');
  private readonly titleBestScore = this.el('#title-best-score');
  private readonly pauseOverlay = this.el('#pause-overlay');
  private readonly endOverlay = this.el('#end-overlay');
  private readonly endKicker = this.el('#end-kicker');
  private readonly endTitle = this.el('#end-title');
  private readonly endSubtitle = this.el('#end-subtitle');
  private readonly endScore = this.el('#end-score');
  private readonly endBest = this.el('#end-best');
  private readonly endWave = this.el('#end-wave');
  private readonly endCombo = this.el('#end-combo');
  private readonly endKills = this.el('#end-kills');
  private readonly endTime = this.el('#end-time');

  private bannerTimer: number | null = null;
  private damageTimer: number | null = null;
  private lastScore = -1;

  constructor(callbacks: HudCallbacks) {
    this.el('#start-button').addEventListener('click', callbacks.onStart);
    this.el('#resume-button').addEventListener('click', callbacks.onResume);
    this.el('#pause-restart-button').addEventListener('click', callbacks.onRestart);
    this.el('#pause-mute-button').addEventListener('click', callbacks.onMuteToggle);
    this.el('#restart-button').addEventListener('click', callbacks.onRestart);
    this.el('#pause-button').addEventListener('click', callbacks.onPauseToggle);
    this.el('#mute-button').addEventListener('click', callbacks.onMuteToggle);
  }

  showWaveBanner(kicker: string, title: string): void {
    this.waveBannerKicker.textContent = kicker;
    this.waveBannerTitle.textContent = title;
    this.waveBanner.classList.remove('hidden');
    if (this.bannerTimer !== null) window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      this.waveBanner.classList.add('hidden');
      this.bannerTimer = null;
    }, 2300);
  }

  hideWaveBanner(): void {
    this.waveBanner.classList.add('hidden');
    if (this.bannerTimer !== null) {
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
  }

  flashDamage(): void {
    this.damageVignette.classList.add('active');
    if (this.damageTimer !== null) window.clearTimeout(this.damageTimer);
    this.damageTimer = window.setTimeout(() => {
      this.damageVignette.classList.remove('active');
      this.damageTimer = null;
    }, 200);
  }

  punchScore(): void {
    this.scoreValue.animate(
      [{ transform: 'scale(1.22)', color: '#ffe299' }, { transform: 'scale(1)', color: '#f3f1ea' }],
      { duration: 150, easing: 'ease-out' },
    );
  }

  update(s: HudSnapshot): void {
    const isPlaying = s.phase === 'playing';
    this.hudRoot.classList.toggle('hud-hidden', s.phase === 'title');
    this.touchControls.classList.toggle('active-play', isPlaying);

    this.titleOverlay.classList.toggle('visible', s.phase === 'title');
    this.pauseOverlay.classList.toggle('visible', s.phase === 'paused');
    this.endOverlay.classList.toggle('visible', s.phase === 'victory' || s.phase === 'gameover');

    this.titleBestScore.textContent = `BEST SCORE: ${s.bestScore.toLocaleString()}`;

    // Vitals
    const hpPct = Math.max(0, Math.min(100, (s.hp / s.maxHp) * 100));
    this.hullFill.style.width = `${hpPct}%`;
    this.hullFill.classList.toggle('low', hpPct <= 30);
    this.hullValue.textContent = `${Math.ceil(s.hp)}`;

    const shieldPct = Math.max(0, Math.min(100, (s.shield / s.maxShield) * 100));
    this.shieldFill.style.width = `${shieldPct}%`;
    this.shieldValue.textContent = `${Math.ceil(s.shield)}`;

    const novaPct = Math.max(0, Math.min(100, Math.floor(s.novaCharge)));
    const novaReady = novaPct >= 100;
    this.novaFill.style.width = `${novaPct}%`;
    this.novaValue.textContent = novaReady ? 'RDY' : `${novaPct}%`;
    this.novaRow.classList.toggle('ready', novaReady);
    this.novaTouchBtn.classList.toggle('ready', novaReady);

    const dashReady = s.dashReadyRatio >= 0.99;
    this.dashIndicator.classList.toggle('ready', dashReady);
    this.dashFill.style.width = `${Math.round(s.dashReadyRatio * 100)}%`;

    // Wave & Hostiles
    this.waveValue.textContent = `WAVE ${s.wave} / ${s.maxWaves}`;
    this.hostilesValue.textContent =
      s.hostilesAlive === 1 ? '1 HOSTILE' : `${s.hostilesAlive} HOSTILES`;

    // Boss bar
    if (s.bossHpRatio !== null) {
      this.bossBar.classList.remove('hidden');
      const bp = Math.max(0, Math.min(100, Math.ceil(s.bossHpRatio * 100)));
      this.bossHpFill.style.width = `${bp}%`;
      this.bossHpText.textContent = `${bp}%`;
    } else {
      this.bossBar.classList.add('hidden');
    }

    // Score & Combo
    if (s.score !== this.lastScore) {
      this.scoreValue.textContent = s.score.toLocaleString();
      if (this.lastScore >= 0 && s.score > this.lastScore) {
        this.punchScore();
      }
      this.lastScore = s.score;
    }

    if (s.combo > 1) {
      this.comboBadge.classList.remove('hidden');
      this.comboBadge.textContent = `x${s.combo}`;
    } else {
      this.comboBadge.classList.add('hidden');
    }

    this.muteIcon.textContent = s.muted ? 'SFX OFF' : 'SFX ON';

    // End debrief
    if (s.phase === 'victory' || s.phase === 'gameover') {
      const won = s.phase === 'victory';
      this.endKicker.textContent = won ? 'CITADEL SECURED' : 'HULL INTEGRITY LOST';
      this.endTitle.textContent = won ? 'VICTORY' : 'MISSION FAILED';
      this.endSubtitle.textContent = won
        ? 'The Solaris Dreadnought has been neutralized. The citadel stands.'
        : 'Hostile vanguard overwhelmed your interceptor. Re-launch to try again.';
      this.endScore.textContent = s.score.toLocaleString();
      this.endBest.textContent = s.bestScore.toLocaleString();
      this.endWave.textContent = `${s.wave} / ${s.maxWaves}`;
      this.endCombo.textContent = `x${s.maxCombo}`;
      this.endKills.textContent = `${s.kills}`;
      this.endTime.textContent = formatTime(s.elapsed);
    }
  }

  private el(selector: string): HTMLElement {
    const node = document.querySelector<HTMLElement>(selector);
    if (!node) throw new Error(`Missing HUD element: ${selector}`);
    return node;
  }
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

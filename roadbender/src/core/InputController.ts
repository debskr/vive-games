export interface RoadInputState {
  /** Desired road bend target in [-1, 1] (-1 = sharp left, +1 = sharp right) */
  bendTarget: number;
  /** Desired road pace surge in [-1, 1] (+1 = high speed / G-force boost, -1 = slow-coil) */
  paceDelta: number;
  /** True on the frame a Whip-Snap pulse is triggered */
  whipSnapTriggered: boolean;
  /** True if player is actively steering */
  isSteering: boolean;
}

export class InputController {
  private readonly keys = new Set<string>();
  private pointerActive = false;
  private pointerNormalizedX = 0;
  private pointerMode: 'keyboard' | 'pointer' | 'touch' = 'keyboard';
  private pointerLastMoveTime = 0;
  private whipQueued = false;
  private touchSliderEl: HTMLElement | null = null;
  private touchPointerId: number | null = null;
  private touchBendX = 0;
  private onPauseToggle?: () => void;
  private onMuteToggle?: () => void;
  private onRestart?: () => void;

  private readonly canvas: HTMLCanvasElement;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: {
      onPauseToggle?: () => void;
      onMuteToggle?: () => void;
      onRestart?: () => void;
    } = {},
  ) {
    this.canvas = canvas;
    this.onPauseToggle = callbacks.onPauseToggle;
    this.onMuteToggle = callbacks.onMuteToggle;
    this.onRestart = callbacks.onRestart;

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    canvas.addEventListener('pointerdown', this.handleCanvasPointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
  }

  attachTouchControls(sliderEl: HTMLElement | null, whipButton: HTMLElement | null): void {
    this.touchSliderEl = sliderEl;
    if (sliderEl) {
      sliderEl.addEventListener('pointerdown', this.handleTouchSliderDown);
    }
    if (whipButton) {
      whipButton.addEventListener('pointerdown', this.handleTouchWhipDown);
    }
  }

  queueWhipSnap(): void {
    this.whipQueued = true;
  }

  sample(): RoadInputState {
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown');

    let bendTarget = 0;
    let isSteering = false;

    const keyAxis = (right ? 1 : 0) - (left ? 1 : 0);
    if (keyAxis !== 0) {
      this.pointerMode = 'keyboard';
      bendTarget = keyAxis;
      isSteering = true;
    } else if (this.touchPointerId !== null) {
      this.pointerMode = 'touch';
      bendTarget = this.touchBendX;
      isSteering = true;
    } else if (this.pointerActive) {
      bendTarget = this.pointerNormalizedX;
      isSteering = true;
    } else if (this.pointerMode === 'pointer' && performance.now() - this.pointerLastMoveTime < 2200) {
      bendTarget = this.pointerNormalizedX;
      isSteering = Math.abs(bendTarget) > 0.04;
    }

    // Gamepad support
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad) continue;
      const axis0 = pad.axes[0] ?? 0;
      if (Math.abs(axis0) > 0.12) {
        bendTarget = Math.max(-1, Math.min(1, axis0));
        isSteering = true;
      }
      if (pad.buttons[0]?.pressed || pad.buttons[7]?.pressed) {
        this.whipQueued = true;
      }
    }

    const paceDelta = (up ? 1 : 0) - (down ? 1 : 0);
    const whipSnapTriggered = this.whipQueued;
    this.whipQueued = false;

    return {
      bendTarget,
      paceDelta,
      whipSnapTriggered,
      isSteering,
    };
  }

  resetTransient(): void {
    this.whipQueued = false;
    this.pointerActive = false;
    this.touchPointerId = null;
    this.touchBendX = 0;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handleCanvasPointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    if (this.touchSliderEl) {
      this.touchSliderEl.removeEventListener('pointerdown', this.handleTouchSliderDown);
    }
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (
      event.code === 'ArrowLeft' ||
      event.code === 'ArrowRight' ||
      event.code === 'ArrowUp' ||
      event.code === 'ArrowDown' ||
      event.code === 'Space'
    ) {
      event.preventDefault();
    }

    this.keys.add(event.code);

    if (!event.repeat) {
      if (event.code === 'Space' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        this.whipQueued = true;
      } else if (event.code === 'KeyP' || event.code === 'Escape') {
        this.onPauseToggle?.();
      } else if (event.code === 'KeyM') {
        this.onMuteToggle?.();
      } else if (event.code === 'KeyR') {
        this.onRestart?.();
      }
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private readonly handleBlur = (): void => {
    this.keys.clear();
    this.pointerActive = false;
    this.touchPointerId = null;
  };

  private readonly handleCanvasPointerDown = (event: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointerNormalizedX = Math.max(-1, Math.min(1, nx * 1.15));
    this.pointerLastMoveTime = performance.now();

    if (event.pointerType === 'touch') {
      this.touchPointerId = event.pointerId;
      this.touchBendX = this.pointerNormalizedX;
      this.pointerMode = 'touch';
    } else {
      this.pointerActive = true;
      this.pointerMode = 'pointer';
      if (event.button === 0) {
        this.whipQueued = true;
      }
    }
  };

  private readonly handleTouchSliderDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    this.touchPointerId = event.pointerId;
    this.pointerMode = 'touch';
    this.updateTouchBend(event.clientX);
  };

  private readonly handleTouchWhipDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    this.whipQueued = true;
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.touchPointerId !== null && event.pointerId === this.touchPointerId) {
      this.updateTouchBend(event.clientX);
      return;
    }

    if (event.pointerType === 'mouse') {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width > 0) {
        const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        this.pointerNormalizedX = Math.max(-1, Math.min(1, nx * 1.2));
        this.pointerLastMoveTime = performance.now();
        if (this.pointerActive || Math.abs(event.movementX) > 1.5) {
          this.pointerMode = 'pointer';
        }
      }
    }
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.touchPointerId !== null && event.pointerId === this.touchPointerId) {
      this.touchPointerId = null;
      this.touchBendX = 0;
    }
    if (event.pointerType === 'mouse') {
      this.pointerActive = false;
    }
  };

  private updateTouchBend(clientX: number): void {
    const target = this.touchSliderEl ?? this.canvas;
    const rect = target.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.touchBendX = Math.max(-1, Math.min(1, nx * 1.25));
  }
}

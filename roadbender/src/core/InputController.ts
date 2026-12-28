export interface RoadInputState {
  /** Desired road head horizontal turn rate in [-1, 1] (-1 = left, +1 = right) */
  steerX: number;
  /** Desired road head vertical slope in [-1, 1] (+1 = climb uphill, -1 = plunge downhill) */
  steerY: number;
  /** True while holding Shift / right-click to slow road extrusion so pack catches up */
  slowPace: boolean;
  /** True on the frame a kinetic hazard cube drop is triggered */
  dropCubeTriggered: boolean;
  /** Normalized horizontal screen coordinate [-1, 1] for where to drop the hazard cube */
  dropLaneX: number;
}

export class InputController {
  private readonly keys = new Set<string>();
  private pointerX = 0;
  private pointerY = 0;
  private pointerMode: 'keyboard' | 'pointer' | 'touch' = 'keyboard';
  private pointerLastMoveTime = 0;
  private rightMouseHeld = false;

  private dropQueued = false;
  private dropLaneX = 0;

  private touchPadEl: HTMLElement | null = null;
  private touchPointerId: number | null = null;
  private touchSteerX = 0;
  private touchSteerY = 0;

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
    canvas.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
  }

  attachTouchControls(padEl: HTMLElement | null, dropButton: HTMLElement | null): void {
    this.touchPadEl = padEl;
    if (padEl) {
      padEl.addEventListener('pointerdown', this.handleTouchPadDown);
    }
    if (dropButton) {
      dropButton.addEventListener('pointerdown', this.handleTouchDropDown);
    }
  }

  queueDropCube(laneX?: number): void {
    this.dropQueued = true;
    this.dropLaneX = laneX ?? this.pointerX;
  }

  sample(): RoadInputState {
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight');
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown');

    let steerX = 0;
    let steerY = 0;

    const keyX = (right ? 1 : 0) - (left ? 1 : 0);
    const keyY = (up ? 1 : 0) - (down ? 1 : 0);

    if (keyX !== 0 || keyY !== 0) {
      this.pointerMode = 'keyboard';
      steerX = keyX;
      steerY = keyY;
    } else if (this.touchPointerId !== null) {
      this.pointerMode = 'touch';
      steerX = this.touchSteerX;
      steerY = this.touchSteerY;
    } else if (this.pointerMode === 'pointer' && performance.now() - this.pointerLastMoveTime < 3500) {
      // Smooth center deadzone so holding cursor near center draws straight flat highway
      steerX = Math.abs(this.pointerX) > 0.06 ? this.pointerX : 0;
      steerY = Math.abs(this.pointerY) > 0.08 ? this.pointerY : 0;
    }

    // Gamepad support (left stick 2D curves + hills, A/RT drops cube, LT slows pack)
    let padSlow = false;
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad) continue;
      const ax0 = pad.axes[0] ?? 0;
      const ax1 = pad.axes[1] ?? 0;
      if (Math.abs(ax0) > 0.14 || Math.abs(ax1) > 0.14) {
        steerX = Math.max(-1, Math.min(1, ax0));
        steerY = Math.max(-1, Math.min(1, -ax1));
      }
      if (pad.buttons[0]?.pressed || pad.buttons[7]?.pressed) {
        this.dropQueued = true;
      }
      if (pad.buttons[6]?.pressed) {
        padSlow = true;
      }
    }

    const slowPace =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.rightMouseHeld ||
      padSlow;

    const dropCubeTriggered = this.dropQueued;
    const dropLaneX = this.dropLaneX;
    this.dropQueued = false;

    return {
      steerX,
      steerY,
      slowPace,
      dropCubeTriggered,
      dropLaneX,
    };
  }

  resetTransient(): void {
    this.dropQueued = false;
    this.rightMouseHeld = false;
    this.touchPointerId = null;
    this.touchSteerX = 0;
    this.touchSteerY = 0;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handleCanvasPointerDown);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    if (this.touchPadEl) {
      this.touchPadEl.removeEventListener('pointerdown', this.handleTouchPadDown);
    }
  }

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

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
      if (event.code === 'Space') {
        this.dropQueued = true;
        this.dropLaneX = this.pointerMode === 'pointer' ? this.pointerX : 0;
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
    this.rightMouseHeld = false;
    this.touchPointerId = null;
  };

  private readonly handleCanvasPointerDown = (event: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = 1 - ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2;
    this.pointerX = Math.max(-1, Math.min(1, nx * 1.15));
    this.pointerY = Math.max(-1, Math.min(1, ny * 1.15));
    this.pointerLastMoveTime = performance.now();

    if (event.pointerType === 'touch') {
      this.touchPointerId = event.pointerId;
      this.touchSteerX = this.pointerX;
      this.touchSteerY = this.pointerY;
      this.pointerMode = 'touch';
    } else if (event.button === 2) {
      this.rightMouseHeld = true;
    } else if (event.button === 0) {
      this.pointerMode = 'pointer';
      this.dropQueued = true;
      this.dropLaneX = this.pointerX;
    }
  };

  private readonly handleTouchPadDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    this.touchPointerId = event.pointerId;
    this.pointerMode = 'touch';
    this.updateTouchSteer(event.clientX, event.clientY);
  };

  private readonly handleTouchDropDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    this.dropQueued = true;
    this.dropLaneX = this.touchSteerX * 0.5;
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.touchPointerId !== null && event.pointerId === this.touchPointerId) {
      this.updateTouchSteer(event.clientX, event.clientY);
      return;
    }

    if (event.pointerType === 'mouse') {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = 1 - ((event.clientY - rect.top) / rect.height) * 2;
        this.pointerX = Math.max(-1, Math.min(1, nx * 1.18));
        this.pointerY = Math.max(-1, Math.min(1, ny * 1.18));
        this.pointerLastMoveTime = performance.now();
        if (Math.abs(event.movementX) > 1.2 || Math.abs(event.movementY) > 1.2) {
          this.pointerMode = 'pointer';
        }
      }
    }
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (this.touchPointerId !== null && event.pointerId === this.touchPointerId) {
      this.touchPointerId = null;
      this.touchSteerX = 0;
      this.touchSteerY = 0;
    }
    if (event.button === 2) {
      this.rightMouseHeld = false;
    }
  };

  private updateTouchSteer(clientX: number, clientY: number): void {
    const target = this.touchPadEl ?? this.canvas;
    const rect = target.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2;
    this.touchSteerX = Math.max(-1, Math.min(1, nx * 1.25));
    this.touchSteerY = Math.max(-1, Math.min(1, ny * 1.25));
  }
}

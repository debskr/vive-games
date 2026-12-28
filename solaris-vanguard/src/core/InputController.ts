import * as THREE from 'three';

export interface InputActionCallbacks {
  onPauseToggle?: () => void;
  onMuteToggle?: () => void;
  onRestart?: () => void;
  onUserGesture?: () => void;
}

export class InputController {
  readonly move = new THREE.Vector2();
  readonly pointerNdc = new THREE.Vector2(0, 0);
  pointerActive = false;
  firing = false;
  dashPressed = false;
  novaPressed = false;

  private readonly keys = new Set<string>();
  private readonly stickVector = new THREE.Vector2();
  private stickPointerId: number | null = null;
  private mouseFireDown = false;
  private touchFireDown = false;
  private dashHeld = false;
  private dashQueued = false;
  private novaQueued = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stickElement: HTMLElement,
    private readonly knobElement: HTMLElement,
    private readonly fireButton: HTMLElement,
    private readonly dashButton: HTMLElement,
    private readonly novaButton: HTMLElement,
    private readonly callbacks: InputActionCallbacks = {},
  ) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.canvas.addEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);

    this.stickElement.addEventListener('pointerdown', this.onStickDown);
    window.addEventListener('pointermove', this.onStickMove);
    window.addEventListener('pointerup', this.onStickUp);
    window.addEventListener('pointercancel', this.onStickUp);

    this.fireButton.addEventListener('pointerdown', this.onFireBtnDown);
    this.fireButton.addEventListener('pointerup', this.onFireBtnUp);
    this.fireButton.addEventListener('pointerleave', this.onFireBtnUp);
    this.fireButton.addEventListener('pointercancel', this.onFireBtnUp);

    this.dashButton.addEventListener('pointerdown', this.onDashBtnDown);
    this.dashButton.addEventListener('pointerup', this.onDashBtnUp);
    this.dashButton.addEventListener('pointercancel', this.onDashBtnUp);

    this.novaButton.addEventListener('pointerdown', this.onNovaBtnDown);
  }

  sample(): void {
    const keyX =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const keyY =
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) -
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0);

    this.move.set(keyX, keyY).add(this.stickVector);
    if (this.move.lengthSq() > 1) this.move.normalize();

    this.firing = this.mouseFireDown || this.touchFireDown || this.keys.has('Space');
    this.dashPressed =
      this.dashQueued || this.dashHeld || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    this.novaPressed = this.novaQueued || this.keys.has('KeyQ') || this.keys.has('KeyE');
    this.dashQueued = false;
    this.novaQueued = false;
  }

  clearTransient(): void {
    this.dashQueued = false;
    this.novaQueued = false;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);

    this.stickElement.removeEventListener('pointerdown', this.onStickDown);
    window.removeEventListener('pointermove', this.onStickMove);
    window.removeEventListener('pointerup', this.onStickUp);
    window.removeEventListener('pointercancel', this.onStickUp);

    this.fireButton.removeEventListener('pointerdown', this.onFireBtnDown);
    this.fireButton.removeEventListener('pointerup', this.onFireBtnUp);
    this.fireButton.removeEventListener('pointerleave', this.onFireBtnUp);
    this.fireButton.removeEventListener('pointercancel', this.onFireBtnUp);

    this.dashButton.removeEventListener('pointerdown', this.onDashBtnDown);
    this.dashButton.removeEventListener('pointerup', this.onDashBtnUp);
    this.dashButton.removeEventListener('pointercancel', this.onDashBtnUp);

    this.novaButton.removeEventListener('pointerdown', this.onNovaBtnDown);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    this.callbacks.onUserGesture?.();
    if (event.code === 'Space' || event.code.startsWith('Arrow')) {
      event.preventDefault();
    }
    if (!event.repeat) {
      if (event.code === 'Escape' || event.code === 'KeyP') {
        this.callbacks.onPauseToggle?.();
      } else if (event.code === 'KeyM') {
        this.callbacks.onMuteToggle?.();
      } else if (event.code === 'KeyR') {
        this.callbacks.onRestart?.();
      } else if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        this.dashQueued = true;
      } else if (event.code === 'KeyQ' || event.code === 'KeyE') {
        this.novaQueued = true;
      }
    }
    this.keys.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.stickVector.set(0, 0);
    this.mouseFireDown = false;
    this.touchFireDown = false;
    this.dashHeld = false;
    this.updateKnob();
  };

  private readonly onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private readonly onCanvasPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
    this.pointerActive = true;
  };

  private readonly onCanvasPointerDown = (event: PointerEvent): void => {
    this.callbacks.onUserGesture?.();
    if (event.pointerType === 'touch') return;
    this.onCanvasPointerMove(event);
    if (event.button === 0) {
      this.mouseFireDown = true;
    } else if (event.button === 2) {
      this.novaQueued = true;
    }
  };

  private readonly onWindowPointerUp = (event: PointerEvent): void => {
    if (event.button === 0) {
      this.mouseFireDown = false;
    }
  };

  private readonly onStickDown = (event: PointerEvent): void => {
    this.callbacks.onUserGesture?.();
    this.pointerActive = false;
    this.stickPointerId = event.pointerId;
    this.stickElement.setPointerCapture(event.pointerId);
    this.updateStickFromEvent(event);
  };

  private readonly onStickMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointerId) return;
    this.updateStickFromEvent(event);
  };

  private readonly onStickUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointerId) return;
    this.stickPointerId = null;
    this.stickVector.set(0, 0);
    this.updateKnob();
  };

  private readonly onFireBtnDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.callbacks.onUserGesture?.();
    this.pointerActive = false;
    this.touchFireDown = true;
    this.fireButton.classList.add('active');
  };

  private readonly onFireBtnUp = (): void => {
    this.touchFireDown = false;
    this.fireButton.classList.remove('active');
  };

  private readonly onDashBtnDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.callbacks.onUserGesture?.();
    this.dashQueued = true;
    this.dashHeld = true;
    this.dashButton.classList.add('active');
  };

  private readonly onDashBtnUp = (): void => {
    this.dashHeld = false;
    this.dashButton.classList.remove('active');
  };

  private readonly onNovaBtnDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.callbacks.onUserGesture?.();
    this.novaQueued = true;
    this.novaButton.classList.add('active');
    window.setTimeout(() => this.novaButton.classList.remove('active'), 160);
  };

  private updateStickFromEvent(event: PointerEvent): void {
    const rect = this.stickElement.getBoundingClientRect();
    const radius = rect.width * 0.36;
    const dx = event.clientX - (rect.left + rect.width * 0.5);
    const dy = event.clientY - (rect.top + rect.height * 0.5);
    this.stickVector.set(dx / Math.max(radius, 1), dy / Math.max(radius, 1));
    if (this.stickVector.lengthSq() > 1) this.stickVector.normalize();
    this.updateKnob();
  }

  private updateKnob(): void {
    const offset = 34;
    this.knobElement.style.transform = `translate(${this.stickVector.x * offset}px, ${this.stickVector.y * offset}px)`;
  }
}

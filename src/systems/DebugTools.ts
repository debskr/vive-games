import GUI from 'lil-gui';

export interface DebugTuning {
  speed: number;
  dashSpeed: number;
  dashDuration: number;
  dashCooldown: number;
  acceleration: number;
  fireInterval: number;
  cameraLag: number;
  exposure: number;
  bloomStrength: number;
  maxDpr: number;
}

export class DebugTools {
  private gui: GUI | null = null;

  constructor(tuning: DebugTuning, onRenderChange: () => void) {
    const params = new URLSearchParams(window.location.search);
    if (params.get('debug') !== '1') return;

    this.gui = new GUI({ title: 'Solaris Tuning' });
    this.gui.add(tuning, 'speed', 5, 18, 0.25);
    this.gui.add(tuning, 'dashSpeed', 16, 40, 0.5);
    this.gui.add(tuning, 'fireInterval', 0.08, 0.35, 0.01);
    this.gui.add(tuning, 'cameraLag', 0.04, 0.4, 0.01);
    this.gui.add(tuning, 'exposure', 0.7, 1.5, 0.02).onChange(onRenderChange);
    this.gui.add(tuning, 'bloomStrength', 0, 0.9, 0.02).onChange(onRenderChange);
    this.gui.add(tuning, 'maxDpr', 1, 2, 0.25).onChange(onRenderChange);
  }

  setHidden(hidden: boolean): void {
    if (!this.gui) return;
    this.gui.domElement.style.display = hidden ? 'none' : '';
  }

  dispose(): void {
    this.gui?.destroy();
    this.gui = null;
  }
}

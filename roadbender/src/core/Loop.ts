export class GameLoop {
  private rafId: number | null = null;
  private lastTime = 0;
  private accumulator = 0;
  private running = false;
  private readonly fixedDt: number;
  private readonly onFixedUpdate: (dt: number) => void;
  private readonly onRender: (realDt: number, alpha: number) => void;

  constructor(
    fixedDt: number,
    onFixedUpdate: (dt: number) => void,
    onRender: (realDt: number, alpha: number) => void,
  ) {
    this.fixedDt = fixedDt;
    this.onFixedUpdate = onFixedUpdate;
    this.onRender = onRender;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  stepManually(steps = 1): void {
    for (let i = 0; i < steps; i += 1) {
      this.onFixedUpdate(this.fixedDt);
    }
    this.onRender(this.fixedDt, 0);
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    const realDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.accumulator += realDt;

    let substeps = 0;
    while (this.accumulator >= this.fixedDt && substeps < 4) {
      this.onFixedUpdate(this.fixedDt);
      this.accumulator -= this.fixedDt;
      substeps += 1;
    }
    if (substeps >= 4) {
      this.accumulator = 0;
    }

    this.onRender(realDt, this.accumulator / this.fixedDt);
    this.rafId = requestAnimationFrame(this.tick);
  };
}

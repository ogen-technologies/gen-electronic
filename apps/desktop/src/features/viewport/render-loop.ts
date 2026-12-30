type Draw = (time: number) => boolean | void;

/** One pending frame, including when controls invalidate synchronously during draw. */
export class DemandLoop {
  private frame: number | null = null;
  private drawing = false;
  private dirty = false;
  private stopped = false;
  private draw: Draw;
  private schedule: (callback: FrameRequestCallback) => number;
  private cancel: (id: number) => void;

  constructor(
    draw: Draw,
    schedule = (callback: FrameRequestCallback) =>
      requestAnimationFrame(callback),
    cancel = (id: number) => cancelAnimationFrame(id),
  ) {
    this.draw = draw;
    this.schedule = schedule;
    this.cancel = cancel;
  }

  invalidate = () => {
    if (this.stopped) return;
    this.dirty = true;
    if (this.frame === null && !this.drawing)
      this.frame = this.schedule(this.tick);
  };

  private tick = (time: number) => {
    this.frame = null;
    if (this.stopped) return;
    this.drawing = true;
    this.dirty = false;
    let again = false;
    try {
      again = Boolean(this.draw(time));
    } finally {
      this.drawing = false;
      if (again || this.dirty) this.invalidate();
    }
  };

  dispose() {
    this.stopped = true;
    if (this.frame !== null) this.cancel(this.frame);
    this.frame = null;
  }
}

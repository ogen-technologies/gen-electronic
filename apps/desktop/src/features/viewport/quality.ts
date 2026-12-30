export type RenderQuality = "auto" | "fast" | "balanced" | "high";
export const qualityLevels = {
  fast: { ratio: 1, shadows: false, labels: false },
  balanced: { ratio: 1.4, shadows: false, labels: true },
  high: { ratio: 1.8, shadows: true, labels: true },
};
/** Hysteresis uses consecutive active frames; idle gaps never count as slow frames. */
export class AdaptiveQuality {
  level: "fast" | "balanced" | "high" = "balanced";
  private slow = 0;
  private fast = 0;
  private previous = 0;
  observe(time: number, moving: boolean) {
    const elapsed = time - this.previous;
    this.previous = moving ? time : 0;
    if (!moving || elapsed > 250 || elapsed <= 0 || time === elapsed)
      return false;
    if (elapsed > 25) {
      this.slow++;
      this.fast = 0;
    } else if (elapsed < 18) {
      this.fast++;
      this.slow = Math.max(0, this.slow - 1);
    } else {
      this.slow = Math.max(0, this.slow - 1);
      this.fast = 0;
    }
    if (this.slow >= 30 && this.level !== "fast") {
      this.level = this.level === "high" ? "balanced" : "fast";
      this.slow = 0;
      return true;
    }
    if (this.fast >= 600 && this.level === "fast") {
      this.level = "balanced";
      this.fast = 0;
      return true;
    }
    return false;
  }
}

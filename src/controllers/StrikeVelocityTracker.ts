import { mapStrikeVelocity, MIN_STRIKE_VELOCITY } from './StrikeVelocity.js';

/**
 * Frame-rate-independent strike estimator for tracked fingertips.
 *
 * Uses a smoothed downward velocity and briefly holds the recent peak so a
 * collision detected just after the physical impact keeps its expressive
 * velocity. Long tracking gaps reset the estimator instead of creating
 * artificial high-velocity hits.
 */
export class StrikeVelocityTracker {
  private previousY?: number;
  private previousTime?: number;
  private smoothedDownwardSpeed = 0;
  private peakDownwardSpeed = 0;
  private peakAt = 0;

  update(y: number, timeSeconds: number): number {
    if (!Number.isFinite(y) || !Number.isFinite(timeSeconds)) {
      this.reset();
      return MIN_STRIKE_VELOCITY;
    }

    if (this.previousY === undefined || this.previousTime === undefined) {
      this.previousY = y;
      this.previousTime = timeSeconds;
      return MIN_STRIKE_VELOCITY;
    }

    const elapsed = timeSeconds - this.previousTime;
    // Ignore duplicate/out-of-order samples without moving the baseline.
    // Otherwise an older sample can corrupt the next valid velocity estimate.
    if (elapsed <= 0) return this.currentVelocity();

    const previousY = this.previousY;
    this.previousY = y;
    this.previousTime = timeSeconds;

    // Re-baseline after tracking stalls. A large delta is not a meaningful
    // physical strike measurement.
    if (elapsed > 0.12) {
      this.smoothedDownwardSpeed = 0;
      this.peakDownwardSpeed = 0;
      this.peakAt = timeSeconds;
      return MIN_STRIKE_VELOCITY;
    }

    const instantaneous = Math.max(0, (previousY - y) / elapsed);
    const smoothing = 1 - Math.exp(-elapsed / 0.028);
    this.smoothedDownwardSpeed +=
      (instantaneous - this.smoothedDownwardSpeed) * smoothing;

    if (this.smoothedDownwardSpeed >= this.peakDownwardSpeed) {
      this.peakDownwardSpeed = this.smoothedDownwardSpeed;
      this.peakAt = timeSeconds;
    } else if (timeSeconds - this.peakAt > 0.055) {
      const decay = Math.exp(-elapsed / 0.075);
      this.peakDownwardSpeed = Math.max(
        this.smoothedDownwardSpeed,
        this.peakDownwardSpeed * decay,
      );
    }

    return this.currentVelocity();
  }

  reset(): void {
    this.previousY = undefined;
    this.previousTime = undefined;
    this.smoothedDownwardSpeed = 0;
    this.peakDownwardSpeed = 0;
    this.peakAt = 0;
  }

  private currentVelocity(): number {
    return mapStrikeVelocity(Math.max(
      this.smoothedDownwardSpeed,
      this.peakDownwardSpeed,
    ));
  }
}

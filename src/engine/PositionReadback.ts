import type { BodyReadbackStream } from 'nedo-web-sim';

/** One stream per pose generation. A reset must never consume a copy from the previous pose. */
export class PositionReadback {
  private sleepCopy: 'needed' | 'pending' | 'complete' = 'needed';

  constructor(private readonly stream: BodyReadbackStream) {}

  get atRest(): boolean {
    return this.sleepCopy === 'complete';
  }

  /** Returns true when the CPU picking mesh has new positions. */
  update(positions: Float32Array, sleeping: boolean): boolean {
    if (!sleeping) this.sleepCopy = 'needed';
    if (this.sleepCopy === 'complete') return false;

    const fresh = this.stream.consumeLatest(positions);
    if (this.sleepCopy === 'pending') {
      if (fresh) this.sleepCopy = 'complete';
      else if (!this.stream.inFlight) this.sleepCopy = 'needed'; // Failed map, retry.
    }
    // A copy already in flight when sleep starts may still contain moving cloth.
    // Wait for a successful copy scheduled *after* the solver reported sleep.
    if (this.sleepCopy === 'needed') {
      const scheduled = this.stream.scheduleReadback();
      if (scheduled && sleeping) this.sleepCopy = 'pending';
    }
    return fresh;
  }

  dispose() {
    this.stream.dispose();
  }
}

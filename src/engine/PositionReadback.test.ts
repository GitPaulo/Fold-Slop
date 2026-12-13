import { describe, expect, it } from 'vitest';
import { PositionReadback } from './PositionReadback';

/** Single in-flight copy, with completion controlled by the test. */
function setup() {
  const stream = {
    inFlight: false,
    completedSequence: 0,
    consumed: 0,
    scheduled: 0,
    scheduleReadback() {
      if (this.inFlight) return false;
      this.inFlight = true;
      this.scheduled++;
      return true;
    },
    finish(success = true) {
      this.inFlight = false;
      if (success) this.completedSequence++;
    },
    consumeLatest(out: Float32Array) {
      if (this.consumed === this.completedSequence) return false;
      this.consumed = this.completedSequence;
      out.fill(this.consumed);
      return true;
    },
    dispose() {},
  };
  const readback = new PositionReadback(stream);
  const pose = new Float32Array(3);
  return { stream, readback, pose };
}

describe('picking readback', () => {
  it('drains a moving copy, captures the resting pose once and resumes on wake', () => {
    const { stream, readback, pose } = setup();
    readback.update(pose, false);
    readback.update(pose, true);
    stream.finish();
    expect(readback.update(pose, true)).toBe(true);
    expect(readback.atRest).toBe(false);
    expect(stream.scheduled).toBe(2);
    stream.finish();
    expect(readback.update(pose, true)).toBe(true);
    expect(readback.atRest).toBe(true);
    expect(pose[0]).toBe(2);
    expect(readback.update(pose, true)).toBe(false);
    expect(stream.scheduled).toBe(2);
    readback.update(pose, false);
    expect(readback.atRest).toBe(false);
    expect(stream.scheduled).toBe(3);
  });

  it('retries a failed map and ignores the sleep decision if the cloth woke meanwhile', () => {
    const { stream, readback, pose } = setup();
    readback.update(pose, true);
    stream.finish(false);
    readback.update(pose, true);
    expect(stream.scheduled).toBe(2);
    readback.update(pose, false);
    stream.finish();
    readback.update(pose, true);
    expect(readback.atRest).toBe(false);
    expect(stream.scheduled).toBe(3);
  });
});

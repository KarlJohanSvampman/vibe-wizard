import { afterEach, describe, expect, it, vi } from 'vitest';
import { scheduleRetriggerableTimeout } from './RetriggerableTimeout.js';

describe('scheduleRetriggerableTimeout', () => {
  afterEach(() => vi.useRealTimers());

  it('only runs the newest callback when a key is retriggered', () => {
    vi.useFakeTimers();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const calls: string[] = [];

    scheduleRetriggerableTimeout(timers, 'snare', () => calls.push('first'), 140);
    vi.advanceTimersByTime(80);
    scheduleRetriggerableTimeout(timers, 'snare', () => calls.push('second'), 140);
    vi.advanceTimersByTime(60);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(80);

    expect(calls).toEqual(['second']);
    expect(timers.has('snare')).toBe(false);
  });

  it('keeps independent keys on independent timers', () => {
    vi.useFakeTimers();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const calls: string[] = [];

    scheduleRetriggerableTimeout(timers, 'snare', () => calls.push('snare'), 100);
    scheduleRetriggerableTimeout(timers, 'hat', () => calls.push('hat'), 140);
    vi.advanceTimersByTime(100);

    expect(calls).toEqual(['snare']);
    expect(timers.has('hat')).toBe(true);
    vi.advanceTimersByTime(40);
    expect(calls).toEqual(['snare', 'hat']);
  });
});

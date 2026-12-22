import { describe, expect, it } from 'vitest';
import { INSTRUMENT_CONTACT_HYSTERESIS, isInstrumentContact } from './InstrumentContact.js';

describe('VR instrument contact hysteresis', () => {
  it('keeps an active piano key through small fingertip boundary jitter', () => {
    const key = { type: 'key' as const, halfExtents: [0.02, 0.05, 0.09] as const };
    expect(isInstrumentContact(0.025, 0, 0, key)).toBe(false);
    expect(isInstrumentContact(0.025, 0, 0, key, true)).toBe(true);
    expect(isInstrumentContact(0.02 + INSTRUMENT_CONTACT_HYSTERESIS + 0.001, 0, 0, key, true)).toBe(false);
  });

  it('keeps an active drum pad through small radial and vertical tracking drift', () => {
    const pad = { type: 'pad' as const, radius: 0.115, minY: -0.045, maxY: 0.065 };
    expect(isInstrumentContact(0.12, 0.07, 0, pad)).toBe(false);
    expect(isInstrumentContact(0.12, 0.07, 0, pad, true)).toBe(true);
    expect(isInstrumentContact(0.115 + INSTRUMENT_CONTACT_HYSTERESIS + 0.001, 0, 0, pad, true)).toBe(false);
  });

  it('does not expand hit regions for new contacts', () => {
    const key = { type: 'key' as const, halfExtents: [0.02, 0.05, 0.09] as const };
    expect(isInstrumentContact(0.025, 0, 0, key)).toBe(false);
  });

  it('rejects non-finite fingertip coordinates', () => {
    const pad = { type: 'pad' as const, radius: 0.115, minY: -0.045, maxY: 0.065 };
    expect(isInstrumentContact(Number.NaN, 0, 0, pad, true)).toBe(false);
  });
});

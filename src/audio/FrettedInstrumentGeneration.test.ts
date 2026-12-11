import { describe, expect, it, vi } from 'vitest';
import { generateFrettedInstrument, FRETTED_OPEN_STRING_NOTES } from './FrettedInstrumentGeneration.js';

describe('generateFrettedInstrument', () => {
  it('generates six string samples and assembles a fretboard package', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn(async () => ({ data: new ArrayBuffer(8), mimeType: 'audio/wav', providerId: 'test' })) };
    const result = await generateFrettedInstrument(provider as never, store as never, { id: 'g1', name: 'Jazz Guitar', prompt: 'Warm hollow body electric guitar' });
    expect(result.instrument.family).toBe('fretted');
    expect(result.instrument.envelope).toEqual({ attackSeconds: 0.004, decaySeconds: 0.42, sustainLevel: 0.32, releaseSeconds: 0.18 });
    expect(result.instrument.controller).toBe('guitar-fretboard');
    expect(result.instrument.zones.map(zone => zone.rootNote)).toEqual([...FRETTED_OPEN_STRING_NOTES]);
    expect(result.assets).toHaveLength(6);
    expect(provider.generateSample).toHaveBeenCalledTimes(6);
  });
  it('accepts a custom envelope profile', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn(async () => ({ data: new ArrayBuffer(8), mimeType: 'audio/wav' })) };
    const envelope = { attackSeconds: 0.1, decaySeconds: 0.7, sustainLevel: 0.2, releaseSeconds: 0.3 };
    const result = await generateFrettedInstrument(provider as never, store as never, { id: 'g2', name: 'Muted Guitar', prompt: 'Muted guitar', envelope });
    expect(result.instrument.envelope).toEqual(envelope);
  });
  it('cleans up earlier samples when a later string fails', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn().mockResolvedValueOnce({ data: new ArrayBuffer(8), mimeType: 'audio/wav' }).mockRejectedValueOnce(new Error('provider failed')) };
    await expect(generateFrettedInstrument(provider as never, store as never, { id: 'g1', name: 'Guitar', prompt: 'Clean guitar' })).rejects.toThrow('provider failed');
    expect(store.delete).toHaveBeenCalledTimes(1);
  });
});

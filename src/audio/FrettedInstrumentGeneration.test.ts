import { describe, expect, it, vi } from 'vitest';
import { generateFrettedInstrument, FRETTED_OPEN_STRING_NOTES } from './FrettedInstrumentGeneration.js';

describe('generateFrettedInstrument', () => {
  it('generates six string samples and assembles a fretboard package', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn(async () => ({ data: new ArrayBuffer(8), mimeType: 'audio/wav', providerId: 'test' })) };
    const result = await generateFrettedInstrument(provider as never, store as never, { id: 'g1', name: 'Jazz Guitar', prompt: 'Warm hollow body electric guitar' });
    expect(result.instrument.family).toBe('fretted');
    expect(result.instrument.controller).toBe('guitar-fretboard');
    expect(result.instrument.zones.map(zone => zone.rootNote)).toEqual([...FRETTED_OPEN_STRING_NOTES]);
    expect(result.assets).toHaveLength(6);
    expect(provider.generateSample).toHaveBeenCalledTimes(6);
  });
  it('cleans up earlier samples when a later string fails', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn().mockResolvedValueOnce({ data: new ArrayBuffer(8), mimeType: 'audio/wav' }).mockRejectedValueOnce(new Error('provider failed')) };
    await expect(generateFrettedInstrument(provider as never, store as never, { id: 'g1', name: 'Guitar', prompt: 'Clean guitar' })).rejects.toThrow('provider failed');
    expect(store.delete).toHaveBeenCalledTimes(1);
  });
});

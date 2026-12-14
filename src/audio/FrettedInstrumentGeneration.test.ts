import { describe, expect, it, vi } from 'vitest';
import { generateFrettedInstrument, FRETTED_OPEN_STRING_NOTES } from './FrettedInstrumentGeneration.js';

describe('generateFrettedInstrument', () => {
  it('generates velocity layers and round-robin plucks for all six strings', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn(async () => ({ data: new ArrayBuffer(8), mimeType: 'audio/wav', providerId: 'test' })) };
    const result = await generateFrettedInstrument(provider as never, store as never, { id: 'g1', name: 'Jazz Guitar', prompt: 'Warm hollow body electric guitar' });
    expect(result.instrument.family).toBe('fretted');
    expect(result.instrument.envelope).toEqual({ attackSeconds: 0.004, decaySeconds: 0.42, sustainLevel: 0.32, releaseSeconds: 0.18 });
    expect(result.instrument.controller).toBe('guitar-fretboard');
    expect(result.instrument.zones.filter(zone => zone.lowVelocity === 1 && zone.rootNote === 40)).toHaveLength(2);
    expect(result.instrument.zones.filter(zone => zone.rootNote === 40).map(zone => [zone.lowVelocity, zone.highVelocity])).toEqual([
      [1, 42], [1, 42], [43, 84], [43, 84], [85, 127], [85, 127],
    ]);
    expect(result.instrument.zones.map(zone => zone.rootNote)).toEqual([...FRETTED_OPEN_STRING_NOTES.flatMap(note => Array(6).fill(note))]);
    expect(new Set(result.instrument.zones.filter(zone => zone.rootNote === 40).map(zone => zone.roundRobinGroup)).size).toBe(3);
    expect(result.assets).toHaveLength(36);
    expect(provider.generateSample).toHaveBeenCalledTimes(36);
  });
  it('supports a single velocity layer and one take', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn(async () => ({ data: new ArrayBuffer(8), mimeType: 'audio/wav' })) };
    const result = await generateFrettedInstrument(provider as never, store as never, { id: 'g2', name: 'Simple Guitar', prompt: 'Clean guitar', velocityLayers: 1, attackVariations: 1 });
    expect(result.assets).toHaveLength(6);
    expect(result.instrument.velocityLayers).toBe(1);
    expect(result.instrument.zones.every(zone => zone.lowVelocity === 1 && zone.highVelocity === 127)).toBe(true);
  });
  it('accepts a custom envelope profile', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn(async () => ({ data: new ArrayBuffer(8), mimeType: 'audio/wav' })) };
    const envelope = { attackSeconds: 0.1, decaySeconds: 0.7, sustainLevel: 0.2, releaseSeconds: 0.3 };
    const result = await generateFrettedInstrument(provider as never, store as never, { id: 'g3', name: 'Muted Guitar', prompt: 'Muted guitar', velocityLayers: 1, attackVariations: 1, envelope });
    expect(result.instrument.envelope).toEqual(envelope);
  });
  it('cleans up earlier samples when a later generation fails', async () => {
    const store = { save: vi.fn(async () => undefined), delete: vi.fn(async () => undefined) };
    const provider = { id: 'test', generateSample: vi.fn().mockResolvedValueOnce({ data: new ArrayBuffer(8), mimeType: 'audio/wav' }).mockRejectedValueOnce(new Error('provider failed')) };
    await expect(generateFrettedInstrument(provider as never, store as never, { id: 'g4', name: 'Guitar', prompt: 'Clean guitar', velocityLayers: 1, attackVariations: 1 })).rejects.toThrow('provider failed');
    expect(store.delete).toHaveBeenCalledTimes(1);
  });
});

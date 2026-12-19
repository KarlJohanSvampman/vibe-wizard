import type { AudioAssetStore, AudioSampleAsset } from './AudioAssetStore.js';
import type { InstrumentLibraryStore, SavedInstrument } from './InstrumentLibrary.js';
import { validateInstrumentPackage } from './InstrumentPackage.js';
import type { InstrumentPackage } from './InstrumentPackage.js';
import { validateInstrumentTemplate, type InstrumentTemplate } from './InstrumentTemplate.js';

const ARCHIVE_FORMAT = 'vibe-wizard-instrument';
const ARCHIVE_VERSION = 1;
const MAX_ARCHIVE_BYTES = 150 * 1024 * 1024;

interface ArchivedAsset {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly updatedAt: string;
  readonly origin?: AudioSampleAsset['origin'];
  readonly dataBase64: string;
}

interface InstrumentArchive {
  readonly format: typeof ARCHIVE_FORMAT;
  readonly version: typeof ARCHIVE_VERSION;
  readonly exportedAt: string;
  readonly saved: SavedInstrument;
  readonly assets: readonly ArchivedAsset[];
}

export interface ImportedInstrument {
  readonly saved: SavedInstrument;
  readonly importedAssetCount: number;
}

function bytesToBase64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): ArrayBuffer {
  if (!value || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('Instrument archive contains invalid audio data.');
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function makeId(prefix: string): string {
  return globalThis.crypto?.randomUUID?.() ?? prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

/** Serializes one saved instrument and every referenced audio asset into a portable JSON archive. */
export async function exportInstrumentArchive(
  saved: SavedInstrument,
  assets: AudioAssetStore,
): Promise<string> {
  const referencedIds = [...new Set(saved.instrument.zones.map(zone => zone.assetId))];
  const archivedAssets: ArchivedAsset[] = [];
  let totalBytes = 0;
  for (const id of referencedIds) {
    const asset = await assets.load(id);
    if (!asset) throw new Error('Cannot export instrument; missing audio asset: ' + id);
    totalBytes += asset.data.byteLength;
    if (totalBytes > MAX_ARCHIVE_BYTES) throw new Error('Instrument archive exceeds the 150 MB export limit.');
    archivedAssets.push({
      id: asset.id,
      name: asset.name,
      mimeType: asset.mimeType,
      updatedAt: asset.updatedAt,
      ...(asset.origin ? { origin: asset.origin } : {}),
      dataBase64: bytesToBase64(asset.data),
    });
  }
  const archive: InstrumentArchive = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    saved,
    assets: archivedAssets,
  };
  return JSON.stringify(archive);
}

/**
 * Imports an archive as a new library entry. Instrument and asset IDs are remapped so
 * imports never overwrite existing samples or silently change references in other projects.
 */
export async function importInstrumentArchive(
  json: string,
  assets: AudioAssetStore,
  library: InstrumentLibraryStore,
): Promise<ImportedInstrument> {
  if (new TextEncoder().encode(json).byteLength > MAX_ARCHIVE_BYTES * 1.5) {
    throw new Error('Instrument archive exceeds the supported import size.');
  }
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw new Error('Instrument archive is not valid JSON.'); }
  if (!raw || typeof raw !== 'object') throw new Error('Instrument archive is invalid.');
  const archive = raw as Partial<InstrumentArchive>;
  if (archive.format !== ARCHIVE_FORMAT || archive.version !== ARCHIVE_VERSION || !archive.saved || !Array.isArray(archive.assets)) {
    throw new Error('Unsupported or malformed instrument archive.');
  }
  const saved = archive.saved;
  const instrument = saved.instrument as InstrumentPackage;
  const packageErrors = validateInstrumentPackage(instrument);
  if (packageErrors.length) throw new Error('Instrument archive contains an invalid instrument: ' + packageErrors.join(' '));
  if (saved.template) {
    const templateErrors = validateInstrumentTemplate(saved.template);
    if (templateErrors.length || saved.template.id !== instrument.id || saved.template.family !== instrument.family) {
      throw new Error('Instrument archive contains an invalid regeneration template.');
    }
  }
  const archiveAssets = new Map<string, ArchivedAsset>();
  for (const item of archive.assets) {
    if (!item || typeof item.id !== 'string' || archiveAssets.has(item.id) ||
        typeof item.name !== 'string' || typeof item.mimeType !== 'string' ||
        !item.mimeType.toLowerCase().startsWith('audio/') || typeof item.dataBase64 !== 'string') {
      throw new Error('Instrument archive contains invalid or duplicate audio asset metadata.');
    }
    archiveAssets.set(item.id, item);
  }
  const referencedIds = [...new Set(instrument.zones.map(zone => zone.assetId))];
  if (referencedIds.length !== archiveAssets.size || referencedIds.some(id => !archiveAssets.has(id))) {
    throw new Error('Instrument archive audio assets do not match the instrument sample mappings.');
  }

  const idMap = new Map<string, string>();
  const newAssets: AudioSampleAsset[] = [];
  let totalBytes = 0;
  for (const oldId of referencedIds) {
    const archived = archiveAssets.get(oldId)!;
    const data = base64ToBytes(archived.dataBase64);
    totalBytes += data.byteLength;
    if (totalBytes > MAX_ARCHIVE_BYTES) throw new Error('Instrument archive exceeds the 150 MB import limit.');
    const id = makeId('vw-imported-asset');
    idMap.set(oldId, id);
    newAssets.push({
      id,
      name: archived.name,
      mimeType: archived.mimeType,
      data,
      updatedAt: archived.updatedAt,
      ...(archived.origin ? { origin: { ...archived.origin } } : {}),
    });
  }

  const instrumentId = makeId('vw-imported-instrument');
  const importedInstrument: InstrumentPackage = {
    ...instrument,
    id: instrumentId,
    name: instrument.name + ' (imported)',
    zones: instrument.zones.map(zone => ({ ...zone, assetId: idMap.get(zone.assetId)! })),
  };
  const template: InstrumentTemplate | undefined = saved.template
    ? { ...saved.template, id: instrumentId, name: importedInstrument.name, targets: saved.template.targets.map(target => ({ ...target })) }
    : undefined;

  const storedIds: string[] = [];
  try {
    for (const asset of newAssets) {
      await assets.save(asset);
      storedIds.push(asset.id);
    }
    const imported = await library.save(importedInstrument, saved.tags, saved.collections ?? [], template);
    return { saved: imported, importedAssetCount: newAssets.length };
  } catch (error) {
    await Promise.all(storedIds.map(id => assets.delete(id).catch(() => undefined)));
    throw error;
  }
}

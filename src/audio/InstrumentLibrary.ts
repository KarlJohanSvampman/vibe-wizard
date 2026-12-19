import type { AudioAssetStore } from './AudioAssetStore.js';
import type { InstrumentPackage } from './InstrumentPackage.js';
import { validateInstrumentPackage } from './InstrumentPackage.js';
import { createInstrumentTemplate, validateInstrumentTemplate, type InstrumentTemplate } from './InstrumentTemplate.js';

export interface SavedInstrument {
  readonly librarySchemaVersion: 1;
  readonly instrument: InstrumentPackage;
  /** Independent regeneration recipe; optional when reading legacy library records. */
  readonly template?: InstrumentTemplate;
  readonly savedAt: string;
  readonly updatedAt: string;
  readonly tags: readonly string[];
  readonly collections?: readonly string[];
}

export interface InstrumentLibraryStore {
  save(instrument: InstrumentPackage, tags?: readonly string[], collections?: readonly string[], template?: InstrumentTemplate): Promise<SavedInstrument>;
  load(id: string): Promise<SavedInstrument | undefined>;
  list(family?: InstrumentPackage['family']): Promise<SavedInstrument[]>;
  findExact(family: InstrumentPackage['family'], prompt: string): Promise<SavedInstrument | undefined>;
  rename(id: string, name: string): Promise<SavedInstrument>;
  delete(id: string): Promise<void>;
}

const DATABASE_NAME = 'vibe-wizard-instrument-library';
const DATABASE_VERSION = 1;
const STORE_NAME = 'instruments';

function cloneEntry(entry: SavedInstrument): SavedInstrument {
  return {
    ...entry,
    instrument: {
      ...entry.instrument,
      zones: entry.instrument.zones.map(zone => ({ ...zone })),
    },
    ...(entry.template ? { template: { ...entry.template, articulations: [...entry.template.articulations], targets: entry.template.targets.map(target => ({ ...target })), ...(entry.template.envelope ? { envelope: { ...entry.template.envelope } } : {}) } } : {}),
    tags: [...entry.tags],
    collections: [...(entry.collections ?? [])],
  };
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'instrument.id' });
        store.createIndex('family', 'instrument.family', { unique: false });
        store.createIndex('name', 'instrument.name', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the instrument library.'));
    request.onblocked = () => reject(new Error('Instrument library upgrade is blocked by another tab.'));
  });
}

/** Persistent manifests are separate from projects; deleting a project never deletes library audio. */
export class IndexedDbInstrumentLibrary implements InstrumentLibraryStore {
  private readonly database: Promise<IDBDatabase>;

  constructor(
    private readonly assets: AudioAssetStore,
    factory: IDBFactory = globalThis.indexedDB,
  ) {
    this.database = openDatabase(factory);
  }

  async save(instrument: InstrumentPackage, tags?: readonly string[], collections?: readonly string[], template?: InstrumentTemplate): Promise<SavedInstrument> {
    const errors = validateInstrumentPackage(instrument);
    if (errors.length) throw new Error('Cannot save invalid instrument: ' + errors.join(' '));
    const previous = await this.load(instrument.id);
    const missing = await Promise.all(instrument.zones.map(async zone => ({
      zone,
      asset: await this.assets.load(zone.assetId),
    })));
    const previousReferences = new Map((previous?.instrument.zones ?? []).map(zone => [zone.id, zone.assetId]));
    const absent = missing.filter(item => !item.asset &&
      previousReferences.get(item.zone.id) !== item.zone.assetId);
    if (absent.length) throw new Error('Cannot save instrument; missing audio assets: ' + absent.map(item => item.zone.assetId).join(', '));
    const savedTemplate = template ?? previous?.template ?? createInstrumentTemplate(instrument);
    const templateErrors = validateInstrumentTemplate(savedTemplate);
    if (templateErrors.length) throw new Error('Cannot save invalid instrument template: ' + templateErrors.join(' '));
    if (savedTemplate.id !== instrument.id || savedTemplate.family !== instrument.family) throw new Error('Instrument template must match the saved instrument ID and family.');
    const now = new Date().toISOString();
    const entry: SavedInstrument = {
      librarySchemaVersion: 1,
      instrument: { ...instrument, zones: instrument.zones.map(zone => ({ ...zone })) },
      template: savedTemplate,
      savedAt: previous?.savedAt ?? now,
      updatedAt: now,
      tags: [...new Set((tags ?? previous?.tags ?? []).map(tag => tag.trim()).filter(Boolean))],
      collections: [...new Set((collections ?? previous?.collections ?? []).map(name => name.trim()).filter(Boolean))],
    };
    const database = await this.database;
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(cloneEntry(entry));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not save instrument to the library.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Instrument library save was aborted.'));
    });
    return cloneEntry(entry);
  }

  async load(id: string): Promise<SavedInstrument | undefined> {
    const database = await this.database;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(id);
      request.onsuccess = () => resolve(request.result ? cloneEntry(request.result as SavedInstrument) : undefined);
      request.onerror = () => reject(request.error ?? new Error('Could not load instrument from the library.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Instrument library read was aborted.'));
    });
  }

  async list(family?: InstrumentPackage['family']): Promise<SavedInstrument[]> {
    const database = await this.database;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly');
      const source = family
        ? transaction.objectStore(STORE_NAME).index('family').getAll(IDBKeyRange.only(family))
        : transaction.objectStore(STORE_NAME).getAll();
      source.onsuccess = () => resolve((source.result as SavedInstrument[])
        .map(cloneEntry)
        .sort((a, b) => a.instrument.name.localeCompare(b.instrument.name)));
      source.onerror = () => reject(source.error ?? new Error('Could not list saved instruments.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Instrument library listing was aborted.'));
    });
  }

  async findExact(family: InstrumentPackage['family'], prompt: string): Promise<SavedInstrument | undefined> {
    const normalized = prompt.trim().toLocaleLowerCase();
    if (!normalized) return undefined;
    const entries = await this.list(family);
    return entries.find(entry => entry.instrument.prompt.trim().toLocaleLowerCase() === normalized);
  }

  async rename(id: string, name: string): Promise<SavedInstrument> {
    const entry = await this.load(id);
    const normalized = name.trim();
    if (!entry) throw new Error('Instrument not found in library: ' + id);
    if (!normalized || normalized.length > 120) throw new Error('Instrument name must contain 1–120 characters.');
    return this.save({ ...entry.instrument, name: normalized }, entry.tags);
  }

  async delete(id: string): Promise<void> {
    const database = await this.database;
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).delete(id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not delete instrument from the library.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Instrument library deletion was aborted.'));
    });
    // Audio assets are intentionally retained: projects or other saved instruments may reference them.
  }
}


export class MemoryInstrumentLibrary implements InstrumentLibraryStore {
  private readonly entries = new Map<string, SavedInstrument>();

  constructor(private readonly assets: AudioAssetStore) {}

  async save(instrument: InstrumentPackage, tags?: readonly string[], collections?: readonly string[], template?: InstrumentTemplate): Promise<SavedInstrument> {
    const errors = validateInstrumentPackage(instrument);
    if (errors.length) throw new Error('Cannot save invalid instrument: ' + errors.join(' '));
    const previous = this.entries.get(instrument.id);
    const previousReferences = new Map((previous?.instrument.zones ?? []).map(zone => [zone.id, zone.assetId]));
    for (const zone of instrument.zones) {
      if (!await this.assets.load(zone.assetId) && previousReferences.get(zone.id) !== zone.assetId) {
        throw new Error('Cannot save instrument; missing audio asset: ' + zone.assetId);
      }
    }
    const savedTemplate = template ?? previous?.template ?? createInstrumentTemplate(instrument);
    const templateErrors = validateInstrumentTemplate(savedTemplate);
    if (templateErrors.length) throw new Error('Cannot save invalid instrument template: ' + templateErrors.join(' '));
    if (savedTemplate.id !== instrument.id || savedTemplate.family !== instrument.family) throw new Error('Instrument template must match the saved instrument ID and family.');
    const now = new Date().toISOString();
    const entry: SavedInstrument = {
      librarySchemaVersion: 1,
      instrument: { ...instrument, zones: instrument.zones.map(zone => ({ ...zone })) },
      template: savedTemplate,
      savedAt: previous?.savedAt ?? now,
      updatedAt: now,
      tags: [...new Set((tags ?? previous?.tags ?? []).map(tag => tag.trim()).filter(Boolean))],
      collections: [...new Set((collections ?? previous?.collections ?? []).map(name => name.trim()).filter(Boolean))],
    };
    this.entries.set(instrument.id, cloneEntry(entry));
    return cloneEntry(entry);
  }

  async load(id: string): Promise<SavedInstrument | undefined> {
    const entry = this.entries.get(id);
    return entry ? cloneEntry(entry) : undefined;
  }

  async list(family?: InstrumentPackage['family']): Promise<SavedInstrument[]> {
    return [...this.entries.values()]
      .filter(entry => !family || entry.instrument.family === family)
      .map(cloneEntry)
      .sort((a, b) => a.instrument.name.localeCompare(b.instrument.name));
  }

  async findExact(family: InstrumentPackage['family'], prompt: string): Promise<SavedInstrument | undefined> {
    const normalized = prompt.trim().toLocaleLowerCase();
    return (await this.list(family)).find(entry => entry.instrument.prompt.trim().toLocaleLowerCase() === normalized);
  }

  async rename(id: string, name: string): Promise<SavedInstrument> {
    const entry = await this.load(id);
    const normalized = name.trim();
    if (!entry) throw new Error('Instrument not found in library: ' + id);
    if (!normalized || normalized.length > 120) throw new Error('Instrument name must contain 1–120 characters.');
    return this.save({ ...entry.instrument, name: normalized }, entry.tags);
  }

  async delete(id: string): Promise<void> {
    this.entries.delete(id);
  }
}

export function createInstrumentLibrary(
  assets: AudioAssetStore,
  factory: IDBFactory | undefined = globalThis.indexedDB,
): InstrumentLibraryStore {
  return factory
    ? new IndexedDbInstrumentLibrary(assets, factory)
    : new MemoryInstrumentLibrary(assets);
}

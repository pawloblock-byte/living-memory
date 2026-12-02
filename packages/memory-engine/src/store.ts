import type { EngineState } from '@living-memory/shared-types';
import type { StatePatch } from './serialization.js';
import { decodeState, encodeState } from './serialization.js';

export interface Persistence {
  load(): Promise<EngineState | undefined>;
  save(state: EngineState): Promise<void>;
  /** Optional fast path: persist an already-compacted JSON snapshot. */
  saveSerialized?(json: string): Promise<void>;
  /** Persist a small append-only change set instead of a full snapshot. */
  appendPatch?(patch: StatePatch): Promise<void>;
}

export function emptyState(): EngineState {
  return {
    memories: [],
    links: [],
    projects: [],
    sessions: [],
    logs: [],
    agents: [],
    meta: { version: 1, lastMaintenanceAt: 0, lastReflectionAt: 0 },
  };
}

/** In-memory persistence, useful for tests and ephemeral sessions. */
export class MemoryPersistence implements Persistence {
  private state?: EngineState;

  async load(): Promise<EngineState | undefined> {
    return this.state ? structuredClone(this.state) : undefined;
  }

  async save(state: EngineState): Promise<void> {
    this.state = structuredClone(state);
  }

  async saveSerialized(json: string): Promise<void> {
    this.state = decodeState(JSON.parse(json) as EngineState);
  }
}

/**
 * Symmetric string encryption used to seal the snapshot at rest. The browser
 * implementation uses a non-extractable AES-256-GCM CryptoKey; the engine only
 * sees ciphertext and never the key.
 */
export interface Encryptor {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
}

export interface IndexedDbOptions {
  encryptor?: Encryptor;
}

/**
 * Browser persistence backed by IndexedDB. One record holds the whole living
 * state so export/import and recovery are trivial. For very large stores the
 * Postgres adapter (server) is the recommended backend.
 *
 * When an `encryptor` is supplied, the snapshot is stored as an encrypted
 * envelope instead of a plain object. Legacy plaintext snapshots are migrated
 * transparently on first load.
 */
export class IndexedDbPersistence implements Persistence {
  private dbName: string;
  private storeName = 'living-memory';
  private key = 'state';
  private encryptor?: Encryptor;

  constructor(dbName = 'living-memory', options: IndexedDbOptions = {}) {
    this.dbName = dbName;
    this.encryptor = options.encryptor;
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.storeName)) db.createObjectStore(this.storeName);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private async readRaw(): Promise<unknown> {
    const db = await this.open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, 'readonly');
        const req = tx.objectStore(this.storeName).get(this.key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  }

  private async writeRaw(value: unknown): Promise<void> {
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).put(value, this.key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  async load(): Promise<EngineState | undefined> {
    const raw = (await this.readRaw()) as { __encrypted?: string } | EngineState | undefined;
    if (!raw) return undefined;

    if (typeof raw === 'object' && typeof (raw as { __encrypted?: unknown }).__encrypted === 'string') {
      if (!this.encryptor) {
        throw new Error('This mind is encrypted. A decryptor is required to open it.');
      }
      const json = await this.encryptor.decrypt((raw as { __encrypted: string }).__encrypted);
      return decodeState(JSON.parse(json) as EngineState);
    }

    // Legacy plaintext snapshot: migrate it to an encrypted envelope.
    if (this.encryptor) await this.save(decodeState(raw as EngineState));
    return decodeState(raw as EngineState);
  }

  async save(state: EngineState): Promise<void> {
    await this.saveSerialized(JSON.stringify(encodeState(state)));
  }

  async saveSerialized(json: string): Promise<void> {
    const value = this.encryptor
      ? { __encrypted: await this.encryptor.encrypt(json), v: 2 }
      : decodeState(JSON.parse(json) as EngineState);
    await this.writeRaw(value);
  }
}

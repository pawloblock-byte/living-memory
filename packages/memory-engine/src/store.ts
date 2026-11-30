import type { EngineState } from '@living-memory/shared-types';

export interface Persistence {
  load(): Promise<EngineState | undefined>;
  save(state: EngineState): Promise<void>;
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
}

/**
 * Browser persistence backed by IndexedDB. One record holds the whole living
 * state so export/import and recovery are trivial. For very large stores the
 * Postgres adapter (server) is the recommended backend.
 */
export class IndexedDbPersistence implements Persistence {
  private dbName: string;
  private storeName = 'living-memory';
  private key = 'state';

  constructor(dbName = 'living-memory') {
    this.dbName = dbName;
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

  async load(): Promise<EngineState | undefined> {
    const db = await this.open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, 'readonly');
        const req = tx.objectStore(this.storeName).get(this.key);
        req.onsuccess = () => resolve(req.result as EngineState | undefined);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  }

  async save(state: EngineState): Promise<void> {
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(this.storeName, 'readwrite');
        tx.objectStore(this.storeName).put(state, this.key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
}

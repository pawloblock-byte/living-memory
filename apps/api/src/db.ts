import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Persistence } from '@living-memory/memory-engine';
import type { EngineState } from '@living-memory/shared-types';
import { decryptSecret, encryptSecret } from './security.js';

export interface Driver {
  kind: 'sqlite' | 'postgres';
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<number>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export async function createDriver(): Promise<Driver> {
  const url = process.env.DATABASE_URL;
  if (url && /^postgres(ql)?:\/\//.test(url)) {
    const pool = new Pool({ connectionString: url, max: 10 });
    await pool.query('SELECT 1');
    return {
      kind: 'postgres',
      async all<T>(sql: string, params: unknown[] = []) {
        const res = await pool.query(toPg(sql), params);
        return res.rows as T[];
      },
      async run(sql: string, params: unknown[] = []) {
        const res = await pool.query(toPg(sql), params);
        return res.rowCount ?? 0;
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      async close() {
        await pool.end();
      },
    };
  }

  const file = process.env.SQLITE_PATH || `${process.env.DATA_DIR || './data'}/living-memory.sqlite`;
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  return {
    kind: 'sqlite',
    async all<T>(sql: string, params: unknown[] = []) {
      return db.prepare(sql).all(...(params as never[])) as T[];
    },
    async run(sql: string, params: unknown[] = []) {
      const result = db.prepare(sql).run(...(params as never[]));
      return Number(result.changes ?? 0);
    },
    async exec(sql: string) {
      db.exec(sql);
    },
    async close() {
      db.close();
    },
  };
}

/** Convert `?` placeholders to `$1..$n` for Postgres. Our SQL contains no literal `?`. */
function toPg(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

export async function initSchema(db: Driver): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS memory_state (
      id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_users (
      id TEXT PRIMARY KEY,
      wallet_address TEXT,
      google_sub TEXT,
      display_name TEXT,
      encrypted_llm_key TEXT,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS subscriptions (
      user_id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nonces (
      nonce TEXT PRIMARY KEY,
      created_at BIGINT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS used_payments (
      signature TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_wallet ON app_users (wallet_address);
    CREATE INDEX IF NOT EXISTS idx_users_google ON app_users (google_sub);
  `);
}

/** Durable engine persistence: one portable JSON snapshot (works on SQLite + Postgres). */
export class DbStateStore implements Persistence {
  constructor(private db: Driver, private id = 'global') {}

  async load(): Promise<EngineState | undefined> {
    const rows = await this.db.all<{ state: string }>('SELECT state FROM memory_state WHERE id = ?', [this.id]);
    if (!rows[0]) return undefined;
    const raw = rows[0].state;
    try {
      if (raw.startsWith('lmenc:')) return JSON.parse(decryptSecret(raw.slice(6))) as EngineState;
      // Legacy plaintext snapshot: migrate it to an encrypted envelope.
      const state = JSON.parse(raw) as EngineState;
      await this.save(state);
      return state;
    } catch {
      return undefined;
    }
  }

  async save(state: EngineState): Promise<void> {
    await this.db.run(
      'INSERT INTO memory_state (id, state, updated_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at',
      [this.id, 'lmenc:' + encryptSecret(JSON.stringify(state)), Date.now()],
    );
  }
}

export interface StoredUser {
  id: string;
  wallet_address: string | null;
  google_sub: string | null;
  display_name: string | null;
  encrypted_llm_key: string | null;
  created_at: number;
}

export async function findUserByWallet(db: Driver, wallet: string): Promise<StoredUser | undefined> {
  const rows = await db.all<StoredUser>('SELECT * FROM app_users WHERE wallet_address = ?', [wallet]);
  return rows[0];
}

export async function findUserByGoogle(db: Driver, sub: string): Promise<StoredUser | undefined> {
  const rows = await db.all<StoredUser>('SELECT * FROM app_users WHERE google_sub = ?', [sub]);
  return rows[0];
}

export async function getUser(db: Driver, id: string): Promise<StoredUser | undefined> {
  const rows = await db.all<StoredUser>('SELECT * FROM app_users WHERE id = ?', [id]);
  return rows[0];
}

export async function upsertUser(
  db: Driver,
  user: { id: string; walletAddress?: string; googleSub?: string; displayName?: string },
): Promise<StoredUser> {
  const existing = await getUser(db, user.id);
  if (existing) {
    await db.run('UPDATE app_users SET wallet_address = ?, google_sub = ?, display_name = ? WHERE id = ?', [
      user.walletAddress ?? existing.wallet_address,
      user.googleSub ?? existing.google_sub,
      user.displayName ?? existing.display_name,
      user.id,
    ]);
  } else {
    await db.run(
      'INSERT INTO app_users (id, wallet_address, google_sub, display_name, encrypted_llm_key, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [user.id, user.walletAddress ?? null, user.googleSub ?? null, user.displayName ?? null, null, Date.now()],
    );
  }
  return (await getUser(db, user.id))!;
}

export async function setUserKey(db: Driver, userId: string, encrypted: string | null): Promise<void> {
  await db.run('UPDATE app_users SET encrypted_llm_key = ? WHERE id = ?', [encrypted, userId]);
}

export async function getSubscriptionRow(db: Driver, userId: string): Promise<unknown | undefined> {
  const rows = await db.all<{ data: string }>('SELECT data FROM subscriptions WHERE user_id = ?', [userId]);
  if (!rows[0]) return undefined;
  try {
    return JSON.parse(rows[0].data);
  } catch {
    return undefined;
  }
}

export async function saveSubscriptionRow(db: Driver, userId: string, data: unknown): Promise<void> {
  await db.run(
    'INSERT INTO subscriptions (user_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
    [userId, JSON.stringify(data), Date.now()],
  );
}

export async function createNonceRow(db: Driver, nonce: string): Promise<void> {
  await db.run('INSERT INTO nonces (nonce, created_at, used) VALUES (?, ?, 0)', [nonce, Date.now()]);
}

export async function consumeNonceRow(db: Driver, nonce: string, maxAgeMs = 10 * 60_000): Promise<boolean> {
  const cutoff = Date.now() - maxAgeMs;
  // Atomic single-use claim: two concurrent requests cannot both win.
  const claimed = await db.run('UPDATE nonces SET used = 1 WHERE nonce = ? AND used = 0 AND created_at >= ?', [
    nonce,
    cutoff,
  ]);
  await db.run('DELETE FROM nonces WHERE created_at < ?', [Date.now() - 24 * 3600_000]);
  return claimed === 1;
}


/** Claim an on-chain signature exactly once. Idempotent for the same user. */
export async function claimPayment(db: Driver, signature: string, userId: string): Promise<boolean> {
  await db.run(
    'INSERT INTO used_payments (signature, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT (signature) DO NOTHING',
    [signature, userId, Date.now()],
  );
  const rows = await db.all<{ user_id: string }>('SELECT user_id FROM used_payments WHERE signature = ?', [signature]);
  return rows[0]?.user_id === userId;
}

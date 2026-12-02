import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  applyStatePatch,
  decodePatch,
  decodeState,
  encodePatch,
  encodeState,
  type Persistence,
  type StatePatch,
} from '@living-memory/memory-engine';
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
  const pglitePath = process.env.PGLITE_PATH || (url?.startsWith('pglite:') ? url.slice('pglite:'.length) : '');
  if (pglitePath) {
    const pglite = new PGlite(pglitePath);
    await pglite.query('SELECT 1');
    return {
      kind: 'postgres',
      async all<T>(sql: string, params: unknown[] = []) {
        const res = await pglite.query(toPg(sql), params);
        return res.rows as T[];
      },
      async run(sql: string, params: unknown[] = []) {
        const res = await pglite.query(toPg(sql), params);
        return res.affectedRows ?? 0;
      },
      async exec(sql: string) {
        await pglite.exec(sql);
      },
      async close() {
        await pglite.close();
      },
    };
  }
  if (url && /^postgres(ql)?:\/\//.test(url)) {
    const pool = new Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX || 20),
      idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS || 30_000),
      connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 10_000),
      statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15_000),
      query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 20_000),
      application_name: process.env.PG_APP_NAME || 'living-memory-api',
      allowExitOnIdle: true,
    });
    pool.on('error', (err) => console.warn('[db] idle postgres client error:', err.message));
    const query = (text: string, params: unknown[] = []) => retryClosedConnection(() => pool.query(toPg(text), params));
    for (let attempt = 1; ; attempt++) {
      try {
        await query('SELECT 1');
        break;
      } catch (err) {
        if (attempt >= 5) throw err;
        await new Promise((resolve) => setTimeout(resolve, attempt * 500));
      }
    }
    return {
      kind: 'postgres',
      async all<T>(sql: string, params: unknown[] = []) {
        const res = await query(sql, params);
        return res.rows as T[];
      },
      async run(sql: string, params: unknown[] = []) {
        const res = await query(sql, params);
        return res.rowCount ?? 0;
      },
      async exec(sql: string) {
        await query(sql);
      },
      async close() {
        await pool.end();
      },
    };
  }

  const { DatabaseSync } = await import('node:sqlite');
  const file = process.env.SQLITE_PATH || `${process.env.DATA_DIR || './data'}/living-memory.sqlite`;
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA temp_store = MEMORY;');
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

/**
 * Managed/serverless Postgres pauses idle instances and drops their TCP
 * connections. The pool can hold a dead client, so the first statement fails
 * once with a closed-connection error. Retry that one transient failure; do
 * not retry constraint, syntax or authentication errors.
 */
function retryClosedConnection<T>(query: () => Promise<T>): Promise<T> {
  return query().catch(async (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    if (!/server closed the connection unexpectedly|Connection terminated|connection error|ECONNRESET|EPIPE/i.test(message)) {
      throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    return query();
  });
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
    CREATE TABLE IF NOT EXISTS memory_journal (
      shard_id TEXT NOT NULL,
      seq ${db.kind === 'postgres' ? 'BIGSERIAL' : 'INTEGER'} PRIMARY KEY${db.kind === 'postgres' ? '' : ' AUTOINCREMENT'},
      data TEXT NOT NULL,
      created_at BIGINT NOT NULL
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
    CREATE TABLE IF NOT EXISTS payment_intents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      reference TEXT NOT NULL UNIQUE,
      recipient TEXT NOT NULL,
      amount_lamports BIGINT NOT NULL,
      amount_usd DOUBLE PRECISION NOT NULL,
      plan TEXT NOT NULL,
      memo TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      signature TEXT,
      created_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL,
      paid_at BIGINT
    );
    CREATE TABLE IF NOT EXISTS user_snapshots (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      data TEXT NOT NULL,
      size INTEGER NOT NULL,
      reason TEXT,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'team',
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_members (
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (team_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS agent_shares (
      agent_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      role TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (agent_id, team_id)
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      team_id TEXT,
      action TEXT NOT NULL,
      target TEXT,
      meta TEXT,
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS schema_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_owners (
      agent_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_wallet ON app_users (wallet_address);
    CREATE INDEX IF NOT EXISTS idx_users_google ON app_users (google_sub);
    CREATE INDEX IF NOT EXISTS idx_payment_intents_user ON payment_intents (user_id, status);
    CREATE INDEX IF NOT EXISTS idx_payment_intents_expiry ON payment_intents (status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_user_snapshots_user ON user_snapshots (user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_nonces_created ON nonces (created_at);
    CREATE INDEX IF NOT EXISTS idx_used_payments_created ON used_payments (created_at);
    CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members (user_id);
    CREATE INDEX IF NOT EXISTS idx_agent_shares_team ON agent_shares (team_id);
    CREATE INDEX IF NOT EXISTS idx_agent_shares_agent ON agent_shares (agent_id);
    CREATE INDEX IF NOT EXISTS idx_audit_team ON audit_log (team_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_agent_owners_user ON agent_owners (user_id);
    CREATE INDEX IF NOT EXISTS idx_memory_journal_shard ON memory_journal (shard_id, seq);
  `);
  // These are created separately: a legacy database may still contain duplicate
  // wallet/google rows. The API keeps working, and the operator gets a clear log
  // line instead of a failed startup.
  for (const sql of [
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_wallet ON app_users (wallet_address) WHERE wallet_address IS NOT NULL',
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_google ON app_users (google_sub) WHERE google_sub IS NOT NULL',
  ]) {
    try {
      await db.exec(sql);
    } catch (err) {
      console.warn(`[db] could not create unique index: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

export async function getSchemaMeta(db: Driver, key: string): Promise<string | undefined> {
  const rows = await db.all<{ value: string }>('SELECT value FROM schema_meta WHERE key = ?', [key]);
  return rows[0]?.value;
}

export async function setSchemaMeta(db: Driver, key: string, value: string): Promise<void> {
  await db.run(
    'INSERT INTO schema_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

export async function upsertAgentOwner(db: Driver, agentId: string, userId: string): Promise<void> {
  await db.run(
    'INSERT INTO agent_owners (agent_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT (agent_id) DO UPDATE SET user_id = excluded.user_id',
    [agentId, userId, Date.now()],
  );
}

export async function getAgentOwner(db: Driver, agentId: string): Promise<string | undefined> {
  const rows = await db.all<{ user_id: string }>('SELECT user_id FROM agent_owners WHERE agent_id = ?', [agentId]);
  return rows[0]?.user_id;
}

/** Durable engine persistence: one portable JSON snapshot (works on SQLite + Postgres). */
export class DbStateStore implements Persistence {
  constructor(private db: Driver, private id = 'global') {}

  async load(): Promise<EngineState | undefined> {
    const rows = await this.db.all<{ state: string }>('SELECT state FROM memory_state WHERE id = ?', [this.id]);
    if (!rows[0]) return undefined;
    const raw = rows[0].state;
    try {
      let state: EngineState;
      if (raw.startsWith('lmenc:')) state = decodeState(JSON.parse(decryptSecret(raw.slice(6))) as EngineState);
      else {
        // Legacy plaintext snapshot: migrate it to an encrypted envelope below.
        state = decodeState(JSON.parse(raw) as EngineState);
      }
      const journal = await this.db.all<{ data: string }>(
        'SELECT data FROM memory_journal WHERE shard_id = ? ORDER BY seq',
        [this.id],
      );
      if (journal.length) {
        for (const row of journal) state = applyStatePatch(state, decodePatch(JSON.parse(row.data) as StatePatch));
        // Replaying the journal made the snapshot stale; compact immediately.
        await this.save(state);
      } else if (!raw.startsWith('lmenc:')) {
        await this.save(state);
      }
      return state;
    } catch {
      return undefined;
    }
  }

  async save(state: EngineState): Promise<void> {
    await this.saveSerialized(JSON.stringify(encodeState(state)));
  }

  async saveSerialized(json: string): Promise<void> {
    const sealed = 'lmenc:' + encryptSecret(json);
    await this.db.run(
      'INSERT INTO memory_state (id, state, updated_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at',
      [this.id, sealed, Date.now()],
    );
    // Everything up to this snapshot is now durable; older journal rows are redundant.
    await this.db.run('DELETE FROM memory_journal WHERE shard_id = ?', [this.id]);
  }

  async appendPatch(patch: StatePatch): Promise<void> {
    await this.db.run('INSERT INTO memory_journal (shard_id, data, created_at) VALUES (?, ?, ?)', [
      this.id,
      JSON.stringify(encodePatch(patch)),
      Date.now(),
    ]);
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

let lastNonceCleanup = 0;
export async function consumeNonceRow(db: Driver, nonce: string, maxAgeMs = 10 * 60_000): Promise<boolean> {
  const cutoff = Date.now() - maxAgeMs;
  // Atomic single-use claim: two concurrent requests cannot both win.
  const claimed = await db.run('UPDATE nonces SET used = 1 WHERE nonce = ? AND used = 0 AND created_at >= ?', [
    nonce,
    cutoff,
  ]);
  // Avoid a write on every login under load; stale nonces are harmless after
  // the 10 minute window, so a five minute sweep is enough.
  const now = Date.now();
  if (now - lastNonceCleanup > 5 * 60_000) {
    lastNonceCleanup = now;
    await db.run('DELETE FROM nonces WHERE created_at < ?', [now - 24 * 3600_000]);
  }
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


export interface PaymentIntentRow {
  id: string;
  user_id: string;
  reference: string;
  recipient: string;
  amount_lamports: number | string;
  amount_usd: number | string;
  plan: string;
  memo: string;
  status: 'pending' | 'paid' | 'expired';
  signature: string | null;
  created_at: number | string;
  expires_at: number | string;
  paid_at: number | string | null;
}

export async function createPaymentIntentRow(
  db: Driver,
  intent: {
    id: string;
    userId: string;
    reference: string;
    recipient: string;
    amountLamports: number;
    amountUsd: number;
    plan: string;
    memo: string;
    createdAt: number;
    expiresAt: number;
  },
): Promise<void> {
  await db.run(
    `INSERT INTO payment_intents
      (id, user_id, reference, recipient, amount_lamports, amount_usd, plan, memo, status, signature, created_at, expires_at, paid_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?, NULL)`,
    [
      intent.id,
      intent.userId,
      intent.reference,
      intent.recipient,
      intent.amountLamports,
      intent.amountUsd,
      intent.plan,
      intent.memo,
      intent.createdAt,
      intent.expiresAt,
    ],
  );
}

export async function getPaymentIntentRow(
  db: Driver,
  id: string,
  userId?: string,
): Promise<PaymentIntentRow | undefined> {
  const rows = userId
    ? await db.all<PaymentIntentRow>('SELECT * FROM payment_intents WHERE id = ? AND user_id = ?', [id, userId])
    : await db.all<PaymentIntentRow>('SELECT * FROM payment_intents WHERE id = ?', [id]);
  return rows[0];
}

/** Atomically bind one on-chain signature to one pending intent. */
export async function claimPaymentIntent(
  db: Driver,
  input: { id: string; userId: string; signature: string; now: number; graceMs?: number },
): Promise<boolean> {
  const grace = input.graceMs ?? 0;
  const changed = await db.run(
    `UPDATE payment_intents
        SET status = 'paid', signature = ?, paid_at = ?
      WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at + ? >= ?`,
    [input.signature, input.now, input.id, input.userId, grace, input.now],
  );
  return changed === 1;
}

export async function expireStalePaymentIntents(db: Driver, now = Date.now()): Promise<void> {
  await db.run("UPDATE payment_intents SET status = 'expired' WHERE status = 'pending' AND expires_at < ?", [now]);
}


/* ----------------------------- Cloud snapshots ----------------------------- */

export interface UserSnapshotRow {
  id: string;
  user_id: string;
  data: string;
  size: number | string;
  reason: string | null;
  created_at: number | string;
}

export async function createUserSnapshot(
  db: Driver,
  input: { id: string; userId: string; data: string; size: number; reason?: string; createdAt: number },
): Promise<void> {
  await db.run(
    'INSERT INTO user_snapshots (id, user_id, data, size, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [input.id, input.userId, input.data, input.size, input.reason ?? null, input.createdAt],
  );
}

export async function listUserSnapshots(
  db: Driver,
  userId: string,
  limit = 30,
): Promise<Array<{ id: string; size: number; reason: string | null; createdAt: number }>> {
  const rows = await db.all<UserSnapshotRow>(
    'SELECT id, size, reason, created_at FROM user_snapshots WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [userId, limit],
  );
  return rows.map((r) => ({ id: r.id, size: Number(r.size), reason: r.reason, createdAt: Number(r.created_at) }));
}

export async function getLatestUserSnapshot(db: Driver, userId: string): Promise<UserSnapshotRow | undefined> {
  const rows = await db.all<UserSnapshotRow>(
    'SELECT * FROM user_snapshots WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
    [userId],
  );
  return rows[0];
}

export async function getUserSnapshot(db: Driver, userId: string, id: string): Promise<UserSnapshotRow | undefined> {
  const rows = await db.all<UserSnapshotRow>('SELECT * FROM user_snapshots WHERE user_id = ? AND id = ?', [userId, id]);
  return rows[0];
}

export async function deleteUserSnapshot(db: Driver, userId: string, id: string): Promise<boolean> {
  return (await db.run('DELETE FROM user_snapshots WHERE user_id = ? AND id = ?', [userId, id])) === 1;
}

export async function pruneUserSnapshots(db: Driver, userId: string, keep = 30): Promise<void> {
  await db.run(
    `DELETE FROM user_snapshots
      WHERE user_id = ? AND id NOT IN (
        SELECT id FROM user_snapshots WHERE user_id = ? ORDER BY created_at DESC LIMIT ?
      )`,
    [userId, userId, keep],
  );
}

/* -------------------------------- Teams / RBAC ----------------------------- */

export type TeamRole = 'owner' | 'admin' | 'member' | 'viewer';
export type ShareRole = 'viewer' | 'member';

export interface TeamRow {
  id: string;
  name: string;
  owner_user_id: string;
  plan: string;
  created_at: number | string;
}

export interface TeamMemberRow {
  team_id: string;
  user_id: string;
  role: TeamRole;
  created_at: number | string;
}

const ROLE_RANK: Record<TeamRole, number> = { viewer: 1, member: 2, admin: 3, owner: 4 };

export function roleAtLeast(role: TeamRole | undefined, min: TeamRole): boolean {
  return !!role && ROLE_RANK[role] >= ROLE_RANK[min];
}

export function bestRole(roles: TeamRole[]): TeamRole | undefined {
  return roles.sort((a, b) => ROLE_RANK[b] - ROLE_RANK[a])[0];
}

export async function createTeam(
  db: Driver,
  input: { id: string; name: string; ownerUserId: string; now: number },
): Promise<TeamRow> {
  await db.run(
    "INSERT INTO teams (id, name, owner_user_id, plan, created_at) VALUES (?, ?, ?, 'team', ?)",
    [input.id, input.name, input.ownerUserId, input.now],
  );
  await db.run(
    "INSERT INTO team_members (team_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)",
    [input.id, input.ownerUserId, input.now],
  );
  return (await getTeam(db, input.id))!;
}

export async function getTeam(db: Driver, teamId: string): Promise<TeamRow | undefined> {
  const rows = await db.all<TeamRow>('SELECT * FROM teams WHERE id = ?', [teamId]);
  return rows[0];
}

export async function listTeamsForUser(db: Driver, userId: string): Promise<Array<TeamRow & { role: TeamRole }>> {
  const rows = await db.all<TeamRow & { role: TeamRole }>(
    `SELECT t.*, m.role FROM teams t
      JOIN team_members m ON m.team_id = t.id
     WHERE m.user_id = ? ORDER BY t.created_at DESC`,
    [userId],
  );
  return rows;
}

export async function getTeamMember(db: Driver, teamId: string, userId: string): Promise<TeamMemberRow | undefined> {
  const rows = await db.all<TeamMemberRow>('SELECT * FROM team_members WHERE team_id = ? AND user_id = ?', [teamId, userId]);
  return rows[0];
}

export async function listTeamMembers(db: Driver, teamId: string): Promise<TeamMemberRow[]> {
  return db.all<TeamMemberRow>('SELECT * FROM team_members WHERE team_id = ? ORDER BY created_at ASC', [teamId]);
}

export async function addTeamMember(
  db: Driver,
  input: { teamId: string; userId: string; role: TeamRole; now: number },
): Promise<void> {
  await db.run(
    `INSERT INTO team_members (team_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (team_id, user_id) DO UPDATE SET role = excluded.role`,
    [input.teamId, input.userId, input.role, input.now],
  );
}

export async function removeTeamMember(db: Driver, teamId: string, userId: string): Promise<boolean> {
  return (await db.run("DELETE FROM team_members WHERE team_id = ? AND user_id = ? AND role <> 'owner'", [teamId, userId])) === 1;
}

export async function shareAgent(
  db: Driver,
  input: { agentId: string; teamId: string; role: ShareRole; now: number },
): Promise<void> {
  await db.run(
    `INSERT INTO agent_shares (agent_id, team_id, role, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (agent_id, team_id) DO UPDATE SET role = excluded.role`,
    [input.agentId, input.teamId, input.role, input.now],
  );
}

export async function unshareAgent(db: Driver, agentId: string, teamId: string): Promise<boolean> {
  return (await db.run('DELETE FROM agent_shares WHERE agent_id = ? AND team_id = ?', [agentId, teamId])) === 1;
}

export async function listAgentShares(db: Driver, agentId: string): Promise<Array<{ team_id: string; role: ShareRole }>> {
  return db.all<{ team_id: string; role: ShareRole }>('SELECT team_id, role FROM agent_shares WHERE agent_id = ?', [agentId]);
}

export async function listSharedAgentsForUser(
  db: Driver,
  userId: string,
): Promise<Array<{ agentId: string; teamId: string; role: TeamRole }>> {
  const rows = await db.all<{ agent_id: string; team_id: string; role: TeamRole; share_role: ShareRole }>(
    `SELECT s.agent_id, s.team_id, m.role, s.role AS share_role
       FROM agent_shares s
       JOIN team_members m ON m.team_id = s.team_id
      WHERE m.user_id = ?`,
    [userId],
  );
  return rows.map((r) => ({
    agentId: r.agent_id,
    teamId: r.team_id,
    role: r.share_role === 'viewer' ? 'viewer' : r.role,
  }));
}

export async function listTeamAgents(
  db: Driver,
  teamId: string,
): Promise<Array<{ agentId: string; role: ShareRole; createdAt: number }>> {
  const rows = await db.all<{ agent_id: string; role: ShareRole; created_at: number | string }>(
    'SELECT agent_id, role, created_at FROM agent_shares WHERE team_id = ? ORDER BY created_at ASC',
    [teamId],
  );
  return rows.map((r) => ({ agentId: r.agent_id, role: r.role, createdAt: Number(r.created_at) }));
}

export async function getSharedAgentRole(db: Driver, userId: string, agentId: string): Promise<TeamRole | undefined> {
  const rows = await db.all<{ role: TeamRole; share_role: ShareRole }>(
    `SELECT m.role, s.role AS share_role
       FROM agent_shares s
       JOIN team_members m ON m.team_id = s.team_id
      WHERE s.agent_id = ? AND m.user_id = ?`,
    [agentId, userId],
  );
  const roles = rows.map((r) => (r.share_role === 'viewer' ? 'viewer' : r.role));
  return bestRole(roles);
}

export async function recordAudit(
  db: Driver,
  input: { id: string; actorUserId: string; teamId?: string | null; action: string; target?: string; meta?: unknown; now: number },
): Promise<void> {
  await db.run(
    'INSERT INTO audit_log (id, actor_user_id, team_id, action, target, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [input.id, input.actorUserId, input.teamId ?? null, input.action, input.target ?? null, input.meta ? JSON.stringify(input.meta) : null, input.now],
  );
}

export async function listAudit(db: Driver, teamId: string, limit = 100): Promise<Array<Record<string, unknown>>> {
  const rows = await db.all<{ id: string; actor_user_id: string; action: string; target: string | null; meta: string | null; created_at: number | string }>(
    'SELECT * FROM audit_log WHERE team_id = ? ORDER BY created_at DESC LIMIT ?',
    [teamId, limit],
  );
  return rows.map((r) => ({
    id: r.id,
    actorUserId: r.actor_user_id,
    action: r.action,
    target: r.target,
    meta: r.meta ? JSON.parse(r.meta) : null,
    createdAt: Number(r.created_at),
  }));
}

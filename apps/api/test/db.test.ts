import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { emptyState } from '@living-memory/memory-engine';
import { DbStateStore, createDriver, initSchema } from '../src/db.js';

process.env.MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

const path = `/tmp/lm-db-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`;
process.env.SQLITE_PATH = path;

async function main() {
  console.log('Living Memory server persistence tests');
  const db = await createDriver();
  await initSchema(db);
  const store = new DbStateStore(db, 'test');

  const state = emptyState();
  state.memories.push({
    id: 'm1',
    agentId: 'a1',
    type: 'semantic',
    network: 'world',
    content: 'SERVER-SECRET-MARKER the database is encrypted.',
    embedding: [],
    tags: [],
    importance: 0.5,
    confidence: 0.8,
    pinned: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    accessCount: 0,
    lastAccessedAt: 0,
    trashStatus: 'none',
    metadata: {},
  } as never);
  await store.save(state);

  const rows = await db.all<{ state: string }>('SELECT state FROM memory_state');
  assert.ok(rows[0].state.startsWith('lmenc:'), 'snapshot is sealed with a prefix');
  assert.ok(!rows[0].state.includes('SERVER-SECRET-MARKER'), 'plaintext must not be in the database');

  const loaded = await store.load();
  assert.equal(loaded?.memories[0]?.content.includes('SERVER-SECRET-MARKER'), true);

  await db.run('INSERT INTO memory_state (id, state, updated_at) VALUES (?, ?, ?)', ['legacy', JSON.stringify(state), Date.now()]);
  const legacy = await new DbStateStore(db, 'legacy').load();
  assert.equal(legacy?.memories.length, 1);
  const migrated = await db.all<{ state: string }>('SELECT state FROM memory_state WHERE id = ?', ['legacy']);
  assert.ok(migrated[0].state.startsWith('lmenc:'), 'legacy snapshot migrates on load');

  const patchMemory = {
    ...state.memories[0],
    id: 'm2',
    content: 'JOURNAL-SECRET-MARKER appended without a full snapshot.',
  };
  await store.appendPatch({ memories: [patchMemory] });
  const withPatch = await store.load();
  assert.equal(withPatch?.memories.length, 2);
  assert.equal(withPatch?.memories.some((m) => m.id === 'm2'), true);
  const journalAfter = await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM memory_journal');
  assert.equal(Number(journalAfter[0].n), 0, 'journal compacts after replay');

  await store.appendPatch({ memories: [{ ...state.memories[0], content: 'UPDATED-BY-PATCH' }] });
  const updated = await store.load();
  assert.equal(updated?.memories.find((m) => m.id === 'm1')?.content, 'UPDATED-BY-PATCH');
  assert.equal(updated?.memories.find((m) => m.id === 'm1')?.embedding.length, 0);

  process.env.MASTER_KEY = Buffer.alloc(32, 9).toString('base64');
  assert.equal(await store.load(), undefined, 'a different key cannot open the snapshot');

  await db.close();
  rmSync(path, { force: true });
  rmSync(path + '-wal', { force: true });
  rmSync(path + '-shm', { force: true });
  console.log('  ✓ encrypted server snapshot, journal replay, legacy migration and key mismatch');
  console.log('\n1 server persistence test passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

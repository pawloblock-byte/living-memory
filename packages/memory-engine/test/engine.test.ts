import assert from 'node:assert/strict';
import { MemoryPersistence, LivingMemoryEngine, type Persistence } from '../src/index.js';
import type { EngineState } from '@living-memory/shared-types';

let passed = 0;
function ok(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      passed++;
      console.log('  ✓ ' + name);
    } catch (err) {
      console.error('  ✗ ' + name);
      throw err;
    }
  })();
}

const AGENT = 'agent-1';
const OTHER = 'agent-2';

async function main() {
  console.log('Living Memory engine tests');

  await ok('retain + recall returns relevant memory', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'The database is PostgreSQL 16 with pgvector for embeddings.' });
    await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'The UI uses a dark futuristic theme with a pulsing entity.' });
    const hits = await engine.recall({ agentId: AGENT, query: 'which database do we use', limit: 3 });
    assert.ok(hits.length > 0);
    assert.match(hits[0].memory.content, /PostgreSQL/);
  });

  await ok('persistence across sessions (new engine, same store)', async () => {
    const store = new MemoryPersistence();
    const e1 = await new LivingMemoryEngine(store).init();
    await e1.retain({ agentId: AGENT, type: 'episodic', network: 'experience', content: 'User asked to continue the auth refactor.' });
    await e1.flush();
    const e2 = await new LivingMemoryEngine(store).init();
    const hits = await e2.recall({ agentId: AGENT, query: 'auth refactor', limit: 5 });
    assert.ok(hits.some((h) => h.memory.content.includes('auth refactor')));
  });

  await ok('retain uses append-only journal patches, flush compacts', async () => {
    let state: EngineState | undefined;
    let snapshots = 0;
    const patches: unknown[] = [];
    const store: Persistence = {
      async load() {
        return state;
      },
      async save(next) {
        state = next;
      },
      async saveSerialized(json) {
        snapshots++;
        state = JSON.parse(json) as EngineState;
      },
      async appendPatch(patch) {
        patches.push(patch);
      },
    };
    const engine = await new LivingMemoryEngine(store).init();
    await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'Journaled retain without a full snapshot.' });
    assert.equal(patches.length, 1);
    assert.equal(snapshots, 0);
    await engine.flush();
    assert.equal(snapshots, 1, 'flush compacts the journal');
  });

  await ok('supports all four memory types', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    for (const type of ['episodic', 'semantic', 'procedural', 'feedback'] as const) {
      await engine.retain({ agentId: AGENT, type, network: type === 'feedback' ? 'opinion' : 'world', content: `memory of type ${type} about deployment ${type}` });
    }
    const stats = engine.stats(AGENT);
    assert.equal(stats.byType.episodic, 1);
    assert.equal(stats.byType.semantic, 1);
    assert.equal(stats.byType.procedural, 1);
    assert.equal(stats.byType.feedback, 1);
  });

  await ok('semantic dedup merges near-identical memories', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    const a = await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'The production database is PostgreSQL 16.' });
    const b = await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'The production database is PostgreSQL 16.' });
    assert.equal(b.action, 'merged');
    assert.equal(a.memory.id, b.memory.id);
    assert.equal(engine.stats(AGENT).active, 1);
  });

  await ok('new belief supersedes old belief (same subject)', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    const first = await engine.retain({ agentId: AGENT, type: 'semantic', network: 'opinion', content: 'User prefers PostgreSQL for storage.', subject: 'database' });
    const second = await engine.retain({ agentId: AGENT, type: 'semantic', network: 'opinion', content: 'User moved to MongoDB for storage.', subject: 'database' });
    assert.equal(second.action, 'superseded');
    const old = engine.getMemory(AGENT, first.memory.id);
    assert.equal(old?.supersededBy, second.memory.id);
    assert.equal(engine.stats(AGENT).active, 1);
    assert.equal(engine.stats(AGENT).superseded, 1);
  });

  await ok('agent isolation: cannot read another agent memory', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'Secret roadmap for agent one.' });
    const leaked = await engine.recall({ agentId: OTHER, query: 'secret roadmap', limit: 10 });
    assert.equal(leaked.length, 0);
  });

  await ok('project state resumes for a new agent session', async () => {
    const store = new MemoryPersistence();
    const e1 = await new LivingMemoryEngine(store).init();
    await e1.upsertProject(AGENT, { name: 'Living Memory launch', currentState: { lastTask: 'built memory engine', nextStep: 'wire the dashboard', files: ['engine.ts'] } });
    const s = await e1.startSession(AGENT, 'openai');
    await e1.endSession(AGENT, s.id, 'Finished engine; next is the dashboard.');
    await e1.flush();
    const e2 = await new LivingMemoryEngine(store).init();
    const ctx = await e2.resume(AGENT);
    assert.equal(ctx.projects[0].currentState.nextStep, 'wire the dashboard');
    assert.equal(ctx.nextStep, 'wire the dashboard');
    assert.ok(ctx.lastSession?.summary?.includes('dashboard'));
  });

  await ok('context block separates world facts from opinions', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'Solana mainnet-beta is the deployment network.' });
    await engine.retain({ agentId: AGENT, type: 'semantic', network: 'opinion', content: 'The user probably wants a minimal interface.', confidence: 0.4 });
    const ctx = await engine.buildContext(AGENT, 'what network and interface');
    assert.match(ctx, /Durable knowledge/);
    assert.match(ctx, /Beliefs \/ preferences/);
  });

  await ok('reflection summarises episodes into semantic memory', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence(), { config: { reflectEveryN: 3 } }).init();
    await engine.retain({ agentId: AGENT, type: 'episodic', network: 'experience', content: 'We designed the retain pipeline. It stores embeddings.' });
    await engine.retain({ agentId: AGENT, type: 'episodic', network: 'experience', content: 'We added recall scoring with recency and importance.' });
    await engine.retain({ agentId: AGENT, type: 'episodic', network: 'experience', content: 'We tested the maintenance scheduler and trash recovery.' });
    const reflection = await engine.reflect(AGENT, { force: true });
    assert.ok(reflection);
    assert.equal(reflection?.type, 'semantic');
    assert.match(reflection!.content, /Reflection/);
  });

  await ok('decay trashes weak old memories but protects pinned ones', async () => {
    let clock = 1_700_000_000_000;
    const engine = await new LivingMemoryEngine(new MemoryPersistence(), {
      now: () => clock,
      config: { decayHalfLifeDays: 10, purgeThreshold: 0.08, minAgeDays: 5, trashRetentionDays: 30 },
    }).init();
    const weak = await engine.retain({ agentId: AGENT, type: 'episodic', network: 'experience', content: 'A trivial passing observation about nothing.', importance: 0.5 });
    const pinned = await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'Critical pinned fact that must never decay.', importance: 0.5, pinned: true });
    clock += 120 * 86_400_000;
    const logs = await engine.runMaintenance(AGENT);
    assert.ok(logs.some((l) => l.operation === 'decay'));
    assert.equal(engine.getMemory(AGENT, weak.memory.id)?.trashStatus, 'trashed');
    assert.equal(engine.getMemory(AGENT, pinned.memory.id)?.trashStatus, 'none');
    // trash is recoverable
    assert.equal(await engine.restoreMemory(AGENT, weak.memory.id), true);
    assert.equal(engine.getMemory(AGENT, weak.memory.id)?.trashStatus, 'none');
  });

  await ok('trash recovery works and permanent purge respects retention', async () => {
    let clock = 1_700_000_000_000;
    const engine = await new LivingMemoryEngine(new MemoryPersistence(), { now: () => clock, config: { trashRetentionDays: 10 } }).init();
    const m = await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'Temporary note.', importance: 0.3 });
    await engine.trashMemory(AGENT, m.memory.id);
    assert.equal(engine.stats(AGENT).trashed, 1);
    clock += 11 * 86_400_000;
    const purged = await engine.purgeTrash(AGENT);
    assert.equal(purged, 1);
    assert.equal(engine.getMemory(AGENT, m.memory.id), undefined);
  });

  await ok('export / import round-trip', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    await engine.retain({ agentId: AGENT, type: 'semantic', network: 'world', content: 'Portable memory fact.' });
    const json = engine.exportState();
    const engine2 = await new LivingMemoryEngine(new MemoryPersistence()).init();
    await engine2.importState(json);
    const hits = await engine2.recall({ agentId: AGENT, query: 'portable fact', limit: 3 });
    assert.ok(hits.some((h) => h.memory.content.includes('Portable memory fact')));
  });

  await ok('per-user export/import replaces only that user slice', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    await engine.ensureAgent({ id: 'user-a-agent', userId: 'user-a', name: 'A' });
    await engine.ensureAgent({ id: 'user-b-agent', userId: 'user-b', name: 'B' });
    await engine.retain({ agentId: 'user-a-agent', type: 'semantic', network: 'world', content: 'User A portable fact.' });
    await engine.retain({ agentId: 'user-b-agent', type: 'semantic', network: 'world', content: 'User B private fact.' });
    const json = engine.exportUser('user-a');
    assert.ok(!json.includes('User B private fact'));

    const engine2 = await new LivingMemoryEngine(new MemoryPersistence()).init();
    await engine2.ensureAgent({ id: 'user-b-agent', userId: 'user-b', name: 'B' });
    await engine2.retain({ agentId: 'user-b-agent', type: 'semantic', network: 'world', content: 'User B stays local.' });
    await engine2.importUserState(json, 'user-a');
    const a = await engine2.recall({ agentId: 'user-a-agent', query: 'portable fact', limit: 3 });
    assert.ok(a.some((h) => h.memory.content.includes('User A portable fact')));
    const b = await engine2.recall({ agentId: 'user-b-agent', query: 'stays local', limit: 3 });
    assert.ok(b.some((h) => h.memory.content.includes('User B stays local')));
    await assert.rejects(() => engine2.importUserState('{"memories":{}}', 'user-a'), /invalid memory export/);
  });

  await ok('import rejects malformed state and ignores prototype keys', async () => {
    const engine = await new LivingMemoryEngine(new MemoryPersistence()).init();
    await assert.rejects(() => engine.importState('{"memories":{}}'), /invalid memory export/);
    await engine.importState(
      '{"__proto__":{"polluted":true},"memories":[],"links":[],"projects":[],"sessions":[],"logs":[],"agents":[],"meta":{}}',
    );
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal(engine.listMemories({ agentId: AGENT }).total, 0);
  });

  assert.ok(passed >= 13, 'expected all tests to run');
  console.log(`\n${passed} tests passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

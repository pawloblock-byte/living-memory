import { LivingMemoryEngine, type Embedder } from '@living-memory/memory-engine';
import type { Agent, EngineState } from '@living-memory/shared-types';
import {
  DbStateStore,
  getAgentOwner,
  getSchemaMeta,
  setSchemaMeta,
  upsertAgentOwner,
  type Driver,
} from './db.js';

export type ConfiguredEmbedder = Embedder & { provider: string; model: string };

const SHARD_FLAG = 'engine_sharded';

/**
 * Holds one engine per user. The legacy build kept every tenant in a single
 * encrypted JSON snapshot, so every write cloned and rewrote the whole world.
 * Sharding bounds both memory and write cost to the size of one account.
 *
 * Multi-instance deployments must route a user to the same worker (see the
 * production Nginx config); the engine is a write-behind cache of one shard.
 */
export class EngineHub {
  private cache = new Map<string, LivingMemoryEngine>();
  private loading = new Map<string, Promise<LivingMemoryEngine>>();
  private owners = new Map<string, string>();
  private lastUsed = new Map<string, number>();
  private evicting = false;
  private readonly maxShards: number;
  private readonly idleEvictMs: number;

  constructor(
    private readonly driver: Driver,
    private readonly embedder: ConfiguredEmbedder | null,
    options: { maxShards?: number; idleEvictMs?: number } = {},
  ) {
    this.maxShards = Math.max(1, options.maxShards ?? 5000);
    this.idleEvictMs = Math.max(60_000, options.idleEvictMs ?? 10 * 60_000);
  }

  async init(): Promise<void> {
    await this.migrateLegacyState();
  }

  async forUser(userId: string): Promise<LivingMemoryEngine> {
    const hit = this.cache.get(userId);
    if (hit) {
      this.lastUsed.set(userId, Date.now());
      return hit;
    }
    let pending = this.loading.get(userId);
    if (!pending) {
      pending = this.load(userId);
      this.loading.set(userId, pending);
    }
    try {
      return await pending;
    } finally {
      this.loading.delete(userId);
    }
  }

  async forAgent(agentId: string): Promise<LivingMemoryEngine | null> {
    const cachedOwner = this.owners.get(agentId);
    if (cachedOwner) return this.forUser(cachedOwner);
    const owner = await getAgentOwner(this.driver, agentId);
    if (owner) {
      this.owners.set(agentId, owner);
      return this.forUser(owner);
    }
    // Fallback for a shard loaded before its owner row was written.
    for (const engine of this.cache.values()) {
      if (engine.getAgent(agentId)) return engine;
    }
    return null;
  }

  async registerAgents(userId: string, agents: Agent[]): Promise<void> {
    for (const agent of agents) {
      this.owners.set(agent.id, userId);
      await upsertAgentOwner(this.driver, agent.id, userId);
    }
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.cache.values()].map((engine) => engine.flush()));
  }

  size(): number {
    return this.cache.size;
  }

  private async load(userId: string): Promise<LivingMemoryEngine> {
    const engine = await new LivingMemoryEngine(new DbStateStore(this.driver, `user:${userId}`)).init();
    if (this.embedder) engine.setEmbedder(this.embedder);
    await this.registerAgents(userId, engine.listAgents(userId));
    this.cache.set(userId, engine);
    this.lastUsed.set(userId, Date.now());
    void this.evictIdle();
    return engine;
  }

  /** Bound RAM growth when many distinct accounts touch this worker. */
  private async evictIdle(): Promise<void> {
    if (this.evicting || this.cache.size <= this.maxShards) return;
    this.evicting = true;
    try {
      const now = Date.now();
      const candidates = [...this.lastUsed.entries()]
        .filter(([, used]) => now - used >= this.idleEvictMs)
        .sort((a, b) => a[1] - b[1]);
      for (const [userId, usedAt] of candidates) {
        if (this.cache.size <= this.maxShards) break;
        const engine = this.cache.get(userId);
        if (!engine) continue;
        try {
          await engine.flush();
          // A request arrived while flushing: keep the shard hot.
          if ((this.lastUsed.get(userId) ?? 0) > usedAt) continue;
          this.cache.delete(userId);
          this.lastUsed.delete(userId);
        } catch (err) {
          console.warn('[engines] flush during eviction failed', err);
        }
      }
    } finally {
      this.evicting = false;
    }
  }

  /** One-time split of the pre-sharding global snapshot into per-user shards. */
  private async migrateLegacyState(): Promise<void> {
    if ((await getSchemaMeta(this.driver, SHARD_FLAG)) === '1') return;
    const legacy = await new DbStateStore(this.driver, 'global').load();
    if (legacy) {
      const idsByUser = new Map<string, Set<string>>();
      for (const agent of legacy.agents) {
        const ids = idsByUser.get(agent.userId) ?? new Set<string>();
        ids.add(agent.id);
        idsByUser.set(agent.userId, ids);
      }
      const known = new Set(legacy.agents.map((agent) => agent.id));
      const orphans =
        legacy.memories.filter((m) => !known.has(m.agentId)).length +
        legacy.links.filter((l) => !known.has(l.agentId)).length +
        legacy.projects.filter((p) => !known.has(p.agentId)).length +
        legacy.sessions.filter((s) => !known.has(s.agentId)).length +
        legacy.logs.filter((l) => !known.has(l.agentId)).length;
      if (orphans > 0) {
        console.warn(`[engines] ${orphans} legacy records reference a missing agent; the global snapshot is kept as a backup`);
      }
      for (const [userId, ids] of idsByUser) {
        const state: EngineState = {
          memories: legacy.memories.filter((m) => ids.has(m.agentId)),
          links: legacy.links.filter((l) => ids.has(l.agentId)),
          projects: legacy.projects.filter((p) => ids.has(p.agentId)),
          sessions: legacy.sessions.filter((s) => ids.has(s.agentId)),
          logs: legacy.logs.filter((l) => ids.has(l.agentId)),
          agents: legacy.agents.filter((a) => a.userId === userId),
          meta: legacy.meta,
        };
        await new DbStateStore(this.driver, `user:${userId}`).save(state);
        for (const agent of state.agents) {
          this.owners.set(agent.id, userId);
          await upsertAgentOwner(this.driver, agent.id, userId);
        }
      }
      console.log(`[engines] migrated ${idsByUser.size} user shard(s) from the legacy snapshot`);
    }
    await setSchemaMeta(this.driver, SHARD_FLAG, '1');
  }
}

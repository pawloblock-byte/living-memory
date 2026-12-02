import {
  DEFAULT_MAINTENANCE_CONFIG,
  type Agent,
  type EngineState,
  type MaintenanceConfig,
  type MaintenanceLog,
  type MaintenanceOperation,
  type Memory,
  type MemoryLink,
  type MemoryNetwork,
  type MemoryStats,
  type MemoryType,
  type Project,
  type RecallHit,
  type RecallOptions,
  type ResumeContext,
  type RetainInput,
  type RetainResult,
  type Session,
} from '@living-memory/shared-types';
import { cosine, embed, jaccard, tokenSet, type Embedder } from './embedding.js';
import { emptyState, type Persistence } from './store.js';
import { decodeState, encodeState, type StatePatch } from './serialization.js';

const DAY = 86_400_000;

export interface SummarizerInput {
  episodes: Memory[];
  agentId: string;
}

type WriteEntry = { seq: number; patch?: StatePatch; resolve: () => void; reject: (err: unknown) => void };

export type Summarizer = (
  input: SummarizerInput,
) => Promise<{ content: string; importance?: number; confidence?: number }> | { content: string; importance?: number; confidence?: number };

export interface EngineOptions {
  config?: Partial<MaintenanceConfig>;
  embedder?: Embedder;
  summarizer?: Summarizer;
  now?: () => number;
}

function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function clamp(n: number, lo = 0, hi = 1): number {
  return Math.max(lo, Math.min(hi, n));
}

const CHANGE_CUES = /\b(instead|now|switched|switch(?:ed)? to|moved to|migrated to|changed to|no longer|replaced|انتقل|بدل|تغير|الآن|لم يعد|استبدل)\b/i;
const PREFERENCE_CUES = /\b(prefer|prefers|like|likes|use|uses|want|wants|يفضل|يحب|يستخدم|يريد)\b/i;

/** Try to infer the "subject" of a preference so contradictions can supersede cleanly. */
export function inferSubject(text: string): string | undefined {
  const m = text.match(
    /(?:prefers?|uses?|moved to|migrated to|switched to|likes?|wants?|انتقل إلى|يفضل|يستخدم|يحب|يريد)\s+([\p{L}\p{N}][\p{L}\p{N} .+_-]{0,40})/iu,
  );
  if (!m) return undefined;
  const words = m[1].trim().split(/\s+/).slice(0, 3).join(' ');
  return words ? words.toLowerCase() : undefined;
}

function extractSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?؟。])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export class LivingMemoryEngine {
  private state: EngineState;
  private persistence: Persistence;
  private config: MaintenanceConfig;
  private embedder?: Embedder;
  private summarizer?: Summarizer;
  private now: () => number;
  private writeSeq = 0;
  private savedSeq = 0;
  private saving = false;
  private softDirty = false;
  private touchTimer?: ReturnType<typeof setTimeout>;
  private softMemories: Memory[] = [];
  private tokenCache = new Map<string, Set<string>>();
  private normCache = new Map<string, number>();
  private vectorCache = new Map<string, Float32Array>();
  private tokenIndex = new Map<string, Set<Memory>>();
  private entries: WriteEntry[] = [];
  private patchCount = 0;
  private forceSnapshot = false;
  private loaded = false;

  constructor(persistence: Persistence, options: EngineOptions = {}) {
    this.persistence = persistence;
    this.config = { ...DEFAULT_MAINTENANCE_CONFIG, ...options.config };
    this.embedder = options.embedder;
    this.summarizer = options.summarizer;
    this.now = options.now ?? Date.now;
    this.state = emptyState();
  }

  async init(): Promise<this> {
    if (this.loaded) return this;
    const loaded = await this.persistence.load();
    if (loaded) {
      this.state = { ...emptyState(), ...loaded, meta: { ...emptyState().meta, ...loaded.meta } };
    }
    this.loaded = true;
    this.rebuildIndexes();
    return this;
  }

  private tokensFor(memory: Memory): Set<string> {
    let cached = this.tokenCache.get(memory.id);
    if (!cached) {
      cached = tokenSet(memory.content);
      this.tokenCache.set(memory.id, cached);
    }
    return cached;
  }

  private vectorFor(memory: Memory): Float32Array {
    let vector = this.vectorCache.get(memory.id);
    if (!vector) {
      vector = Float32Array.from(memory.embedding);
      this.vectorCache.set(memory.id, vector);
    }
    return vector;
  }

  private normFor(memory: Memory): number {
    let norm = this.normCache.get(memory.id);
    if (norm === undefined) {
      const vector = this.vectorFor(memory);
      let sum = 0;
      for (let i = 0; i < vector.length; i++) sum += vector[i] * vector[i];
      norm = Math.sqrt(sum) || 1;
      this.normCache.set(memory.id, norm);
    }
    return norm;
  }

  private similarity(query: Float32Array, queryNorm: number, memory: Memory): number {
    const vector = this.vectorFor(memory);
    if (!query.length || !vector.length) return 0;
    const n = Math.min(query.length, vector.length);
    let dot = 0;
    for (let i = 0; i < n; i++) dot += query[i] * vector[i];
    return (dot / (queryNorm * this.normFor(memory)) + 1) / 2;
  }

  private indexMemory(memory: Memory): void {
    for (const token of this.tokensFor(memory)) {
      let bucket = this.tokenIndex.get(token);
      if (!bucket) {
        bucket = new Set();
        this.tokenIndex.set(token, bucket);
      }
      bucket.add(memory);
    }
  }

  private unindexMemory(memory: Memory): void {
    for (const token of this.tokensFor(memory)) {
      const bucket = this.tokenIndex.get(token);
      if (!bucket) continue;
      bucket.delete(memory);
      if (!bucket.size) this.tokenIndex.delete(token);
    }
  }

  private rebuildIndexes(): void {
    this.tokenCache.clear();
    this.normCache.clear();
    this.vectorCache.clear();
    this.tokenIndex.clear();
    for (const memory of this.state.memories) this.indexMemory(memory);
  }

  /** Memories sharing at least one query token; exact Jaccard is required for dedup anyway. */
  private tokenCandidates(tokens: Set<string>): Set<Memory> {
    const found = new Set<Memory>();
    for (const token of tokens) {
      const bucket = this.tokenIndex.get(token);
      if (!bucket) continue;
      for (const memory of bucket) found.add(memory);
    }
    return found;
  }

  private commit(): Promise<void> {
    return this.enqueue(undefined);
  }

  private commitPatch(patch: StatePatch): Promise<void> {
    return this.enqueue(patch);
  }

  /**
   * Every mutation enters one ordered write queue. When the persistence layer
   * supports append-only patches (Postgres/SQLite server stores), the hot
   * retain path writes a few KB instead of a full shard snapshot. A full
   * snapshot is taken periodically to compact the journal, or whenever a
   * non-patchable mutation arrives.
   */
  private enqueue(patch: StatePatch | undefined): Promise<void> {
    this.writeSeq++;
    const seq = this.writeSeq;
    const promise = new Promise<void>((resolve, reject) => {
      this.entries.push({ seq, patch, resolve, reject });
    });
    if (!this.saving) void this.drain();
    return promise;
  }

  private async drain(): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    let batch: WriteEntry[] = [];
    try {
      while (this.entries.length) {
        batch = this.entries;
        this.entries = [];
        const last = batch[batch.length - 1].seq;
        const configuredCompact = Number(process.env.ENGINE_JOURNAL_COMPACT_EVERY ?? 500);
        const compactEvery = Number.isFinite(configuredCompact) && configuredCompact > 0 ? configuredCompact : 500;
        const canPatch =
          !!this.persistence.appendPatch &&
          !this.forceSnapshot &&
          batch.every((e) => e.patch !== undefined) &&
          this.patchCount + batch.length <= compactEvery;

        if (canPatch) {
          for (const entry of batch) await this.persistence.appendPatch!(entry.patch!);
          this.patchCount += batch.length;
          this.savedSeq = last;
        } else {
          const target = this.writeSeq;
          const encoded = JSON.stringify(encodeState(this.state));
          if (this.persistence.saveSerialized) await this.persistence.saveSerialized(encoded);
          else await this.persistence.save(decodeState(JSON.parse(encoded) as EngineState));
          this.savedSeq = target;
          this.patchCount = 0;
          this.forceSnapshot = false;
          this.softDirty = false;
          this.softMemories = [];
          if (this.touchTimer) {
            clearTimeout(this.touchTimer);
            this.touchTimer = undefined;
          }
        }
        for (const entry of batch) entry.resolve();
      }
    } catch (err) {
      // Keep the in-memory state; the next write takes a full snapshot.
      this.forceSnapshot = true;
      const pending = batch.concat(this.entries);
      batch = [];
      this.entries = [];
      for (const entry of pending) entry.reject(err);
    } finally {
      this.saving = false;
      if (this.entries.length && !this.saving) void this.drain();
    }
  }

  async flush(): Promise<void> {
    if (this.touchTimer) {
      clearTimeout(this.touchTimer);
      this.touchTimer = undefined;
    }
    this.softDirty = false;
    this.softMemories = [];
    if (this.savedSeq >= this.writeSeq && !this.saving && this.entries.length === 0 && this.patchCount === 0) return;
    await this.commit();
  }

  /** Access counters are soft state: coalesce them instead of writing on every read. */
  private scheduleTouchSave(memories: Memory[] = [], delayMs = 1500): void {
    for (const memory of memories) {
      if (!this.softMemories.includes(memory)) this.softMemories.push(memory);
    }
    this.softDirty = true;
    if (this.touchTimer) return;
    this.touchTimer = setTimeout(() => {
      this.touchTimer = undefined;
      if (!this.softDirty) return;
      this.softDirty = false;
      const patch = this.softMemories.filter((memory) => this.state.memories.includes(memory));
      this.softMemories = [];
      if (patch.length) void this.commitPatch({ memories: patch }).catch(() => undefined);
    }, delayMs);
    this.touchTimer.unref?.();
  }

  getConfig(): MaintenanceConfig {
    return { ...this.config };
  }

  setEmbedder(embedder?: Embedder): void {
    this.embedder = embedder;
  }

  setConfig(patch: Partial<MaintenanceConfig>): MaintenanceConfig {
    this.config = { ...this.config, ...patch };
    return this.getConfig();
  }

  getState(): EngineState {
    return structuredClone(this.state);
  }

  private async doEmbed(text: string): Promise<number[]> {
    if (this.embedder) return await this.embedder.embed(text);
    return embed(text);
  }

  private active(agentId: string): Memory[] {
    return this.state.memories.filter(
      (m) => m.agentId === agentId && m.trashStatus === 'none' && !m.supersededBy,
    );
  }

  async ensureAgent(input: { id?: string; userId: string; name?: string; modelProvider?: string }): Promise<Agent> {
    await this.init();
    let agent = this.state.agents.find((a) => a.id === input.id) ??
      this.state.agents.find((a) => a.userId === input.userId);
    if (agent) {
      if (input.name) agent.name = input.name;
      if (input.modelProvider) agent.modelProvider = input.modelProvider;
      agent.lastSeenAt = this.now();
    } else {
      agent = {
        id: input.id ?? uuid(),
        userId: input.userId,
        name: input.name ?? 'Living Agent',
        modelProvider: input.modelProvider ?? 'local',
        status: 'active',
        createdAt: this.now(),
        lastSeenAt: this.now(),
      };
      this.state.agents.push(agent);
    }
    await this.commit();
    return agent;
  }

  getAgent(agentId: string): Agent | undefined {
    return this.state.agents.find((a) => a.id === agentId);
  }

  listAgents(userId?: string): Agent[] {
    return this.state.agents.filter((a) => !userId || a.userId === userId);
  }

  /* ------------------------------------------------------------------ */
  /* Ingestion: retain                                                   */
  /* ------------------------------------------------------------------ */

  async retain(input: RetainInput): Promise<RetainResult> {
    await this.init();
    const now = this.now();
    const content = input.content.trim();
    if (!content) throw new Error('content is required');
    const embedding = await this.doEmbed(content);
    const tags = Array.from(new Set((input.tags ?? []).map((t) => t.toLowerCase().trim()).filter(Boolean)));
    const subject = (input.subject ?? (input.metadata?.subject as string) ?? inferSubject(content) ?? '').toLowerCase();
    const confidence = clamp(input.confidence ?? (input.type === 'semantic' ? 0.8 : 0.7));
    const importance = clamp(input.importance ?? 0.5);

    const tokens = tokenSet(content);
    const allowed = (m: Memory) =>
      ['semantic', 'opinion', 'feedback', 'world', 'observation'].includes(m.network) ||
      ['semantic', 'feedback'].includes(m.type);
    const candidates =
      this.config.dedupJaccard > 0 && tokens.size > 0
        ? [...this.tokenCandidates(tokens)].filter(
            (m) => m.agentId === input.agentId && m.trashStatus === 'none' && !m.supersededBy && allowed(m),
          )
        : this.active(input.agentId).filter(allowed);

    // 1) Semantic deduplication — merge near-identical memories instead of piling up.
    let bestDup: { memory: Memory; sim: number } | undefined;
    for (const m of candidates) {
      // Jaccard is an order of magnitude cheaper than a 384-dim cosine, and it
      // is a hard requirement for a duplicate. Check it first.
      if (jaccard(tokens, this.tokensFor(m)) < this.config.dedupJaccard) continue;
      const sim = cosine(embedding, m.embedding);
      if (sim >= this.config.dedupCosine && (!bestDup || sim > bestDup.sim)) {
        bestDup = { memory: m, sim };
      }
    }
    if (bestDup) {
      const target = bestDup.memory;
      if (content.length > target.content.length) {
        this.unindexMemory(target);
        target.content = content;
        this.tokenCache.delete(target.id);
        this.indexMemory(target);
      }
      target.importance = clamp(Math.max(target.importance, importance) + 0.05);
      target.confidence = clamp(Math.max(target.confidence, confidence));
      target.accessCount += 1;
      target.lastAccessed = now;
      target.tags = Array.from(new Set([...target.tags, ...tags]));
      target.metadata = { ...target.metadata, ...(input.metadata ?? {}), mergedAt: now };
      if (input.sessionId && !target.sessionId) target.sessionId = input.sessionId;
      const link = this.addLink(input.agentId, target.id, target.id, 'refines');
      await this.commitPatch({ memories: [target], links: link ? [link] : [] });
      return { memory: target, action: 'merged', related: [] };
    }

    // 2) Contradiction / supersession — a newer belief replaces an older one.
    const older = this.findSupersedeTarget(input.agentId, content, embedding, subject, tokens, tags, input.supersedes);
    if (older) {
      const memory = this.makeMemory({
        ...input,
        content,
        embedding,
        tags,
        subject,
        confidence,
        importance,
        now,
      });
      this.state.memories.push(memory);
      this.indexMemory(memory);
      older.supersededBy = memory.id;
      older.metadata = { ...older.metadata, supersededAt: now };
      const supersedes = this.addLink(input.agentId, memory.id, older.id, 'supersedes');
      const relation = this.addLink(
        input.agentId,
        memory.id,
        older.id,
        CHANGE_CUES.test(content) ? 'refines' : 'contradicts',
      );
      await this.commitPatch({
        memories: [memory, older],
        links: [supersedes, relation].filter((l): l is MemoryLink => !!l),
      });
      return { memory, action: 'superseded', related: [older] };
    }

    const memory = this.makeMemory({
      ...input,
      content,
      embedding,
      tags,
      subject,
      confidence,
      importance,
      now,
    });
    this.state.memories.push(memory);
    this.indexMemory(memory);
    await this.commitPatch({ memories: [memory] });
    return { memory, action: 'created', related: [] };
  }

  private findSupersedeTarget(
    agentId: string,
    content: string,
    embedding: number[],
    subject: string,
    tokens: Set<string>,
    tags: string[],
    explicit?: string,
  ): Memory | undefined {
    if (explicit) {
      const m = this.state.memories.find((x) => x.id === explicit && x.agentId === agentId && !x.supersededBy);
      if (m) return m;
    }
    if (!subject && !CHANGE_CUES.test(content)) return undefined;
    let best: { memory: Memory; score: number } | undefined;
    for (const m of this.active(agentId)) {
      if (m.type !== 'semantic' && m.type !== 'feedback' && m.network !== 'opinion' && m.network !== 'observation') continue;
      const mSubject = (m.metadata?.subject as string | undefined)?.toLowerCase() ?? '';
      const sim = cosine(embedding, m.embedding);
      const jac = jaccard(tokens, this.tokensFor(m));
      const sameSubject = subject && mSubject && subject === mSubject;
      const changeCue = CHANGE_CUES.test(content);
      const sharedTags = tags.filter((t) => m.tags.includes(t));
      const preferencePair =
        (PREFERENCE_CUES.test(content) || PREFERENCE_CUES.test(m.content)) &&
        sharedTags.length > 0 &&
        sim >= 0.5 &&
        jac >= 0.25;
      if (
        (sameSubject ||
          (changeCue && (sharedTags.length > 0 || sim >= 0.5 || jac >= 0.34)) ||
          preferencePair) &&
        sim < this.config.dedupCosine
      ) {
        const score = (sameSubject ? 2 : 0) + sim + jac;
        if (!best || score > best.score) best = { memory: m, score };
      }
    }
    return best?.memory;
  }

  private makeMemory(args: RetainInput & {
    content: string;
    embedding: number[];
    tags: string[];
    subject: string;
    confidence: number;
    importance: number;
    now: number;
  }): Memory {
    const metadata: Record<string, unknown> = { ...(args.metadata ?? {}) };
    if (args.subject ?? metadata.subject ?? inferSubject(args.content)) {
      metadata.subject = args.subject ?? metadata.subject ?? inferSubject(args.content);
    }
    return {
      id: uuid(),
      agentId: args.agentId,
      type: args.type,
      network: args.network,
      content: args.content,
      embedding: args.embedding,
      importance: args.importance,
      confidence: args.confidence,
      tags: args.tags,
      pinned: args.pinned ?? false,
      createdAt: args.now,
      lastAccessed: args.now,
      accessCount: 0,
      supersededBy: undefined,
      trashStatus: 'none',
      sessionId: args.sessionId,
      projectId: args.projectId,
      metadata,
    };
  }

  private addLink(
    agentId: string,
    sourceId: string,
    targetId: string,
    relation: MemoryLink['relation'],
  ): MemoryLink | undefined {
    if (sourceId === targetId) return undefined;
    if (this.state.links.some((l) => l.sourceId === sourceId && l.targetId === targetId && l.relation === relation)) {
      return undefined;
    }
    const link = { id: uuid(), agentId, sourceId, targetId, relation, createdAt: this.now() };
    this.state.links.push(link);
    return link;
  }

  /* ------------------------------------------------------------------ */
  /* Retrieval: recall                                                   */
  /* ------------------------------------------------------------------ */

  async recall(options: RecallOptions): Promise<RecallHit[]> {
    await this.init();
    const now = this.now();
    const q = (options.query ?? '').trim();
    const qVec = q ? new Float32Array(await this.doEmbed(q)) : undefined;
    let qNorm = 1;
    if (qVec) {
      let sum = 0;
      for (let i = 0; i < qVec.length; i++) sum += qVec[i] * qVec[i];
      qNorm = Math.sqrt(sum) || 1;
    }
    const qTokens = tokenSet(q);
    const limit = options.limit ?? 8;
    const minScore = options.minScore ?? 0.01;

    const pool = this.state.memories.filter((m) => {
      if (m.agentId !== options.agentId) return false;
      if (!options.includeTrashed && m.trashStatus !== 'none') return false;
      if (!options.includeSuperseded && m.supersededBy) return false;
      if (options.types && !options.types.includes(m.type)) return false;
      if (options.networks && !options.networks.includes(m.network)) return false;
      return true;
    });

    // Top-k selection without allocating/sorting an object per memory. At a
    // few thousand memories this is the difference between a GC-bound recall
    // and a predictable one.
    const ranked: RecallHit[] = [];
    for (const m of pool) {
      const similarity = qVec ? this.similarity(qVec, qNorm, m) : 0;
      const keyword = qTokens.size ? jaccard(qTokens, this.tokensFor(m)) : 0;
      const ageDays = Math.max(0, (now - m.createdAt) / DAY);
      const recency = Math.exp((-Math.LN2 * ageDays) / 60);
      const reinforcement = clamp(Math.log2(1 + m.accessCount) / 6);
      const importance = clamp(m.importance);
      const score = q
        ? 0.5 * similarity + 0.22 * keyword + 0.12 * importance + 0.08 * recency + 0.08 * reinforcement
        : 0.45 * importance + 0.3 * recency + 0.25 * reinforcement;
      if (score < minScore) continue;
      if (ranked.length >= limit && score <= ranked[ranked.length - 1].score) continue;
      const hit: RecallHit = { memory: m, score, parts: { similarity, keyword, importance, recency, reinforcement } };
      let at = ranked.length;
      while (at > 0 && ranked[at - 1].score < score) at--;
      ranked.splice(at, 0, hit);
      if (ranked.length > limit) ranked.pop();
    }
    if (options.touch !== false) {
      for (const h of ranked) {
        h.memory.accessCount += 1;
        h.memory.lastAccessed = now;
      }
      if (ranked.length) this.scheduleTouchSave(ranked.map((h) => h.memory));
    }
    return ranked;
  }

  /** Full-text-ish listing for the UI (no ranking, newest first). */
  listMemories(opts: {
    agentId: string;
    type?: MemoryType | 'all';
    network?: MemoryNetwork | 'all';
    status?: 'active' | 'trash' | 'superseded' | 'all';
    q?: string;
    limit?: number;
    offset?: number;
  }): { items: Memory[]; total: number } {
    const q = (opts.q ?? '').trim().toLowerCase();
    const status = opts.status ?? 'active';
    let items = this.state.memories.filter((m) => {
      if (m.agentId !== opts.agentId) return false;
      if (opts.type && opts.type !== 'all' && m.type !== opts.type) return false;
      if (opts.network && opts.network !== 'all' && m.network !== opts.network) return false;
      if (status === 'active' && (m.trashStatus !== 'none' || m.supersededBy)) return false;
      if (status === 'trash' && m.trashStatus !== 'trashed') return false;
      if (status === 'superseded' && !m.supersededBy) return false;
      if (q && !m.content.toLowerCase().includes(q) && !m.tags.some((t) => t.includes(q))) return false;
      return true;
    });
    items = items.sort((a, b) => b.createdAt - a.createdAt);
    const total = items.length;
    const offset = opts.offset ?? 0;
    const limit = opts.limit ?? 100;
    return { items: items.slice(offset, offset + limit), total };
  }

  getMemory(agentId: string, id: string): Memory | undefined {
    return this.state.memories.find((m) => m.id === id && m.agentId === agentId);
  }

  getLinks(agentId: string, memoryId: string): MemoryLink[] {
    return this.state.links.filter(
      (l) => l.agentId === agentId && (l.sourceId === memoryId || l.targetId === memoryId),
    );
  }

  async pin(agentId: string, id: string, pinned: boolean): Promise<Memory | undefined> {
    const m = this.getMemory(agentId, id);
    if (m) {
      m.pinned = pinned;
      if (pinned) m.expiresAt = undefined;
      await this.commit();
    }
    return m;
  }

  async updateMemory(agentId: string, id: string, patch: { content?: string; importance?: number; confidence?: number; tags?: string[] }): Promise<Memory | undefined> {
    const m = this.getMemory(agentId, id);
    if (!m) return undefined;
    if (patch.content !== undefined) { m.content = patch.content.trim(); m.embedding = await this.doEmbed(m.content); }
    if (patch.importance !== undefined) m.importance = clamp(patch.importance);
    if (patch.confidence !== undefined) m.confidence = clamp(patch.confidence);
    if (patch.tags) m.tags = Array.from(new Set(patch.tags));
    await this.commit();
    return m;
  }

  /* ------------------------------------------------------------------ */
  /* Trash / recovery                                                    */
  /* ------------------------------------------------------------------ */

  async trashMemory(agentId: string, id: string, reason: Memory['trashReason'] = 'manual'): Promise<boolean> {
    const m = this.getMemory(agentId, id);
    if (!m) return false;
    m.trashStatus = 'trashed';
    m.trashedAt = this.now();
    m.trashReason = reason;
    await this.commit();
    return true;
  }

  async restoreMemory(agentId: string, id: string): Promise<boolean> {
    const m = this.state.memories.find((x) => x.id === id && x.agentId === agentId);
    if (!m || m.trashStatus !== 'trashed') return false;
    m.trashStatus = 'none';
    m.trashedAt = undefined;
    m.trashReason = undefined;
    m.lastAccessed = this.now();
    this.log(agentId, 'restore', 1, `restored ${id}`);
    await this.commit();
    return true;
  }

  async purgeMemory(agentId: string, id: string): Promise<boolean> {
    const m = this.state.memories.find((x) => x.id === id && x.agentId === agentId);
    if (!m) return false;
    this.unindexMemory(m);
    this.state.memories = this.state.memories.filter((x) => x.id !== id);
    this.tokenCache.delete(id);
    this.state.links = this.state.links.filter((l) => l.sourceId !== id && l.targetId !== id);
    this.log(agentId, 'purge', 1, `permanent delete ${id}`);
    await this.commit();
    return true;
  }

  async purgeTrash(agentId: string, olderThanDays = this.config.trashRetentionDays): Promise<number> {
    const cutoff = this.now() - olderThanDays * DAY;
    const doomed = new Set(
      this.state.memories
        .filter((m) => m.agentId === agentId && m.trashStatus === 'trashed' && (m.trashedAt ?? 0) <= cutoff)
        .map((m) => m.id),
    );
    if (!doomed.size) return 0;
    for (const memory of this.state.memories) {
      if (doomed.has(memory.id)) this.unindexMemory(memory);
    }
    this.state.memories = this.state.memories.filter((m) => !doomed.has(m.id));
    for (const id of doomed) this.tokenCache.delete(id);
    this.state.links = this.state.links.filter((l) => !doomed.has(l.sourceId) && !doomed.has(l.targetId));
    this.log(agentId, 'purge', doomed.size, 'permanent delete');
    await this.commit();
    return doomed.size;
  }

  /* ------------------------------------------------------------------ */
  /* Reflection                                                          */
  /* ------------------------------------------------------------------ */

  async reflect(agentId: string, opts: { force?: boolean; summarizer?: Summarizer } = {}): Promise<Memory | null> {
    await this.init();
    const now = this.now();
    const pending = this.state.memories
      .filter(
        (m) =>
          m.agentId === agentId &&
          m.type === 'episodic' &&
          m.trashStatus === 'none' &&
          !m.supersededBy &&
          !m.metadata?.reflectedAt,
      )
      .sort((a, b) => a.createdAt - b.createdAt);

    if (!pending.length) return null;
    if (!opts.force && pending.length < this.config.reflectEveryN) return null;

    const summarizer = opts.summarizer ?? this.summarizer;
    let content: string;
    let importance = 0.62;
    let confidence = 0.72;
    if (summarizer) {
      const out = await summarizer({ episodes: pending, agentId });
      content = out.content;
      if (out.importance !== undefined) importance = out.importance;
      if (out.confidence !== undefined) confidence = out.confidence;
    } else {
      content = this.extractiveSummary(pending);
    }

    const memory = await this.retain({
      agentId,
      type: 'semantic',
      network: 'observation',
      content,
      importance,
      confidence,
      tags: ['reflection'],
      metadata: {
        reflection: true,
        sourceIds: pending.map((p) => p.id),
        reflectedCount: pending.length,
      },
    });

    // If reflection merged into an existing memory, still mark episodes as reflected.
    for (const p of pending) {
      p.metadata = { ...p.metadata, reflectedAt: now, reflectionId: memory.memory.id };
    }
    this.state.meta.lastReflectionAt = now;
    this.log(agentId, 'reflect', pending.length, `summarized ${pending.length} episodes`);
    await this.commit();
    return memory.memory;
  }

  private extractiveSummary(episodes: Memory[]): string {
    const sentences: { text: string; score: number }[] = [];
    const freq = new Map<string, number>();
    for (const e of episodes) {
      for (const t of tokenSet(e.content)) freq.set(t, (freq.get(t) ?? 0) + 1);
    }
    for (const e of episodes) {
      for (const s of extractSentences(e.content)) {
        let score = 0;
        for (const t of tokenSet(s)) score += freq.get(t) ?? 0;
        sentences.push({ text: s, score: score / Math.sqrt(tokenSet(s).size || 1) });
      }
    }
    const top = sentences
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.min(3, Math.max(1, Math.ceil(episodes.length / 2))))
      .map((s) => s.text.replace(/\s+/g, ' ').slice(0, 240));
    const span = episodes.length;
    return `Reflection over ${span} recent episode${span === 1 ? '' : 's'}: ${top.join(' • ')}`;
  }

  /* ------------------------------------------------------------------ */
  /* Self-maintenance                                                    */
  /* ------------------------------------------------------------------ */

  async runMaintenance(agentId: string): Promise<MaintenanceLog[]> {
    await this.init();
    const now = this.now();
    const logs: MaintenanceLog[] = [];
    const touched = new Set<string>();

    // a) Exponential decay of un-pinned memories.
    for (const m of this.state.memories) {
      if (m.agentId !== agentId || m.trashStatus !== 'none' || m.pinned) continue;
      const last = (m.metadata?.lastDecayAt as number | undefined) ?? m.createdAt;
      const elapsedDays = Math.max(0, (now - last) / DAY);
      if (elapsedDays <= 0) continue;
      const factor = Math.pow(0.5, elapsedDays / this.config.decayHalfLifeDays);
      m.importance = clamp(m.importance * factor, 0.01, 1);
      m.metadata = { ...m.metadata, lastDecayAt: now };
      touched.add(m.id);
    }
    logs.push(this.log(agentId, 'decay', touched.size, `half-life ${this.config.decayHalfLifeDays}d`));

    // b) Move low-importance old memories to trash.
    let trashed = 0;
    for (const m of this.state.memories) {
      if (m.agentId !== agentId || m.trashStatus !== 'none' || m.pinned || m.supersededBy) continue;
      const ageDays = (now - m.createdAt) / DAY;
      if (m.importance < this.config.purgeThreshold && ageDays >= this.config.minAgeDays) {
        m.trashStatus = 'trashed';
        m.trashedAt = now;
        m.trashReason = 'decay';
        trashed++;
      }
    }
    logs.push(this.log(agentId, 'trash', trashed, 'decayed below threshold'));

    // c) Deduplicate near-identical active memories.
    const deduped = this.dedupPass(agentId, now);
    logs.push(this.log(agentId, 'dedup', deduped, 'merged semantic duplicates'));

    // d) Permanent purge of expired trash.
    const purged = await this.purgeTrash(agentId);
    if (purged) logs.push(this.log(agentId, 'purge', purged, 'retention elapsed'));

    this.state.meta.lastMaintenanceAt = now;
    await this.commit();
    return logs;
  }

  private dedupPass(agentId: string, now: number): number {
    const active = this.active(agentId).filter((m) => ['semantic', 'opinion', 'feedback'].includes(m.type));
    const removed = new Set<string>();
    let count = 0;
    for (let i = 0; i < active.length; i++) {
      const a = active[i];
      if (removed.has(a.id) || a.pinned) continue;
      for (let j = i + 1; j < active.length; j++) {
        const b = active[j];
        if (removed.has(b.id) || b.pinned) continue;
        const sim = cosine(a.embedding, b.embedding);
        if (sim >= this.config.dedupCosine && jaccard(tokenSet(a.content), tokenSet(b.content)) >= this.config.dedupJaccard) {
          const keeper = a.importance >= b.importance ? a : b;
          const dup = keeper === a ? b : a;
          keeper.importance = clamp(Math.max(a.importance, b.importance) + 0.02);
          keeper.confidence = clamp(Math.max(a.confidence, b.confidence));
          keeper.tags = Array.from(new Set([...a.tags, ...b.tags]));
          keeper.accessCount += dup.accessCount;
          if (dup.content.length > keeper.content.length) keeper.content = dup.content;
          dup.trashStatus = 'trashed';
          dup.trashedAt = now;
          dup.trashReason = 'dedup';
          dup.supersededBy = keeper.id;
          this.addLink(agentId, keeper.id, dup.id, 'derived_from');
          removed.add(dup.id);
          count++;
        }
      }
    }
    return count;
  }

  private log(agentId: string, operation: MaintenanceOperation, affectedCount: number, detail?: string): MaintenanceLog {
    const entry: MaintenanceLog = {
      id: uuid(),
      agentId,
      operation,
      affectedCount,
      detail,
      runAt: this.now(),
    };
    this.state.logs.push(entry);
    if (this.state.logs.length > 2000) this.state.logs = this.state.logs.slice(-2000);
    return entry;
  }

  /* ------------------------------------------------------------------ */
  /* Projects / sessions / continuity                                    */
  /* ------------------------------------------------------------------ */

  async upsertProject(agentId: string, input: { id?: string; name: string; status?: Project['status']; currentState?: Project['currentState'] }): Promise<Project> {
    await this.init();
    const now = this.now();
    let project = input.id
      ? this.state.projects.find((p) => p.id === input.id && p.agentId === agentId)
      : this.state.projects.find((p) => p.agentId === agentId && p.name.toLowerCase() === input.name.toLowerCase());
    if (project) {
      project.name = input.name;
      if (input.status) project.status = input.status;
      project.currentState = { ...project.currentState, ...(input.currentState ?? {}) };
      project.lastUpdated = now;
    } else {
      project = {
        id: input.id ?? uuid(),
        agentId,
        name: input.name,
        status: input.status ?? 'active',
        currentState: input.currentState ?? {},
        createdAt: now,
        lastUpdated: now,
      };
      this.state.projects.push(project);
    }
    await this.commit();
    return project;
  }

  listProjects(agentId: string): Project[] {
    return this.state.projects
      .filter((p) => p.agentId === agentId)
      .sort((a, b) => b.lastUpdated - a.lastUpdated);
  }

  getProject(agentId: string, id: string): Project | undefined {
    return this.state.projects.find((p) => p.id === id && p.agentId === agentId);
  }

  async startSession(agentId: string, modelProvider?: string): Promise<Session> {
    await this.init();
    const session: Session = {
      id: uuid(),
      agentId,
      startedAt: this.now(),
      messageCount: 0,
      modelProvider,
    };
    this.state.sessions.push(session);
    await this.commit();
    return session;
  }

  async endSession(agentId: string, sessionId: string, summary?: string): Promise<Session | undefined> {
    const s = this.state.sessions.find((x) => x.id === sessionId && x.agentId === agentId);
    if (!s) return undefined;
    s.endedAt = this.now();
    if (summary) s.summary = summary;
    if (summary) {
      await this.retain({
        agentId,
        type: 'episodic',
        network: 'experience',
        content: summary,
        importance: 0.55,
        sessionId,
        tags: ['session-summary'],
        metadata: { sessionSummary: true },
      });
    }
    await this.commit();
    return s;
  }

  async bumpSession(agentId: string, sessionId: string): Promise<void> {
    const s = this.state.sessions.find((x) => x.id === sessionId && x.agentId === agentId);
    if (s) {
      s.messageCount += 1;
      await this.commit();
    }
  }

  listSessions(agentId: string): Session[] {
    return this.state.sessions.filter((s) => s.agentId === agentId).sort((a, b) => b.startedAt - a.startedAt);
  }

  async resume(agentId: string): Promise<ResumeContext> {
    await this.init();
    const projects = this.listProjects(agentId).filter((p) => p.status === 'active');
    const lastSession = this.listSessions(agentId)[0];
    const recentEpisodes = this.state.memories
      .filter((m) => m.agentId === agentId && m.type === 'episodic' && m.trashStatus === 'none' && !m.supersededBy)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 6);
    const importantKnowledge = this.active(agentId)
      .filter((m) => m.type === 'semantic' || m.network === 'opinion' || m.network === 'world')
      .sort((a, b) => b.importance - a.importance)
      .slice(0, 8);
    const nextStep = projects.find((p) => p.currentState?.nextStep)?.currentState.nextStep;
    return { agentId, projects, lastSession, recentEpisodes, importantKnowledge, nextStep };
  }

  /** A compact, model-agnostic context block an agent can paste into any LLM. */
  async buildContext(agentId: string, query: string, limit = 8): Promise<string> {
    const r = await this.resume(agentId);
    const hits = await this.recall({ agentId, query, limit, touch: false });
    const lines: string[] = [];
    lines.push(`# Living Memory context for agent ${agentId}`);
    if (r.projects.length) {
      lines.push('## Active projects (continue from here, never restart)');
      for (const p of r.projects.slice(0, 5)) {
        lines.push(`- ${p.name} [${p.status}] last updated ${new Date(p.lastUpdated).toISOString()}`);
        if (p.currentState?.lastTask) lines.push(`  last task: ${p.currentState.lastTask}`);
        if (p.currentState?.nextStep) lines.push(`  next step: ${p.currentState.nextStep}`);
        if (p.currentState?.files?.length) lines.push(`  files: ${p.currentState.files.join(', ')}`);
      }
    }
    if (r.lastSession?.summary) lines.push(`## Last session summary\n${r.lastSession.summary}`);
    if (r.importantKnowledge.length) {
      lines.push('## Durable knowledge (world facts)');
      for (const m of r.importantKnowledge) lines.push(`- (${m.network}, imp ${m.importance.toFixed(2)}, conf ${m.confidence.toFixed(2)}) ${m.content}`);
    }
    const opinions = hits.filter((h) => h.memory.network === 'opinion' || h.memory.type === 'feedback');
    if (opinions.length) {
      lines.push('## Beliefs / preferences (not facts)');
      for (const h of opinions) lines.push(`- (conf ${h.memory.confidence.toFixed(2)}) ${h.memory.content}`);
    }
    if (hits.length) {
      lines.push('## Retrieved memories relevant to this request');
      for (const h of hits) lines.push(`- [${h.memory.type}/${h.memory.network} ${h.score.toFixed(2)}] ${h.memory.content}`);
    }
    return lines.join('\n');
  }

  /* ------------------------------------------------------------------ */
  /* Stats / portability                                                 */
  /* ------------------------------------------------------------------ */

  stats(agentId: string): MemoryStats {
    const all = this.state.memories.filter((m) => m.agentId === agentId);
    const byType: Record<MemoryType, number> = { episodic: 0, semantic: 0, procedural: 0, feedback: 0 };
    const byNetwork: Record<MemoryNetwork, number> = { world: 0, experience: 0, observation: 0, opinion: 0 };
    let trashed = 0;
    let pinned = 0;
    let superseded = 0;
    let oldest: number | null = null;
    for (const m of all) {
      byType[m.type]++;
      byNetwork[m.network]++;
      if (m.trashStatus === 'trashed') trashed++;
      if (m.pinned) pinned++;
      if (m.supersededBy) superseded++;
      if (oldest === null || m.createdAt < oldest) oldest = m.createdAt;
    }
    const active = all.filter((m) => m.trashStatus === 'none' && !m.supersededBy).length;
    return {
      total: all.length,
      active,
      trashed,
      pinned,
      superseded,
      byType,
      byNetwork,
      lastMaintenanceAt: this.state.meta.lastMaintenanceAt,
      lastReflectionAt: this.state.meta.lastReflectionAt,
      daysAlive: oldest ? Math.max(1, Math.round((this.now() - oldest) / DAY)) : 0,
      oldestCreatedAt: oldest,
    };
  }

  maintenanceLogs(agentId: string, limit = 20): MaintenanceLog[] {
    return this.state.logs.filter((l) => l.agentId === agentId).sort((a, b) => b.runAt - a.runAt).slice(0, limit);
  }

  exportState(): string {
    return JSON.stringify({ exportedAt: this.now(), state: this.state }, null, 2);
  }

  /** Export all agents and records owned by one user (safe for cloud sync). */
  exportUser(userId: string): string {
    const agentIds = new Set(this.state.agents.filter((a) => a.userId === userId).map((a) => a.id));
    const state: EngineState = {
      memories: this.state.memories.filter((m) => agentIds.has(m.agentId)),
      links: this.state.links.filter((l) => agentIds.has(l.agentId)),
      projects: this.state.projects.filter((p) => agentIds.has(p.agentId)),
      sessions: this.state.sessions.filter((s) => agentIds.has(s.agentId)),
      logs: this.state.logs.filter((l) => agentIds.has(l.agentId)),
      agents: this.state.agents.filter((a) => agentIds.has(a.id)),
      meta: this.state.meta,
    };
    return JSON.stringify({ exportedAt: this.now(), userId, state }, null, 2);
  }

  /** Replace one user's slice without touching other local profiles. */
  async importUserState(json: string, userId: string): Promise<void> {
    const parsed = JSON.parse(json) as unknown;
    const candidate =
      parsed && typeof parsed === 'object' && 'state' in parsed
        ? (parsed as { state?: unknown }).state
        : parsed;
    const incoming = sanitizeEngineState(candidate);
    const incomingAgents = incoming.agents.filter((a) => a.userId === userId);
    const incomingIds = new Set(incomingAgents.map((a) => a.id));
    const existingIds = new Set(this.state.agents.filter((a) => a.userId === userId).map((a) => a.id));

    this.state.agents = [
      ...this.state.agents.filter((a) => a.userId !== userId),
      ...incomingAgents,
    ];
    this.state.memories = [
      ...this.state.memories.filter((m) => !existingIds.has(m.agentId)),
      ...incoming.memories.filter((m) => incomingIds.has(m.agentId)),
    ];
    this.state.links = [
      ...this.state.links.filter((l) => !existingIds.has(l.agentId)),
      ...incoming.links.filter((l) => incomingIds.has(l.agentId)),
    ];
    this.state.projects = [
      ...this.state.projects.filter((p) => !existingIds.has(p.agentId)),
      ...incoming.projects.filter((p) => incomingIds.has(p.agentId)),
    ];
    this.state.sessions = [
      ...this.state.sessions.filter((s) => !existingIds.has(s.agentId)),
      ...incoming.sessions.filter((s) => incomingIds.has(s.agentId)),
    ];
    this.state.logs = [
      ...this.state.logs.filter((l) => !existingIds.has(l.agentId)),
      ...incoming.logs.filter((l) => incomingIds.has(l.agentId)),
    ];
    this.rebuildIndexes();
    await this.commit();
  }

  /** Recompute embeddings for one user's memories after changing providers. */
  async reembedUser(userId: string): Promise<number> {
    const agentIds = new Set(this.state.agents.filter((a) => a.userId === userId).map((a) => a.id));
    let changed = 0;
    for (const memory of this.state.memories) {
      if (!agentIds.has(memory.agentId)) continue;
      memory.embedding = await this.doEmbed(memory.content);
      this.vectorCache.delete(memory.id);
      this.normCache.delete(memory.id);
      changed++;
    }
    if (changed) await this.commit();
    return changed;
  }

  /** Export only one agent's memory (safe for API clients). */
  exportAgent(agentId: string): string {
    const state: EngineState = {
      memories: this.state.memories.filter((m) => m.agentId === agentId),
      links: this.state.links.filter((l) => l.agentId === agentId),
      projects: this.state.projects.filter((p) => p.agentId === agentId),
      sessions: this.state.sessions.filter((s) => s.agentId === agentId),
      logs: this.state.logs.filter((l) => l.agentId === agentId),
      agents: this.state.agents.filter((a) => a.id === agentId),
      meta: this.state.meta,
    };
    return JSON.stringify({ exportedAt: this.now(), state }, null, 2);
  }

  async importState(json: string): Promise<void> {
    const parsed = JSON.parse(json) as unknown;
    const candidate =
      parsed && typeof parsed === 'object' && 'state' in parsed
        ? (parsed as { state?: unknown }).state
        : parsed;
    this.state = sanitizeEngineState(candidate);
    this.tokenCache.clear();
    await this.commit();
  }

  async clearAgent(agentId: string): Promise<void> {
    this.state.memories = this.state.memories.filter((m) => m.agentId !== agentId);
    this.state.links = this.state.links.filter((l) => l.agentId !== agentId);
    this.state.projects = this.state.projects.filter((p) => p.agentId !== agentId);
    this.state.sessions = this.state.sessions.filter((s) => s.agentId !== agentId);
    this.state.logs = this.state.logs.filter((l) => l.agentId !== agentId);
    this.state.agents = this.state.agents.filter((a) => a.id !== agentId);
    this.rebuildIndexes();
    await this.commit();
  }
}



/**
 * Strictly rebuild an imported state from known keys. This prevents prototype
 * pollution and malformed files from installing invalid shapes, and drops
 * entries that are missing the fields the engine relies on.
 */
function sanitizeEngineState(input: unknown): EngineState {
  if (!input || typeof input !== 'object') throw new Error('invalid memory export');
  const raw = input as Record<string, unknown>;
  const arrays = ['memories', 'links', 'projects', 'sessions', 'logs', 'agents'];
  for (const key of arrays) {
    if (!Array.isArray(raw[key])) throw new Error(`invalid memory export: ${key} must be an array`);
  }
  const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
  const memories = (raw.memories as unknown[]).filter(
    (m): m is Memory => !!m && typeof m === 'object' && str((m as Memory).id) && str((m as Memory).agentId) && typeof (m as Memory).content === 'string',
  );
  const links = (raw.links as unknown[]).filter(
    (l): l is MemoryLink => !!l && typeof l === 'object' && str((l as MemoryLink).id) && str((l as MemoryLink).sourceId) && str((l as MemoryLink).targetId),
  );
  const projects = (raw.projects as unknown[]).filter(
    (p): p is Project => !!p && typeof p === 'object' && str((p as Project).id) && str((p as Project).agentId) && str((p as Project).name),
  );
  const sessions = (raw.sessions as unknown[]).filter(
    (x): x is Session => !!x && typeof x === 'object' && str((x as Session).id) && str((x as Session).agentId),
  );
  const logs = (raw.logs as unknown[]).filter(
    (l): l is MaintenanceLog => !!l && typeof l === 'object' && str((l as MaintenanceLog).id) && str((l as MaintenanceLog).agentId),
  );
  const agents = (raw.agents as unknown[]).filter(
    (a): a is Agent => !!a && typeof a === 'object' && str((a as Agent).id) && str((a as Agent).userId),
  );
  const meta = raw.meta && typeof raw.meta === 'object' ? (raw.meta as Partial<EngineState['meta']>) : {};
  return {
    memories,
    links,
    projects,
    sessions,
    logs,
    agents,
    meta: {
      version: 1,
      lastMaintenanceAt: typeof meta.lastMaintenanceAt === 'number' ? meta.lastMaintenanceAt : 0,
      lastReflectionAt: typeof meta.lastReflectionAt === 'number' ? meta.lastReflectionAt : 0,
    },
  };
}

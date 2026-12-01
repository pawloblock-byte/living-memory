export const MEMORY_VERSION = 1 as const;

/** The four required memory types. */
export type MemoryType = 'episodic' | 'semantic' | 'procedural' | 'feedback';

/**
 * A Hindsight-style memory graph network.
 * world        - objective facts about the world / project (what the agent knows)
 * experience   - things that happened to the agent (episodic traces)
 * observation  - patterns the agent noticed / inferred
 * opinion      - beliefs, preferences, assumptions with confidence (what the agent thinks)
 */
export type MemoryNetwork = 'world' | 'experience' | 'observation' | 'opinion';

export type TrashStatus = 'none' | 'trashed';

export type LinkRelation =
  | 'refines'
  | 'supersedes'
  | 'derived_from'
  | 'contradicts'
  | 'related';

export interface Memory {
  id: string;
  agentId: string;
  type: MemoryType;
  network: MemoryNetwork;
  content: string;
  /** 1536-dim, L2-normalized. Stored as JSON text in portable SQL, native vector in Postgres. */
  embedding: number[];
  importance: number;
  confidence: number;
  tags: string[];
  pinned: boolean;
  createdAt: number;
  lastAccessed: number;
  accessCount: number;
  /** epoch ms after which the memory is eligible for decay removal. */
  expiresAt?: number;
  supersededBy?: string;
  trashStatus: TrashStatus;
  trashedAt?: number;
  trashReason?: 'decay' | 'dedup' | 'manual' | 'supersede';
  sessionId?: string;
  projectId?: string;
  metadata: Record<string, unknown>;
}

export interface MemoryLink {
  id: string;
  agentId: string;
  sourceId: string;
  targetId: string;
  relation: LinkRelation;
  createdAt: number;
}

export interface Project {
  id: string;
  agentId: string;
  name: string;
  status: 'active' | 'paused' | 'done';
  currentState: {
    lastTask?: string;
    nextStep?: string;
    files?: string[];
    notes?: string;
    [key: string]: unknown;
  };
  createdAt: number;
  lastUpdated: number;
}

export interface Session {
  id: string;
  agentId: string;
  startedAt: number;
  endedAt?: number;
  summary?: string;
  messageCount: number;
  modelProvider?: string;
}

export type MaintenanceOperation =
  | 'decay'
  | 'dedup'
  | 'reflect'
  | 'trash'
  | 'purge'
  | 'restore';

export interface MaintenanceLog {
  id: string;
  agentId: string;
  operation: MaintenanceOperation;
  affectedCount: number;
  detail?: string;
  runAt: number;
}

export interface Agent {
  id: string;
  userId: string;
  name: string;
  modelProvider: string;
  status: 'active' | 'paused' | 'disconnected';
  createdAt: number;
  lastSeenAt?: number;
}

export interface EngineMeta {
  version: number;
  lastMaintenanceAt: number;
  lastReflectionAt: number;
  codec?: string;
}

export interface EngineState {
  memories: Memory[];
  links: MemoryLink[];
  projects: Project[];
  sessions: Session[];
  logs: MaintenanceLog[];
  agents: Agent[];
  meta: EngineMeta;
}

export interface RetainInput {
  agentId: string;
  type: MemoryType;
  network: MemoryNetwork;
  content: string;
  importance?: number;
  confidence?: number;
  tags?: string[];
  pinned?: boolean;
  sessionId?: string;
  projectId?: string;
  metadata?: Record<string, unknown>;
  /** Explicit natural-language subject, e.g. "database". Used for contradiction detection. */
  subject?: string;
  /** Explicitly replace an older memory id. */
  supersedes?: string;
}

export interface RetainResult {
  memory: Memory;
  action: 'created' | 'merged' | 'superseded';
  related: Memory[];
}

export interface RecallOptions {
  agentId: string;
  query?: string;
  limit?: number;
  types?: MemoryType[];
  networks?: MemoryNetwork[];
  minScore?: number;
  includeSuperseded?: boolean;
  includeTrashed?: boolean;
  touch?: boolean;
}

export interface RecallHit {
  memory: Memory;
  score: number;
  parts: { similarity: number; keyword: number; importance: number; recency: number; reinforcement: number };
}

export interface ResumeContext {
  agentId: string;
  projects: Project[];
  lastSession?: Session;
  recentEpisodes: Memory[];
  importantKnowledge: Memory[];
  nextStep?: string;
}

export interface MemoryStats {
  total: number;
  active: number;
  trashed: number;
  pinned: number;
  superseded: number;
  byType: Record<MemoryType, number>;
  byNetwork: Record<MemoryNetwork, number>;
  lastMaintenanceAt: number;
  lastReflectionAt: number;
  daysAlive: number;
  oldestCreatedAt: number | null;
}

export interface MaintenanceConfig {
  /** Half-life in days for importance decay. */
  decayHalfLifeDays: number;
  /** Importance below this becomes eligible for the trash. */
  purgeThreshold: number;
  /** A memory must be at least this old (days) before decay can trash it. */
  minAgeDays: number;
  /** Cosine threshold for semantic dedup merging. */
  dedupCosine: number;
  /** Token Jaccard threshold for dedup merging. */
  dedupJaccard: number;
  /** Trashed memories are permanently purged after this many days. */
  trashRetentionDays: number;
  /** Reflect after this many unreflected episodic memories accumulate. */
  reflectEveryN: number;
}

export const DEFAULT_MAINTENANCE_CONFIG: MaintenanceConfig = {
  decayHalfLifeDays: 30,
  purgeThreshold: 0.08,
  minAgeDays: 7,
  dedupCosine: 0.94,
  dedupJaccard: 0.7,
  trashRetentionDays: 30,
  reflectEveryN: 5,
};

export interface Subscription {
  userId: string;
  agentId?: string;
  plan: 'pro';
  status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'none';
  trialEndsAt: number;
  currentPeriodEnd?: number;
  nextBillingAt?: number;
  solanaSubscriptionPda?: string;
  lastPaymentSignature?: string;
  amountUsd: number;
  updatedAt: number;
}

export interface User {
  id: string;
  walletAddress?: string;
  googleSub?: string;
  displayName?: string;
  createdAt: number;
  /** AES-256-GCM ciphertext. Never returned to the client. */
  encryptedLlmKey?: string;
}

import { randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import bs58 from 'bs58';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { LivingMemoryEngine, type Embedder } from '@living-memory/memory-engine';
import type { Agent, MemoryNetwork, MemoryType } from '@living-memory/shared-types';
import { createAdapter, summarizeEpisodes, type ProviderId } from '@living-memory/llm-adapters';
import {
  PRO_PLAN,
  activateSubscription,
  createTrial,
  evaluateAccess,
  usdToLamports,
  verifySolTransfer,
} from '@living-memory/solana-gate';
import {
  addTeamMember,
  bestRole,
  claimPayment,
  claimPaymentIntent,
  createPaymentIntentRow,
  createTeam,
  createUserSnapshot,
  DbStateStore,
  consumeNonceRow,
  createDriver,
  createNonceRow,
  deleteUserSnapshot,
  expireStalePaymentIntents,
  findUserByGoogle,
  findUserByWallet,
  getLatestUserSnapshot,
  getPaymentIntentRow,
  getSharedAgentRole,
  getSubscriptionRow,
  getTeam,
  getTeamMember,
  getUser,
  getUserSnapshot,
  initSchema,
  listAgentShares,
  listAudit,
  listSharedAgentsForUser,
  listTeamAgents,
  listTeamMembers,
  listTeamsForUser,
  listUserSnapshots,
  pruneUserSnapshots,
  recordAudit,
  removeTeamMember,
  roleAtLeast,
  saveSubscriptionRow,
  setUserKey,
  shareAgent,
  unshareAgent,
  upsertUser,
  type Driver,
  type StoredUser,
  type TeamRole,
} from './db.js';
import {
  decryptSecret,
  encryptSecret,
  makeNonce,
  signToken,
  verifyGoogleCredential,
  verifyToken,
  verifyWalletSignature,
} from './security.js';

const PORT = Number(process.env.PORT || 8787);
const TREASURY = process.env.TREASURY_ADDRESS || 'HfsGkUaCxKbgvhBfJfpr3oLrdbWTrYZnuR6x2HX5fhyS';
const RPC = process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com';
const PLAN = {
  ...PRO_PLAN,
  priceUsd: Number(process.env.PLAN_PRICE_USD || 19),
  trialDays: Number(process.env.TRIAL_DAYS || 7),
  treasury: TREASURY,
  rpcUrl: RPC,
  solUsdFallback: Number(process.env.SOL_USD || 180),
};
const TEAM_PRICE_USD = Number(process.env.TEAM_PRICE_USD || 29);
const PAYMENT_INTENT_TTL_MS = Number(process.env.PAYMENT_INTENT_TTL_MS || 30 * 60_000);
const PAYMENT_CONFIRM_GRACE_MS = Number(process.env.PAYMENT_CONFIRM_GRACE_MS || 10 * 60_000);
const PUBLIC_PLANS = [
  {
    id: 'free',
    name: 'Free',
    priceUsd: 0,
    period: 'forever',
    description: 'Local-first memory on your device. No cloud dependency.',
    features: [
      { label: '1 agent', available: true },
      { label: 'Local encrypted vault', available: true },
      { label: 'Portable JSON export', available: true },
      { label: 'Bring your own model key', available: true },
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    priceUsd: PLAN.priceUsd,
    period: 'month',
    description: 'Managed sync, backups and stronger retrieval for one person.',
    features: [
      { label: '3 agents', available: true },
      { label: 'Server-verified Solana Pay', available: true },
      { label: 'Encrypted cloud sync', available: true },
      { label: '30-version backups', available: true },
      { label: 'Real embeddings (local or provider)', available: true },
      { label: 'Priority support', available: false },
    ],
  },
  {
    id: 'team',
    name: 'Team',
    priceUsd: TEAM_PRICE_USD,
    period: 'seat/month',
    description: 'Shared memory spaces with permissions and audit history.',
    features: [
      { label: 'Shared agents', available: true },
      { label: 'RBAC + audit log', available: true },
      { label: '90-day backups', available: false },
      { label: 'SSO-ready', available: false },
      { label: 'Usage dashboard', available: false },
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    priceUsd: null,
    period: 'annual',
    description: 'Self-hosted deployment, compliance and a named operator.',
    features: [
      { label: 'Self-hosted license', available: false },
      { label: 'SLA + support', available: false },
      { label: 'Security review', available: false },
      { label: 'Custom retention', available: false },
      { label: 'Onboarding', available: false },
    ],
  },
] as const;

let driver: Driver;
let engine: LivingMemoryEngine;
type ConfiguredEmbedder = Embedder & { provider: string; model: string };
let configuredEmbedder: ConfiguredEmbedder | null = null;

async function requireUser(req: FastifyRequest, reply: FastifyReply): Promise<StoredUser | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    reply.code(401).send({ error: 'missing bearer token' });
    return null;
  }
  const payload = verifyToken(header.slice(7));
  if (!payload) {
    reply.code(401).send({ error: 'invalid or expired token' });
    return null;
  }
  const user = await getUser(driver, payload.sub);
  if (!user) {
    reply.code(401).send({ error: 'user not found' });
    return null;
  }
  return user;
}

type AgentAccess = { agent: Agent; role: TeamRole };

async function agentAccess(user: StoredUser, agentId: string): Promise<AgentAccess | null> {
  const agent = engine.getAgent(agentId);
  if (!agent) return null;
  if (agent.userId === user.id) return { agent, role: 'owner' };
  const role = await getSharedAgentRole(driver, user.id, agentId);
  return role ? { agent, role } : null;
}

function canWrite(role: TeamRole): boolean {
  return role !== 'viewer';
}

async function requireAgent(
  user: StoredUser,
  reply: FastifyReply,
  agentId: string,
  write = false,
): Promise<AgentAccess | null> {
  const access = await agentAccess(user, agentId);
  if (!access) {
    reply.code(404).send({ error: 'agent not found' });
    return null;
  }
  if (write && !canWrite(access.role)) {
    reply.code(403).send({ error: 'viewer role is read-only' });
    return null;
  }
  return access;
}

async function requireTeam(
  user: StoredUser,
  reply: FastifyReply,
  teamId: string,
  min: TeamRole = 'member',
): Promise<{ role: TeamRole } | null> {
  const member = await getTeamMember(driver, teamId, user.id);
  if (!member || !roleAtLeast(member.role, min)) {
    reply.code(404).send({ error: 'team not found' });
    return null;
  }
  return { role: member.role };
}

function providerOf(agent: Agent): ProviderId {
  const p = (agent.modelProvider || 'mock') as ProviderId;
  return (['openai', 'anthropic', 'google', 'local', 'mock'].includes(p) ? p : 'mock') as ProviderId;
}

async function currentSolUsd(): Promise<number> {
  const fallback = Number(process.env.SOL_USD || PLAN.solUsdFallback) || 180;
  try {
    const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd', {
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { solana?: { usd?: number } };
    const price = data.solana?.usd;
    return typeof price === 'number' && price > 0 ? price : fallback;
  } catch {
    return fallback;
  }
}

async function adapterFor(user: StoredUser, agent: Agent, model?: string) {
  let apiKey = '';
  if (user.encrypted_llm_key) {
    try {
      apiKey = decryptSecret(user.encrypted_llm_key);
    } catch {
      apiKey = '';
    }
  }
  return createAdapter(providerOf(agent), {
    apiKey,
    model,
    baseUrl: process.env.LOCAL_LLM_BASE_URL,
  });
}

function makeConfiguredEmbedder(): ConfiguredEmbedder | null {
  const provider = (process.env.EMBEDDING_PROVIDER || '').toLowerCase();
  if (!provider || provider === 'hash' || provider === 'local-hash') return null;

  if (provider === 'openai') {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return null;
    const model = process.env.EMBEDDING_MODEL || 'text-embedding-3-small';
    return {
      provider: 'openai',
      model,
      dims: Number(process.env.EMBEDDING_DIM || 1536),
      async embed(text: string) {
        const res = await fetch('https://api.openai.com/v1/embeddings', {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model, input: text }),
        });
        if (!res.ok) throw new Error(`openai embeddings ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const json = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
        const vector = json.data?.[0]?.embedding;
        if (!vector?.length) throw new Error('openai embeddings returned no vector');
        return vector;
      },
    };
  }

  if (provider === 'gemini' || provider === 'google') {
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) return null;
    const model = process.env.EMBEDDING_MODEL || 'text-embedding-004';
    return {
      provider: 'gemini',
      model,
      dims: Number(process.env.EMBEDDING_DIM || 768),
      async embed(text: string) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: `models/${model}`, content: { parts: [{ text }] } }),
          },
        );
        if (!res.ok) throw new Error(`gemini embeddings ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const json = (await res.json()) as { embedding?: { values?: number[] } };
        const vector = json.embedding?.values;
        if (!vector?.length) throw new Error('gemini embeddings returned no vector');
        return vector;
      },
    };
  }

  if (provider === 'ollama') {
    const baseUrl = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    const model = process.env.EMBEDDING_MODEL || 'nomic-embed-text';
    return {
      provider: 'ollama',
      model,
      dims: Number(process.env.EMBEDDING_DIM || 768),
      async embed(text: string) {
        const res = await fetch(`${baseUrl}/api/embeddings`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model, prompt: text }),
        });
        if (!res.ok) throw new Error(`ollama embeddings ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const json = (await res.json()) as { embedding?: number[] };
        if (!json.embedding?.length) throw new Error('ollama embeddings returned no vector');
        return json.embedding;
      },
    };
  }

  return null;
}

async function buildServer() {
  if (process.env.NODE_ENV === 'production') {
    const missing = ['JWT_SECRET', 'MASTER_KEY'].filter((k) => !process.env[k]);
    if (missing.length) throw new Error(`refusing to start in production without: ${missing.join(', ')}`);
  }

  driver = await createDriver();
  await initSchema(driver);
  engine = await new LivingMemoryEngine(new DbStateStore(driver)).init();
  configuredEmbedder = makeConfiguredEmbedder();
  if (configuredEmbedder) engine.setEmbedder(configuredEmbedder);

  const app = Fastify({
    logger: true,
    bodyLimit: 1024 * 1024,
    connectionTimeout: 30_000,
    trustProxy: process.env.TRUST_PROXY === '1',
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'no-referrer' },
  });

  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  const allowedOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  await app.register(cors, {
    // In production an explicit allowlist is required; same-origin otherwise.
    origin: allowedOrigins.length ? allowedOrigins : process.env.NODE_ENV === 'production' ? false : true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    maxAge: 86400,
  });

  app.setErrorHandler((err, _req, reply) => {
    const e = err as { statusCode?: number; message?: string };
    const status = e.statusCode ?? 500;
    app.log.error(err);
    const message = status >= 500 && process.env.NODE_ENV === 'production' ? 'internal error' : e.message ?? 'internal error';
    reply.code(status).send({ error: message });
  });

  app.get('/health', async () => ({
    ok: true,
    service: 'living-memory-api',
    version: '0.1.0',
    db: driver.kind,
    agents: engine.listAgents().length,
    network: PLAN.network,
    time: new Date().toISOString(),
  }));

  /* ----------------------------- Auth ----------------------------- */

  const authLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/auth/nonce', authLimit, async () => {
    const nonce = makeNonce();
    await createNonceRow(driver, nonce);
    const message = `Living Memory wants you to sign in.\n\nNonce: ${nonce}\nIssued: ${new Date().toISOString()}\n\nThis signature proves you own this wallet. It costs nothing.`;
    return { nonce, message };
  });

  app.post('/auth/wallet', authLimit, async (req, reply) => {
    const { walletAddress, message, signature, nonce } = (req.body ?? {}) as Record<string, string>;
    if (!walletAddress || !message || !signature || !nonce) {
      return reply.code(400).send({ error: 'walletAddress, message, signature and nonce are required' });
    }
    if (!message.includes(nonce)) return reply.code(400).send({ error: 'message does not contain the nonce' });
    if (!(await consumeNonceRow(driver, nonce))) return reply.code(400).send({ error: 'nonce is invalid, expired or already used' });
    if (!verifyWalletSignature(walletAddress, message, signature)) {
      return reply.code(401).send({ error: 'signature verification failed' });
    }
    const userId = `sol:${walletAddress}`;
    const existing = (await findUserByWallet(driver, walletAddress)) ?? (await getUser(driver, userId));
    if (existing) {
      await upsertUser(driver, { id: existing.id, walletAddress });
    } else {
      await upsertUser(driver, { id: userId, walletAddress, displayName: `Wallet ${walletAddress.slice(0, 4)}…${walletAddress.slice(-4)}` });
    }
    return { token: signToken(existing?.id ?? userId), userId: existing?.id ?? userId };
  });

  app.post('/auth/google', authLimit, async (req, reply) => {
    if (process.env.NODE_ENV === 'production' && !process.env.GOOGLE_CLIENT_ID) {
      return reply.code(503).send({ error: 'Google sign-in is not configured' });
    }
    const { credential } = (req.body ?? {}) as { credential?: string };
    if (!credential) return reply.code(400).send({ error: 'credential is required' });
    const profile = await verifyGoogleCredential(credential);
    if (!profile) return reply.code(401).send({ error: 'invalid Google credential' });
    const userId = `google:${profile.sub}`;
    const existing = (await findUserByGoogle(driver, profile.sub)) ?? (await getUser(driver, userId));
    if (existing) await upsertUser(driver, { id: existing.id, googleSub: profile.sub, displayName: profile.name ?? profile.email });
    else await upsertUser(driver, { id: userId, googleSub: profile.sub, displayName: profile.name ?? profile.email ?? 'Google user' });
    return { token: signToken(existing?.id ?? userId), userId: existing?.id ?? userId };
  });

  app.get('/me', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { encrypted_llm_key, ...safe } = user;
    return { user: safe, hasLlmKey: !!encrypted_llm_key, agents: engine.listAgents(user.id) };
  });

  /* ----------------------------- Agents --------------------------- */

  app.post('/agents', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sub = await currentSubscription(user);
    const access = evaluateAccess(sub, Date.now(), PLAN);
    const limit = access.hasAccess ? 3 : 1;
    if (engine.listAgents(user.id).length >= limit) {
      return reply.code(402).send({
        error: `agent limit reached (${limit}); ${access.hasAccess ? 'renew Pro' : 'subscribe to Pro'} to add more`,
      });
    }
    const { name, provider } = (req.body ?? {}) as { name?: string; provider?: string };
    const agent = await engine.ensureAgent({
      userId: user.id,
      name: name || 'Living Agent',
      modelProvider: provider || 'mock',
    });
    return { agent };
  });

  app.get('/agents', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const shared = await listSharedAgentsForUser(driver, user.id);
    const roles = new Map<string, TeamRole>();
    for (const row of shared) {
      const current = roles.get(row.agentId);
      roles.set(row.agentId, current ? (bestRole([current, row.role]) ?? row.role) : row.role);
    }
    const sharedAgents = [...roles.entries()]
      .map(([agentId, role]) => ({ agent: engine.getAgent(agentId), role }))
      .filter((entry): entry is { agent: Agent; role: TeamRole } => !!entry.agent);
    return { agents: engine.listAgents(user.id), sharedAgents };
  });

  app.get('/agents/:agentId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    const access = await requireAgent(user, reply, agentId);
    if (!access) return;
    const agent = access.agent;
    return { agent, stats: engine.stats(agentId) };
  });

  app.put('/agents/:agentId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    const access = await requireAgent(user, reply, agentId, true);
    if (!access) return;
    const { name, provider } = (req.body ?? {}) as { name?: string; provider?: string };
    const agent = await engine.ensureAgent({ id: agentId, userId: access.agent.userId, name, modelProvider: provider });
    return { agent };
  });

  app.post('/agents/:agentId/key', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId, true))) return;
    const { apiKey } = (req.body ?? {}) as { apiKey?: string };
    if (!apiKey || apiKey.length < 8) return reply.code(400).send({ error: 'apiKey is required' });
    await setUserKey(driver, user.id, encryptSecret(apiKey));
    return { ok: true };
  });

  app.delete('/agents/:agentId/key', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId, true))) return;
    await setUserKey(driver, user.id, null);
    return { ok: true };
  });

  /* ----------------------------- Memory --------------------------- */

  app.get('/agents/:agentId/memory', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    const q = req.query as {
      query?: string; limit?: string; type?: MemoryType; network?: MemoryNetwork;
      status?: 'active' | 'trash' | 'superseded' | 'all'; offset?: string;
    };
    if (q.query) {
      const hits = await engine.recall({
        agentId,
        query: q.query,
        limit: q.limit ? Number(q.limit) : 8,
        types: q.type ? [q.type] : undefined,
        networks: q.network ? [q.network] : undefined,
      });
      return { hits: hits.map((h) => ({ memory: h.memory, score: h.score, parts: h.parts })) };
    }
    return engine.listMemories({
      agentId,
      type: q.type,
      network: q.network,
      status: q.status ?? 'active',
      limit: q.limit ? Number(q.limit) : 100,
      offset: q.offset ? Number(q.offset) : 0,
    });
  });

  app.post('/agents/:agentId/memory', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId, true))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!body.content) return reply.code(400).send({ error: 'content is required' });
    const result = await engine.retain({
      agentId,
      type: (body.type as MemoryType) || 'semantic',
      network: (body.network as MemoryNetwork) || 'world',
      content: String(body.content),
      importance: body.importance as number | undefined,
      confidence: body.confidence as number | undefined,
      tags: body.tags as string[] | undefined,
      pinned: body.pinned as boolean | undefined,
      subject: body.subject as string | undefined,
      supersedes: body.supersedes as string | undefined,
      sessionId: body.sessionId as string | undefined,
      projectId: body.projectId as string | undefined,
      metadata: body.metadata as Record<string, unknown> | undefined,
    });
    return result;
  });

  app.get('/agents/:agentId/memory/:id', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId, id } = req.params as { agentId: string; id: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    const memory = engine.getMemory(agentId, id);
    if (!memory) return reply.code(404).send({ error: 'memory not found' });
    return { memory, links: engine.getLinks(agentId, id) };
  });

  app.post('/agents/:agentId/memory/:id/:action', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId, id, action } = req.params as { agentId: string; id: string; action: string };
    if (!(await requireAgent(user, reply, agentId, true))) return;
    switch (action) {
      case 'pin': {
        const { pinned } = (req.body ?? {}) as { pinned?: boolean };
        return { memory: await engine.pin(agentId, id, pinned ?? true) };
      }
      case 'trash':
        return { ok: await engine.trashMemory(agentId, id) };
      case 'restore':
        return { ok: await engine.restoreMemory(agentId, id) };
      case 'purge':
        return { ok: await engine.purgeMemory(agentId, id) };
      default:
        return reply.code(400).send({ error: 'unknown action' });
    }
  });

  app.delete('/agents/:agentId/memory/:id', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId, id } = req.params as { agentId: string; id: string };
    if (!(await requireAgent(user, reply, agentId, true))) return;
    return { ok: await engine.purgeMemory(agentId, id) };
  });

  app.get('/agents/:agentId/stats', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    return { stats: engine.stats(agentId), config: engine.getConfig() };
  });

  app.get('/agents/:agentId/context', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    const { query, limit } = req.query as { query?: string; limit?: string };
    return { context: await engine.buildContext(agentId, query ?? '', limit ? Number(limit) : 8) };
  });

  app.get('/agents/:agentId/resume', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    return { resume: await engine.resume(agentId) };
  });

  app.get('/agents/:agentId/export', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    reply.header('content-type', 'application/json');
    reply.header('content-disposition', `attachment; filename="living-memory-${agentId}.json"`);
    return engine.exportAgent(agentId);
  });

  /* -------------------------- Maintenance ------------------------- */

  app.post('/agents/:agentId/maintenance/run', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId, true))) return;
    return { logs: await engine.runMaintenance(agentId) };
  });

  app.post('/agents/:agentId/maintenance/reflect', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    const access = await requireAgent(user, reply, agentId, true);
    if (!access) return;
    const agent = access.agent;
    const adapter = await adapterFor(user, agent);
    const memory = await engine.reflect(agentId, {
      force: true,
      summarizer: async ({ episodes }) => summarizeEpisodes(adapter, episodes),
    });
    return { memory };
  });

  app.get('/agents/:agentId/maintenance/logs', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    return { logs: engine.maintenanceLogs(agentId, 100) };
  });

  /* --------------------- Projects & sessions ---------------------- */

  app.get('/agents/:agentId/projects', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    return { projects: engine.listProjects(agentId) };
  });

  app.post('/agents/:agentId/projects', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId, true))) return;
    const body = (req.body ?? {}) as { id?: string; name?: string; status?: 'active' | 'paused' | 'done'; currentState?: Record<string, unknown> };
    if (!body.name) return reply.code(400).send({ error: 'name is required' });
    const project = await engine.upsertProject(agentId, {
      id: body.id,
      name: body.name,
      status: body.status,
      currentState: body.currentState,
    });
    return { project };
  });

  app.get('/agents/:agentId/projects/:id/context', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId, id } = req.params as { agentId: string; id: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    const project = engine.getProject(agentId, id);
    if (!project) return reply.code(404).send({ error: 'project not found' });
    const query = `${project.name} ${project.currentState.nextStep ?? ''} ${project.currentState.lastTask ?? ''}`;
    return { project, context: await engine.buildContext(agentId, query, 10) };
  });

  app.get('/agents/:agentId/sessions', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!(await requireAgent(user, reply, agentId))) return;
    return { sessions: engine.listSessions(agentId) };
  });

  app.post('/agents/:agentId/sessions', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    const access = await requireAgent(user, reply, agentId, true);
    if (!access) return;
    const agent = access.agent;
    const { modelProvider } = (req.body ?? {}) as { modelProvider?: string };
    return { session: await engine.startSession(agentId, modelProvider ?? agent.modelProvider) };
  });

  app.post('/agents/:agentId/sessions/:id/end', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId, id } = req.params as { agentId: string; id: string };
    if (!(await requireAgent(user, reply, agentId, true))) return;
    const { summary } = (req.body ?? {}) as { summary?: string };
    const session = await engine.endSession(agentId, id, summary);
    if (!session) return reply.code(404).send({ error: 'session not found' });
    return { session };
  });

  /* ------------------------------ Chat ---------------------------- */

  app.post('/agents/:agentId/chat', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    const access = await requireAgent(user, reply, agentId, true);
    if (!access) return;
    const agent = access.agent;
    const { message, sessionId: providedSession, model } = (req.body ?? {}) as { message?: string; sessionId?: string; model?: string };
    if (!message) return reply.code(400).send({ error: 'message is required' });

    let sessionId = providedSession;
    if (!sessionId) sessionId = (await engine.startSession(agentId, agent.modelProvider)).id;
    await engine.bumpSession(agentId, sessionId);

    const context = await engine.buildContext(agentId, message, 10);
    const adapter = await adapterFor(user, agent, model);
    const result = await adapter.chat([
      {
        role: 'system',
        content:
          `You are ${agent.name}, a living agent with durable memory. Never start from zero. ` +
          `Use the memory below as real context, separate world facts from beliefs, and continue unfinished projects from the next step.\n\n${context}`,
      },
      { role: 'user', content: message },
    ]);
    await engine.retain({
      agentId,
      type: 'episodic',
      network: 'experience',
      content: `User: ${message}\n${agent.name}: ${result.text}`.slice(0, 4000),
      importance: 0.45,
      sessionId,
      tags: ['conversation'],
    });
    return { reply: result.text, provider: result.provider, model: result.model, sessionId };
  });

  /* -------------------------- Subscription ------------------------ */

  app.get('/plans', async () => ({ plans: PUBLIC_PLANS, payment: 'solana-pay', network: PLAN.network }));

  async function currentSubscription(user: StoredUser) {
    const stored = (await getSubscriptionRow(driver, user.id)) as ReturnType<typeof createTrial> | undefined;
    if (stored) return stored;
    const trial = createTrial(user.id, Date.now(), PLAN);
    await saveSubscriptionRow(driver, user.id, trial);
    return trial;
  }

  type ConfirmResult =
    | { ok: true; subscription: ReturnType<typeof createTrial>; access: ReturnType<typeof evaluateAccess>; verified: Awaited<ReturnType<typeof verifySolTransfer>> }
    | { ok: false; status: number; error: string };

  async function confirmSubscriptionPayment(user: StoredUser, intentId: string, signature: string): Promise<ConfirmResult> {
    if (!user.wallet_address) return { ok: false, status: 400, error: 'a Solana wallet account is required for paid plans' };
    try {
      if (bs58.decode(signature).length !== 64) return { ok: false, status: 400, error: 'invalid transaction signature' };
    } catch {
      return { ok: false, status: 400, error: 'invalid transaction signature' };
    }

    const intent = await getPaymentIntentRow(driver, intentId, user.id);
    if (!intent) return { ok: false, status: 404, error: 'payment intent not found' };
    if (intent.status === 'paid') {
      if (intent.signature !== signature) return { ok: false, status: 409, error: 'payment intent already used by another transaction' };
      const sub = await currentSubscription(user);
      return { ok: true, subscription: sub, access: evaluateAccess(sub, Date.now(), PLAN), verified: { ok: true, reason: 'already verified' } };
    }

    const now = Date.now();
    if (intent.status === 'expired' || now > Number(intent.expires_at) + PAYMENT_CONFIRM_GRACE_MS) {
      await expireStalePaymentIntents(driver, now);
      return { ok: false, status: 410, error: 'payment intent expired; create a new quote' };
    }

    // Finality takes a few seconds. Poll briefly instead of rejecting a payment
    // that the wallet already confirmed.
    let verified: Awaited<ReturnType<typeof verifySolTransfer>> = { ok: false, reason: 'not checked' };
    for (let attempt = 0; attempt < 6; attempt++) {
      verified = await verifySolTransfer({
        signature,
        expectedRecipient: intent.recipient,
        minLamports: Number(intent.amount_lamports),
        expectedSender: user.wallet_address,
        reference: intent.reference,
        memoIncludes: intent.memo,
        minBlockTimeMs: Number(intent.created_at) - 5 * 60_000,
        maxAgeMs: 2 * 3600_000,
        commitment: 'finalized',
        rpcUrl: PLAN.rpcUrl,
      });
      if (verified.ok) break;
      if (!/not found|not finalized/i.test(verified.reason)) break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    if (!verified.ok) return { ok: false, status: 402, error: `payment not verified: ${verified.reason}` };

    // One on-chain signature can activate exactly one account, once.
    if (!(await claimPayment(driver, signature, user.id))) {
      return { ok: false, status: 409, error: 'this payment signature was already used' };
    }
    const claimed = await claimPaymentIntent(driver, {
      id: intent.id,
      userId: user.id,
      signature,
      now,
      graceMs: PAYMENT_CONFIRM_GRACE_MS,
    });
    if (!claimed) {
      const latest = await getPaymentIntentRow(driver, intent.id, user.id);
      if (latest?.status === 'paid' && latest.signature === signature) {
        const sub = await currentSubscription(user);
        return { ok: true, subscription: sub, access: evaluateAccess(sub, Date.now(), PLAN), verified };
      }
      return { ok: false, status: 409, error: 'payment intent could not be claimed' };
    }

    const sub = await currentSubscription(user);
    const updated = activateSubscription(sub, { signature, now, periodDays: PLAN.periodDays, plan: PLAN });
    await saveSubscriptionRow(driver, user.id, updated);
    return { ok: true, subscription: updated, access: evaluateAccess(updated, Date.now(), PLAN), verified };
  }

  app.get('/subscription', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sub = await currentSubscription(user);
    return {
      subscription: sub,
      access: evaluateAccess(sub, Date.now(), PLAN),
      plan: { priceUsd: PLAN.priceUsd, trialDays: PLAN.trialDays, graceDays: PLAN.graceDays, network: PLAN.network },
    };
  });

  app.post('/subscription/intent', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!user.wallet_address) return reply.code(400).send({ error: 'connect a Solana wallet to subscribe' });
    const { plan } = (req.body ?? {}) as { plan?: string };
    if (plan && plan !== 'pro') return reply.code(400).send({ error: 'only the Pro plan is self-serve; contact sales for Team or Enterprise' });

    const solUsd = await currentSolUsd();
    const amountLamports = Math.ceil(usdToLamports(PLAN.priceUsd, solUsd));
    const now = Date.now();
    const id = randomUUID();
    const reference = bs58.encode(randomBytes(32));
    const memo = `lm:${id}`;
    const expiresAt = now + PAYMENT_INTENT_TTL_MS;
    await createPaymentIntentRow(driver, {
      id,
      userId: user.id,
      reference,
      recipient: PLAN.treasury,
      amountLamports,
      amountUsd: PLAN.priceUsd,
      plan: 'pro',
      memo,
      createdAt: now,
      expiresAt,
    });
    await expireStalePaymentIntents(driver, now);
    const sol = amountLamports / 1_000_000_000;
    const solanaPayUrl =
      `solana:${PLAN.treasury}?amount=${sol.toFixed(9)}` +
      `&reference=${encodeURIComponent(reference)}` +
      `&label=${encodeURIComponent('Living Memory')}` +
      `&message=${encodeURIComponent('Living Memory Pro')}` +
      `&memo=${encodeURIComponent(memo)}`;
    return {
      intent: {
        id,
        plan: 'pro',
        status: 'pending',
        reference,
        recipient: PLAN.treasury,
        amountLamports,
        amountUsd: PLAN.priceUsd,
        solUsd,
        memo,
        solanaPayUrl,
        createdAt: now,
        expiresAt,
      },
    };
  });

  app.get('/subscription/intent/:id', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const intent = await getPaymentIntentRow(driver, id, user.id);
    if (!intent) return reply.code(404).send({ error: 'payment intent not found' });
    return {
      intent: {
        id: intent.id,
        plan: intent.plan,
        status: intent.status,
        reference: intent.reference,
        amountLamports: Number(intent.amount_lamports),
        amountUsd: Number(intent.amount_usd),
        memo: intent.memo,
        createdAt: Number(intent.created_at),
        expiresAt: Number(intent.expires_at),
        paidAt: intent.paid_at ? Number(intent.paid_at) : null,
      },
    };
  });

  const confirmHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { intentId, signature } = (req.body ?? {}) as { intentId?: string; signature?: string };
    if (!intentId || !signature) return reply.code(400).send({ error: 'intentId and signature are required' });
    const result = await confirmSubscriptionPayment(user, intentId, signature);
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return { subscription: result.subscription, access: result.access, verified: result.verified };
  };

  app.post('/subscription/confirm', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, confirmHandler);
  // Kept as an alias for older clients. A payment intent is now mandatory.
  app.post('/subscription/activate', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, confirmHandler);

  /* ---------------------------- Embeddings ----------------------- */

  app.get('/embeddings/status', async () => ({
    configured: !!configuredEmbedder,
    provider: configuredEmbedder?.provider ?? 'hash',
    model: configuredEmbedder?.model ?? 'local-hashing-trick',
    dims: configuredEmbedder?.dims ?? 1536,
  }));

  app.post('/embeddings', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!(await hasCloudAccess(user))) return reply.code(402).send({ error: 'real embeddings require an active Pro plan' });
    if (!configuredEmbedder) return reply.code(503).send({ error: 'no embedding provider configured; set EMBEDDING_PROVIDER and its API key' });
    const { texts } = (req.body ?? {}) as { texts?: unknown };
    if (!Array.isArray(texts) || texts.length === 0 || texts.length > 32) {
      return reply.code(400).send({ error: 'texts must be an array of 1-32 strings' });
    }
    const clean = texts.map((t) => String(t).slice(0, 8000));
    const embeddings = await Promise.all(clean.map((t) => configuredEmbedder!.embed(t)));
    return { provider: configuredEmbedder.provider, model: configuredEmbedder.model, embeddings };
  });

  app.post('/embeddings/reindex', { config: { rateLimit: { max: 2, timeWindow: '1 hour' } } }, async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!(await hasCloudAccess(user))) return reply.code(402).send({ error: 'real embeddings require an active Pro plan' });
    if (!configuredEmbedder) return reply.code(503).send({ error: 'no embedding provider configured; set EMBEDDING_PROVIDER and its API key' });
    const updated = await engine.reembedUser(user.id);
    return { ok: true, updated, provider: configuredEmbedder.provider, model: configuredEmbedder.model };
  });

  /* --------------------------- Cloud sync ------------------------- */

  async function hasCloudAccess(user: StoredUser): Promise<boolean> {
    return evaluateAccess(await currentSubscription(user), Date.now(), PLAN).hasAccess;
  }

  app.get('/sync/export', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    reply.header('content-type', 'application/json');
    reply.header('content-disposition', `attachment; filename="living-memory-${user.id}.json"`);
    return engine.exportUser(user.id);
  });

  app.get('/sync/snapshots', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    return { snapshots: await listUserSnapshots(driver, user.id, 30) };
  });

  app.post('/sync/snapshots', { bodyLimit: 10 * 1024 * 1024 }, async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!(await hasCloudAccess(user))) return reply.code(402).send({ error: 'cloud sync requires an active Pro plan' });
    const { reason, data: uploaded } = (req.body ?? {}) as { reason?: string; data?: unknown };
    let data = typeof uploaded === 'string' ? uploaded : engine.exportUser(user.id);
    if (Buffer.byteLength(data) > 8 * 1024 * 1024) return reply.code(413).send({ error: 'snapshot is too large (max 8 MB)' });
    try {
      const parsed = JSON.parse(data) as unknown;
      if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
    } catch {
      return reply.code(400).send({ error: 'snapshot data must be a valid JSON memory export' });
    }
    const plaintext = data;
    data = encryptSecret(data);
    const id = randomUUID();
    const now = Date.now();
    await createUserSnapshot(driver, {
      id,
      userId: user.id,
      data,
      size: Buffer.byteLength(data),
      reason: reason?.slice(0, 120),
      createdAt: now,
    });
    await pruneUserSnapshots(driver, user.id, 30);
    // Make uploaded local agents available to MCP and team sharing on the server.
    await engine.importUserState(plaintext, user.id);
    return { snapshot: { id, size: Buffer.byteLength(data), reason: reason ?? null, createdAt: now } };
  });

  app.get('/sync/snapshots/latest', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const snapshot = await getLatestUserSnapshot(driver, user.id);
    if (!snapshot) return reply.code(404).send({ error: 'no snapshot found' });
    return {
      snapshot: {
        id: snapshot.id,
        size: Number(snapshot.size),
        reason: snapshot.reason,
        createdAt: Number(snapshot.created_at),
        data: decryptSecret(snapshot.data),
      },
    };
  });

  app.get('/sync/snapshots/:id', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const snapshot = await getUserSnapshot(driver, user.id, id);
    if (!snapshot) return reply.code(404).send({ error: 'snapshot not found' });
    return {
      snapshot: {
        id: snapshot.id,
        size: Number(snapshot.size),
        reason: snapshot.reason,
        createdAt: Number(snapshot.created_at),
        data: decryptSecret(snapshot.data),
      },
    };
  });

  app.delete('/sync/snapshots/:id', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const ok = await deleteUserSnapshot(driver, user.id, id);
    if (!ok) return reply.code(404).send({ error: 'snapshot not found' });
    return { ok: true };
  });

  app.post('/sync/restore/:id', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const snapshot = await getUserSnapshot(driver, user.id, id);
    if (!snapshot) return reply.code(404).send({ error: 'snapshot not found' });
    await engine.importUserState(decryptSecret(snapshot.data), user.id);
    return { ok: true, restoredAt: Date.now() };
  });

  /* ------------------------------ Teams --------------------------- */

  app.get('/teams', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    return { teams: await listTeamsForUser(driver, user.id) };
  });

  app.post('/teams', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { name } = (req.body ?? {}) as { name?: string };
    if (!name || name.trim().length < 2) return reply.code(400).send({ error: 'team name is required' });
    const id = randomUUID();
    const now = Date.now();
    const team = await createTeam(driver, { id, name: name.trim().slice(0, 80), ownerUserId: user.id, now });
    await recordAudit(driver, { id: randomUUID(), actorUserId: user.id, teamId: id, action: 'team.create', target: id, now });
    return { team };
  });

  app.get('/teams/:teamId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { teamId } = req.params as { teamId: string };
    const member = await requireTeam(user, reply, teamId, 'viewer');
    if (!member) return;
    const team = await getTeam(driver, teamId);
    if (!team) return reply.code(404).send({ error: 'team not found' });
    return { team, role: member.role, members: await listTeamMembers(driver, teamId) };
  });

  app.post('/teams/:teamId/members', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { teamId } = req.params as { teamId: string };
    const member = await requireTeam(user, reply, teamId, 'admin');
    if (!member) return;
    const body = (req.body ?? {}) as { userId?: string; wallet?: string; role?: TeamRole };
    const role = body.role ?? 'member';
    if (!['admin', 'member', 'viewer'].includes(role)) return reply.code(400).send({ error: 'invalid role' });
    if (role === 'admin' && member.role !== 'owner') return reply.code(403).send({ error: 'only the owner can add admins' });
    const target = body.userId
      ? await getUser(driver, body.userId)
      : body.wallet
        ? await findUserByWallet(driver, body.wallet)
        : undefined;
    if (!target) return reply.code(404).send({ error: 'user not found' });
    if (target.id === user.id) return reply.code(400).send({ error: 'you are already a member' });
    await addTeamMember(driver, { teamId, userId: target.id, role, now: Date.now() });
    await recordAudit(driver, {
      id: randomUUID(),
      actorUserId: user.id,
      teamId,
      action: 'member.add',
      target: target.id,
      meta: { role },
      now: Date.now(),
    });
    return { ok: true, member: { userId: target.id, role } };
  });

  app.delete('/teams/:teamId/members/:userId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { teamId, userId } = req.params as { teamId: string; userId: string };
    const member = await requireTeam(user, reply, teamId, 'admin');
    if (!member) return;
    const target = await getTeamMember(driver, teamId, userId);
    if (!target) return reply.code(404).send({ error: 'member not found' });
    if (target.role === 'owner') return reply.code(400).send({ error: 'the owner cannot be removed' });
    if (target.role === 'admin' && member.role !== 'owner') return reply.code(403).send({ error: 'only the owner can remove admins' });
    const ok = await removeTeamMember(driver, teamId, userId);
    if (!ok) return reply.code(404).send({ error: 'member not found' });
    await recordAudit(driver, {
      id: randomUUID(),
      actorUserId: user.id,
      teamId,
      action: 'member.remove',
      target: userId,
      now: Date.now(),
    });
    return { ok: true };
  });

  app.get('/teams/:teamId/audit', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { teamId } = req.params as { teamId: string };
    if (!(await requireTeam(user, reply, teamId, 'admin'))) return;
    return { audit: await listAudit(driver, teamId, 100) };
  });

  app.get('/teams/:teamId/agents', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { teamId } = req.params as { teamId: string };
    if (!(await requireTeam(user, reply, teamId, 'viewer'))) return;
    return { agents: await listTeamAgents(driver, teamId) };
  });

  app.post('/teams/:teamId/agents/:agentId/share', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { teamId, agentId } = req.params as { teamId: string; agentId: string };
    if (!(await requireTeam(user, reply, teamId, 'member'))) return;
    const access = await requireAgent(user, reply, agentId, true);
    if (!access) return;
    if (access.role !== 'owner') return reply.code(403).send({ error: 'only the agent owner can share it' });
    const { role } = (req.body ?? {}) as { role?: 'viewer' | 'member' };
    const shareRole = role === 'member' ? 'member' : 'viewer';
    await shareAgent(driver, { agentId, teamId, role: shareRole, now: Date.now() });
    await recordAudit(driver, {
      id: randomUUID(),
      actorUserId: user.id,
      teamId,
      action: 'agent.share',
      target: agentId,
      meta: { role: shareRole },
      now: Date.now(),
    });
    return { ok: true, share: { agentId, teamId, role: shareRole } };
  });

  app.delete('/teams/:teamId/agents/:agentId/share', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { teamId, agentId } = req.params as { teamId: string; agentId: string };
    if (!(await requireTeam(user, reply, teamId, 'member'))) return;
    const access = await requireAgent(user, reply, agentId, true);
    if (!access) return;
    if (access.role !== 'owner') return reply.code(403).send({ error: 'only the agent owner can unshare it' });
    const ok = await unshareAgent(driver, agentId, teamId);
    if (!ok) return reply.code(404).send({ error: 'share not found' });
    await recordAudit(driver, {
      id: randomUUID(),
      actorUserId: user.id,
      teamId,
      action: 'agent.unshare',
      target: agentId,
      now: Date.now(),
    });
    return { ok: true };
  });

  /* ------------------------------ MCP ----------------------------- */

  const MCP_TOOLS = [
    {
      name: 'living_memory_retain',
      description: 'Store a durable memory (fact, decision, preference, procedure, feedback) for an agent.',
      inputSchema: {
        type: 'object',
        properties: {
          agentId: { type: 'string' },
          type: { type: 'string', enum: ['episodic', 'semantic', 'procedural', 'feedback'] },
          network: { type: 'string', enum: ['world', 'experience', 'observation', 'opinion'] },
          content: { type: 'string' },
          importance: { type: 'number' },
          confidence: { type: 'number' },
          tags: { type: 'array', items: { type: 'string' } },
          subject: { type: 'string' },
        },
        required: ['agentId', 'content'],
      },
    },
    {
      name: 'living_memory_recall',
      description: 'Recall the most relevant memories for a query.',
      inputSchema: { type: 'object', properties: { agentId: { type: 'string' }, query: { type: 'string' }, limit: { type: 'number' } }, required: ['agentId', 'query'] },
    },
    {
      name: 'living_memory_reflect',
      description: 'Summarise recent episodic memories into durable semantic knowledge.',
      inputSchema: { type: 'object', properties: { agentId: { type: 'string' } }, required: ['agentId'] },
    },
    {
      name: 'living_memory_resume',
      description: 'Get project state, last session and next step so a new agent can continue unfinished work.',
      inputSchema: { type: 'object', properties: { agentId: { type: 'string' } }, required: ['agentId'] },
    },
    {
      name: 'living_memory_context',
      description: 'Build a model-agnostic context block from the living memory.',
      inputSchema: { type: 'object', properties: { agentId: { type: 'string' }, query: { type: 'string' } }, required: ['agentId'] },
    },
    {
      name: 'living_memory_stats',
      description: 'Return memory statistics for an agent.',
      inputSchema: { type: 'object', properties: { agentId: { type: 'string' } }, required: ['agentId'] },
    },
  ];

  app.post('/mcp', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as { jsonrpc?: string; id?: string | number; method?: string; params?: Record<string, unknown> };
    const id = body.id ?? null;
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
    const error = (code: number, message: string) => reply.send({ jsonrpc: '2.0', id, error: { code, message } });

    if (body.method === 'initialize') {
      return ok({
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'living-memory', version: '0.1.0' },
      });
    }
    if (body.method === 'notifications/initialized') return reply.code(202).send();
    if (body.method === 'tools/list') return ok({ tools: MCP_TOOLS });
    if (body.method !== 'tools/call') return error(-32601, 'method not found');

    const params = body.params as { name?: string; arguments?: Record<string, unknown> } | undefined;
    const agentId = params?.arguments?.agentId as string | undefined;
    if (!agentId) return error(-32001, 'agent not found or not accessible');
    const access = await agentAccess(user, agentId);
    if (!access) return error(-32001, 'agent not found or not accessible');
    const writeTool = params?.name === 'living_memory_retain' || params?.name === 'living_memory_reflect';
    if (writeTool && !canWrite(access.role)) return error(-32003, 'viewer role is read-only');

    const args = params?.arguments ?? {};
    const textResult = (obj: unknown) => ok({ content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }] });
    try {
      switch (params?.name) {
        case 'living_memory_retain': {
          const res = await engine.retain({
            agentId,
            content: String(args.content ?? ''),
            type: (args.type as MemoryType) || 'semantic',
            network: (args.network as MemoryNetwork) || 'world',
            importance: args.importance as number | undefined,
            confidence: args.confidence as number | undefined,
            tags: args.tags as string[] | undefined,
            subject: args.subject as string | undefined,
          });
          return textResult(res);
        }
        case 'living_memory_recall': {
          const hits = await engine.recall({ agentId, query: String(args.query ?? ''), limit: Number(args.limit ?? 8) });
          return textResult(hits.map((h) => ({ content: h.memory.content, type: h.memory.type, network: h.memory.network, score: Number(h.score.toFixed(4)) })));
        }
        case 'living_memory_reflect': {
          const memory = await engine.reflect(agentId, { force: true });
          return textResult({ reflection: memory?.content ?? null });
        }
        case 'living_memory_resume':
          return textResult(await engine.resume(agentId));
        case 'living_memory_context':
          return textResult({ context: await engine.buildContext(agentId, String(args.query ?? ''), 10) });
        case 'living_memory_stats':
          return textResult(engine.stats(agentId));
        default:
          return error(-32602, 'unknown tool');
      }
    } catch (err) {
      return error(-32000, err instanceof Error ? err.message : 'tool failed');
    }
  });

  app.get('/', async () => ({
    name: 'Living Memory API',
    docs: '/health',
    plans: 'GET /plans',
    billing: ['POST /subscription/intent', 'POST /subscription/confirm', 'GET /subscription'],
    sync: ['GET /sync/export', 'POST /sync/snapshots', 'POST /sync/restore/:id'],
    teams: ['GET /teams', 'POST /teams', 'GET /teams/:id/audit'],
    embeddings: ['GET /embeddings/status', 'POST /embeddings', 'POST /embeddings/reindex'],
    mcp: 'POST /mcp (JSON-RPC, Bearer auth)',
    repo: 'https://github.com/pawloblock-byte/living-memory',
  }));

  return { app };
}

async function main() {
  const { app } = await buildServer();
  await app.listen({ port: PORT, host: '0.0.0.0' });
  console.log(`Living Memory API on :${PORT}`);

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
    } finally {
      try {
        await driver.close();
      } catch {
        // best effort: the embedded database flushes its WAL on clean close
      }
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export { buildServer };

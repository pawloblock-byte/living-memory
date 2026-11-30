import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { LivingMemoryEngine } from '@living-memory/memory-engine';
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
  claimPayment,
  DbStateStore,
  consumeNonceRow,
  createDriver,
  createNonceRow,
  findUserByGoogle,
  findUserByWallet,
  getSubscriptionRow,
  getUser,
  initSchema,
  saveSubscriptionRow,
  setUserKey,
  upsertUser,
  type Driver,
  type StoredUser,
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

let driver: Driver;
let engine: LivingMemoryEngine;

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

function ownedAgent(user: StoredUser, agentId: string): Agent | null {
  const agent = engine.getAgent(agentId);
  return agent && agent.userId === user.id ? agent : null;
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

async function buildServer() {
  if (process.env.NODE_ENV === 'production') {
    const missing = ['JWT_SECRET', 'MASTER_KEY'].filter((k) => !process.env[k]);
    if (missing.length) throw new Error(`refusing to start in production without: ${missing.join(', ')}`);
  }

  driver = await createDriver();
  await initSchema(driver);
  engine = await new LivingMemoryEngine(new DbStateStore(driver)).init();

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
    return { agents: engine.listAgents(user.id) };
  });

  app.get('/agents/:agentId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    const agent = ownedAgent(user, agentId);
    if (!agent) return reply.code(404).send({ error: 'agent not found' });
    return { agent, stats: engine.stats(agentId) };
  });

  app.put('/agents/:agentId', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    const { name, provider } = (req.body ?? {}) as { name?: string; provider?: string };
    const agent = await engine.ensureAgent({ id: agentId, userId: user.id, name, modelProvider: provider });
    return { agent };
  });

  app.post('/agents/:agentId/key', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    const { apiKey } = (req.body ?? {}) as { apiKey?: string };
    if (!apiKey || apiKey.length < 8) return reply.code(400).send({ error: 'apiKey is required' });
    await setUserKey(driver, user.id, encryptSecret(apiKey));
    return { ok: true };
  });

  app.delete('/agents/:agentId/key', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    await setUserKey(driver, user.id, null);
    return { ok: true };
  });

  /* ----------------------------- Memory --------------------------- */

  app.get('/agents/:agentId/memory', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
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
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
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
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    const memory = engine.getMemory(agentId, id);
    if (!memory) return reply.code(404).send({ error: 'memory not found' });
    return { memory, links: engine.getLinks(agentId, id) };
  });

  app.post('/agents/:agentId/memory/:id/:action', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId, id, action } = req.params as { agentId: string; id: string; action: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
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
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    return { ok: await engine.purgeMemory(agentId, id) };
  });

  app.get('/agents/:agentId/stats', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    return { stats: engine.stats(agentId), config: engine.getConfig() };
  });

  app.get('/agents/:agentId/context', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    const { query, limit } = req.query as { query?: string; limit?: string };
    return { context: await engine.buildContext(agentId, query ?? '', limit ? Number(limit) : 8) };
  });

  app.get('/agents/:agentId/resume', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    return { resume: await engine.resume(agentId) };
  });

  app.get('/agents/:agentId/export', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    reply.header('content-type', 'application/json');
    reply.header('content-disposition', `attachment; filename="living-memory-${agentId}.json"`);
    return engine.exportAgent(agentId);
  });

  /* -------------------------- Maintenance ------------------------- */

  app.post('/agents/:agentId/maintenance/run', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    return { logs: await engine.runMaintenance(agentId) };
  });

  app.post('/agents/:agentId/maintenance/reflect', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    const agent = ownedAgent(user, agentId);
    if (!agent) return reply.code(404).send({ error: 'agent not found' });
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
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    return { logs: engine.maintenanceLogs(agentId, 100) };
  });

  /* --------------------- Projects & sessions ---------------------- */

  app.get('/agents/:agentId/projects', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    return { projects: engine.listProjects(agentId) };
  });

  app.post('/agents/:agentId/projects', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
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
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    const project = engine.getProject(agentId, id);
    if (!project) return reply.code(404).send({ error: 'project not found' });
    const query = `${project.name} ${project.currentState.nextStep ?? ''} ${project.currentState.lastTask ?? ''}`;
    return { project, context: await engine.buildContext(agentId, query, 10) };
  });

  app.get('/agents/:agentId/sessions', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
    return { sessions: engine.listSessions(agentId) };
  });

  app.post('/agents/:agentId/sessions', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId } = req.params as { agentId: string };
    const agent = ownedAgent(user, agentId);
    if (!agent) return reply.code(404).send({ error: 'agent not found' });
    const { modelProvider } = (req.body ?? {}) as { modelProvider?: string };
    return { session: await engine.startSession(agentId, modelProvider ?? agent.modelProvider) };
  });

  app.post('/agents/:agentId/sessions/:id/end', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { agentId, id } = req.params as { agentId: string; id: string };
    if (!ownedAgent(user, agentId)) return reply.code(404).send({ error: 'agent not found' });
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
    const agent = ownedAgent(user, agentId);
    if (!agent) return reply.code(404).send({ error: 'agent not found' });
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

  async function currentSubscription(user: StoredUser) {
    const stored = (await getSubscriptionRow(driver, user.id)) as ReturnType<typeof createTrial> | undefined;
    if (stored) return stored;
    const trial = createTrial(user.id, Date.now(), PLAN);
    await saveSubscriptionRow(driver, user.id, trial);
    return trial;
  }

  app.get('/subscription', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const sub = await currentSubscription(user);
    return { subscription: sub, access: evaluateAccess(sub, Date.now(), PLAN), plan: { priceUsd: PLAN.priceUsd, trialDays: PLAN.trialDays, graceDays: PLAN.graceDays, network: PLAN.network } };
  });

  app.post('/subscription/activate', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { signature } = (req.body ?? {}) as { signature?: string };
    if (!signature) return reply.code(400).send({ error: 'signature is required' });
    const sub = await currentSubscription(user);
    const solUsd = await currentSolUsd();
    // 3% tolerance for price movement between quote and confirmation.
    const lamports = Math.floor(usdToLamports(PLAN.priceUsd, solUsd) * 0.97);
    const verified = await verifySolTransfer({
      signature,
      expectedRecipient: PLAN.treasury,
      minLamports: lamports,
      expectedSender: user.wallet_address ?? undefined,
      rpcUrl: PLAN.rpcUrl,
    });
    if (!verified.ok) return reply.code(402).send({ error: `payment not verified: ${verified.reason}` });
    if (!(await claimPayment(driver, signature, user.id))) {
      return reply.code(409).send({ error: 'this payment signature was already used by another account' });
    }
    const updated = activateSubscription(sub, { signature, now: Date.now(), periodDays: PLAN.periodDays, plan: PLAN });
    await saveSubscriptionRow(driver, user.id, updated);
    return { subscription: updated, access: evaluateAccess(updated, Date.now(), PLAN), verified };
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
    if (!agentId || !ownedAgent(user, agentId)) return error(-32001, 'agent not found or not owned');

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
    mcp: 'POST /mcp (JSON-RPC, Bearer auth)',
    repo: 'https://github.com/pawloblock-byte/living-memory',
  }));

  return { app };
}

async function main() {
  const { app } = await buildServer();
  await app.listen({ port: PORT, host: '0.0.0.0' });
  console.log(`Living Memory API on :${PORT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

export { buildServer };

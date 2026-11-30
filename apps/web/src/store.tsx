import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  LivingMemoryEngine,
  IndexedDbPersistence,
  inferSubject,
} from '@living-memory/memory-engine';
import type {
  MaintenanceLog,
  Memory,
  MemoryStats,
  Project,
  RetainInput,
  Session,
  Subscription,
} from '@living-memory/shared-types';
import { createAdapter, type ChatMessage, type ProviderId } from '@living-memory/llm-adapters';
import {
  activateSubscription,
  createTrial,
  evaluateAccess,
  PRO_PLAN,
  verifySolTransfer,
  type AccessDecision,
} from '@living-memory/solana-gate';
import { APP, STORAGE_KEYS } from './lib/config';
import { idbDel, idbGet, idbSet } from './lib/idb';
import { decryptString, encryptString, randomNonce, snapshotEncryptor, type EncryptedBlob } from './lib/crypto';
import { connectWallet, payIntent, paySubscription, signInWithGoogle, disconnectWallet, type GoogleProfile } from './lib/wallet';
import { ApiError, confirmProPayment, createProIntent, loginWalletWithApi } from './lib/api';
import { createLocalAccount, verifyLocalAccount } from './lib/localAuth';
import { seedDemo } from './lib/seed';

export type View =
  | 'overview'
  | 'activity'
  | 'memory'
  | 'projects'
  | 'sessions'
  | 'vault'
  | 'maintenance'
  | 'subscription'
  | 'cloud'
  | 'guide'
  | 'whitepaper'
  | 'settings';

export type IdentityKind = 'wallet' | 'google' | 'demo' | 'local';

export interface Identity {
  kind: IdentityKind;
  walletAddress?: string;
  googleSub?: string;
  localId?: string;
  displayName?: string;
  signature?: string;
}

export interface AuthResult {
  ok: boolean;
  error?: string;
}

export interface AppSettings {
  provider: ProviderId;
  model: string;
  baseUrl?: string;
  encryptedKey?: EncryptedBlob;
  agentName: string;
}

export interface Profile {
  userId: string;
  agentId: string;
  identity: Identity;
  displayName: string;
  settings: AppSettings;
  subscription: Subscription;
  pendingPayment?: { intentId: string; signature: string; createdAt: number };
  createdAt: number;
}

export interface ChatEntry {
  role: 'user' | 'agent';
  text: string;
  ts: number;
  memories?: string[];
}

interface Toast {
  id: number;
  message: string;
  kind: 'ok' | 'err';
}

export interface AppContextValue {
  ready: boolean;
  engine: LivingMemoryEngine;
  config: Profile | null;
  pending: Identity | null;
  access: AccessDecision | null;
  stats: MemoryStats | null;
  projects: Project[];
  sessions: Session[];
  logs: MaintenanceLog[];
  view: View;
  setView: (v: View) => void;
  version: number;
  refresh: () => void;
  currentSessionId: string | null;
  chatLog: ChatEntry[];
  clearChat: () => void;
  toast: Toast | null;
  notify: (message: string, kind?: 'ok' | 'err') => void;
  beginWallet: () => Promise<AuthResult>;
  beginGoogle: (profile?: GoogleProfile) => Promise<AuthResult>;
  beginLocal: (input: { email: string; passphrase: string; create: boolean; displayName?: string }) => Promise<void>;
  enterDemo: () => Promise<void>;
  completeOnboarding: (settings: AppSettings, seed: boolean) => Promise<void>;
  cancelOnboarding: () => void;
  logout: () => Promise<void>;
  saveSettings: (patch: Partial<AppSettings>, apiKey?: string) => Promise<void>;
  removeApiKey: () => Promise<void>;
  sendMessage: (text: string) => Promise<ChatEntry>;
  subscribeWithWallet: () => Promise<string>;
  exportMemory: () => string;
  importMemory: (json: string) => Promise<void>;
  resetAgent: () => Promise<void>;
  allMemories: (opts?: Omit<Parameters<LivingMemoryEngine['listMemories']>[0], 'agentId'>) => { items: Memory[]; total: number };
  retain: (input: Omit<RetainInput, 'agentId'>) => Promise<Memory>;
  runMaintenance: () => Promise<void>;
  reflect: () => Promise<Memory | null>;
  chooseSession: (id: string | null) => void;
  startSession: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function uid(prefix: string): string {
  return prefix + (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2));
}

function identityUserId(identity: Identity): string {
  if (identity.kind === 'wallet' && identity.walletAddress) return `sol:${identity.walletAddress}`;
  if (identity.kind === 'google' && identity.googleSub) return `google:${identity.googleSub}`;
  if (identity.kind === 'local' && identity.localId) return `local:${identity.localId}`;
  return 'demo:local';
}

const DEFAULT_SETTINGS: AppSettings = {
  provider: 'mock',
  model: 'simulated-living-agent',
  agentName: 'Living Agent',
};

export function AppProvider({ children }: { children: ReactNode }) {
  const engine = useMemo(
    () => new LivingMemoryEngine(new IndexedDbPersistence(STORAGE_KEYS.engine, { encryptor: snapshotEncryptor })),
    [],
  );
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<Profile | null>(null);
  const [pending, setPending] = useState<Identity | null>(null);
  const [view, setView] = useState<View>('overview');
  const [version, setVersion] = useState(0);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [chatLog, setChatLog] = useState<ChatEntry[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<number | null>(null);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  const notify = useCallback((message: string, kind: 'ok' | 'err' = 'ok') => {
    const t = { id: Date.now(), message, kind };
    setToast(t);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await engine.init();
        const profile = await idbGet<Profile>('kv', STORAGE_KEYS.config);
        if (profile) {
          const agent = await engine.ensureAgent({
            id: profile.agentId,
            userId: profile.userId,
            name: profile.settings.agentName,
            modelProvider: profile.settings.provider,
          });
          setConfig({ ...profile, agentId: agent.id });
          setView(profile.identity.kind === 'demo' ? 'activity' : 'overview');
        }
      } catch (err) {
        console.error(err);
      } finally {
        setReady(true);
      }
    })();
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, [engine]);

  // Hourly self-maintenance while the mind is awake (also on first load).
  useEffect(() => {
    if (!config) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const meta = engine.getState().meta;
        if (Date.now() - meta.lastMaintenanceAt > 6 * 3_600_000) {
          await engine.runMaintenance(config.agentId);
          if (!cancelled) refresh();
        }
      } catch (err) {
        console.warn('maintenance failed', err);
      }
    };
    tick();
    const interval = window.setInterval(tick, 3_600_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [config, engine, refresh]);

  useEffect(() => {
    const flush = () => void engine.flush();
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', flush);
    };
  }, [engine]);

  const stats = useMemo(() => (config ? engine.stats(config.agentId) : null), [config, version, engine]);
  const projects = useMemo(() => (config ? engine.listProjects(config.agentId) : []), [config, version, engine]);
  const sessions = useMemo(() => (config ? engine.listSessions(config.agentId) : []), [config, version, engine]);
  const logs = useMemo(() => (config ? engine.maintenanceLogs(config.agentId, 40) : []), [config, version, engine]);
  const access = useMemo(() => (config ? evaluateAccess(config.subscription, Date.now(), PRO_PLAN) : null), [config, version]);

  const persistProfile = useCallback(async (profile: Profile) => {
    await idbSet('kv', `profile:${profile.userId}`, profile);
    await idbSet('kv', STORAGE_KEYS.config, profile);
    setConfig(profile);
  }, []);

  const finishSetup = useCallback(
    async (identity: Identity, settings: AppSettings, seed: boolean) => {
      const userId = identityUserId(identity);
      const existing = await idbGet<Profile>('kv', `profile:${userId}`);
      if (existing && existing.agentId) {
        const agent = await engine.ensureAgent({
          id: existing.agentId,
          userId,
          name: existing.settings.agentName,
          modelProvider: existing.settings.provider,
        });
        const merged: Profile = { ...existing, agentId: agent.id };
        await persistProfile(merged);
        setPending(null);
        setView(identity.kind === 'demo' ? 'activity' : 'overview');
        refresh();
        return;
      }
      const agent = await engine.ensureAgent({
        userId,
        name: settings.agentName || DEFAULT_SETTINGS.agentName,
        modelProvider: settings.provider,
      });
      const subscription = createTrial(userId, Date.now(), PRO_PLAN);
      const profile: Profile = {
        userId,
        agentId: agent.id,
        identity,
        displayName: identity.displayName || (identity.kind === 'demo' ? 'Guest Explorer' : 'Agent owner'),
        settings,
        subscription,
        createdAt: Date.now(),
      };
      if (seed || identity.kind === 'demo') {
        await seedDemo(engine, agent.id, settings.agentName || DEFAULT_SETTINGS.agentName);
      }
      await persistProfile(profile);
      setPending(null);
      setView(identity.kind === 'demo' ? 'activity' : 'overview');
      refresh();
    },
    [engine, persistProfile, refresh],
  );

  const restoreOrOnboard = useCallback(
    async (identity: Identity) => {
      const userId = identityUserId(identity);
      const existing = await idbGet<Profile>('kv', `profile:${userId}`);
      if (existing) {
        await finishSetup(identity, existing.settings, false);
      } else {
        setPending(identity);
      }
    },
    [finishSetup],
  );

  const beginWallet = useCallback(async (): Promise<AuthResult> => {
    try {
      const nonce = `Living Memory wants you to sign in.\n\nNonce: ${randomNonce()}\nIssued: ${new Date().toISOString()}\n\nThis signature proves you own this wallet. It costs nothing.`;
      const session = await connectWallet(nonce);
      if (!session.verified) {
        notify('Wallet signature could not be verified.', 'err');
        return { ok: false, error: 'WALLET_BAD_SIGNATURE' };
      }
      await restoreOrOnboard({
        kind: 'wallet',
        walletAddress: session.address,
        displayName: `Wallet ${session.address.slice(0, 4)}…${session.address.slice(-4)}`,
        signature: session.signature,
      });
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'NO_WALLET') notify('No Solana wallet detected. Install Phantom or Solflare.', 'err');
      else if (msg === 'WALLET_CANNOT_SIGN') notify('This wallet cannot sign messages.', 'err');
      else notify(msg, 'err');
      return { ok: false, error: msg };
    }
  }, [notify, restoreOrOnboard]);

  const beginGoogle = useCallback(
    async (profile?: GoogleProfile): Promise<AuthResult> => {
      try {
        const account = profile ?? (await signInWithGoogle(APP.googleClientId));
        await restoreOrOnboard({
          kind: 'google',
          googleSub: account.sub,
          displayName: account.name || account.email || 'Google user',
        });
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === 'NO_GOOGLE_CLIENT_ID') {
          notify('Google sign-in needs VITE_GOOGLE_CLIENT_ID. Use a local account or the demo.', 'err');
        } else {
          notify(msg === 'GOOGLE_DISMISSED' ? 'Google sign-in was dismissed.' : msg, 'err');
        }
        return { ok: false, error: msg };
      }
    },
    [notify, restoreOrOnboard],
  );

  const beginLocal = useCallback(
    async (input: { email: string; passphrase: string; create: boolean; displayName?: string }) => {
      const account = input.create
        ? await createLocalAccount(input.email, input.passphrase, input.displayName)
        : await verifyLocalAccount(input.email, input.passphrase);
      await restoreOrOnboard({
        kind: 'local',
        localId: account.email,
        displayName: account.displayName,
      });
    },
    [restoreOrOnboard],
  );

  const enterDemo = useCallback(async () => {
    await restoreOrOnboard({ kind: 'demo', displayName: 'Guest Explorer' });
  }, [restoreOrOnboard]);

  const completeOnboarding = useCallback(
    async (settings: AppSettings, seed: boolean) => {
      if (!pending) return;
      await finishSetup(pending, settings, seed);
    },
    [pending, finishSetup],
  );

  const cancelOnboarding = useCallback(() => setPending(null), []);

  const logout = useCallback(async () => {
    await disconnectWallet();
    await engine.flush();
    // Clear auto-login only. The profile and its encrypted snapshot stay on
    // this device so the user can sign back in with the same account.
    await idbDel('kv', STORAGE_KEYS.config).catch((err) => console.warn('could not clear session', err));
    setConfig(null);
    setPending(null);
    setChatLog([]);
    setCurrentSessionId(null);
    setView('overview');
  }, [engine]);

  const saveSettings = useCallback(
    async (patch: Partial<AppSettings>, apiKey?: string) => {
      if (!config) return;
      const settings = { ...config.settings, ...patch };
      if (apiKey !== undefined) {
        settings.encryptedKey = apiKey ? await encryptString(apiKey) : undefined;
      }
      const updated: Profile = { ...config, settings };
      await persistProfile(updated);
      const agent = engine.getAgent(config.agentId);
      if (agent && (patch.agentName || patch.provider)) {
        await engine.ensureAgent({ id: config.agentId, userId: config.userId, name: settings.agentName, modelProvider: settings.provider });
      }
      refresh();
    },
    [config, engine, persistProfile, refresh],
  );

  const removeApiKey = useCallback(async () => {
    if (!config) return;
    const settings = { ...config.settings, encryptedKey: undefined };
    await persistProfile({ ...config, settings });
    notify('API key removed from this device.');
  }, [config, notify, persistProfile]);

  const startSession = useCallback(async () => {
    if (!config) return;
    const s = await engine.startSession(config.agentId, config.settings.provider);
    setCurrentSessionId(s.id);
    refresh();
  }, [config, engine, refresh]);

  const chooseSession = useCallback((id: string | null) => setCurrentSessionId(id), []);

  const sendMessage = useCallback(
    async (text: string): Promise<ChatEntry> => {
      if (!config) throw new Error('No agent connected');
      const snapshot = config;
      let sessionId = currentSessionId;
      if (!sessionId) {
        const s = await engine.startSession(snapshot.agentId, snapshot.settings.provider);
        sessionId = s.id;
        setCurrentSessionId(sessionId);
      }
      await engine.bumpSession(snapshot.agentId, sessionId);

      const context = await engine.buildContext(snapshot.agentId, text, 8);
      const system: ChatMessage = {
        role: 'system',
        content:
          `You are ${snapshot.settings.agentName}, a living agent with durable memory.\n` +
          `You never start from zero. Use the living memory below as real context. Distinguish world facts from beliefs/opinions and do not present a belief as a fact.\n` +
          `If the user asks you to continue a project, read the project state and continue from the next step. Be concise and concrete.\n\n` +
          `${context}\n\n` +
          `When you learn a durable fact, decision or preference, say so explicitly so it is retained.`,
      };
      const history: ChatMessage[] = chatLog.slice(-8).map((c) => ({
        role: c.role === 'user' ? 'user' : 'assistant',
        content: c.text,
      }));
      const messages: ChatMessage[] = [system, ...history, { role: 'user', content: text }];

      let apiKey = '';
      if (snapshot.settings.encryptedKey) {
        try {
          apiKey = await decryptString(snapshot.settings.encryptedKey);
        } catch {
          apiKey = '';
        }
      }
      const adapter = createAdapter(snapshot.settings.provider, {
        apiKey,
        baseUrl: snapshot.settings.baseUrl,
        model: snapshot.settings.model,
      });
      const result = await adapter.chat(messages, { temperature: 0.5, maxTokens: 1200 });

      const retained: string[] = [];
      const exchange = `User: ${text}\n${snapshot.settings.agentName}: ${result.text}`.slice(0, 4000);
      await engine.retain({
        agentId: snapshot.agentId,
        type: 'episodic',
        network: 'experience',
        content: exchange,
        importance: 0.45,
        sessionId,
        tags: ['conversation'],
      });

      const explicit = text.match(/(?:remember|note that|keep in mind|don't forget|تذكر|احفظ أن|احفظ|لاحظ أن)\s+(.+)/i);
      const decision = /(we (?:decided|will|agreed)|decision:|قررنا|سنتخذ|اتفقنا)/i.test(text);
      const preference = /(i (?:prefer|like|want)|user (?:prefers|likes|wants)|أفضل|أحب|أريد|المستخدم يفضل)/i.test(text);
      if (explicit) {
        const content = explicit[1].trim().slice(0, 600);
        await engine.retain({
          agentId: snapshot.agentId,
          type: 'semantic',
          network: 'world',
          content,
          importance: 0.8,
          confidence: 0.85,
          tags: ['explicit', 'auto'],
          sessionId,
          subject: inferSubject(content),
        });
        retained.push(content);
      } else if (preference) {
        await engine.retain({
          agentId: snapshot.agentId,
          type: 'feedback',
          network: 'opinion',
          content: text.slice(0, 600),
          importance: 0.62,
          confidence: 0.6,
          tags: ['preference', 'auto'],
          sessionId,
          subject: inferSubject(text),
        });
        retained.push(text.slice(0, 120));
      } else if (decision) {
        await engine.retain({
          agentId: snapshot.agentId,
          type: 'semantic',
          network: 'world',
          content: text.slice(0, 600),
          importance: 0.7,
          confidence: 0.8,
          tags: ['decision', 'auto'],
          sessionId,
        });
        retained.push(text.slice(0, 120));
      }

      refresh();
      return { role: 'agent', text: result.text, ts: Date.now(), memories: retained };
    },
    [config, chatLog, currentSessionId, engine, refresh],
  );

  const subscribeWithWallet = useCallback(async () => {
    if (!config) throw new Error('No agent');

    // Server-verified billing: quote -> wallet payment -> server confirmation.
    // The server is the source of truth for paid access.
    if (APP.apiUrl) {
      if (config.identity.kind !== 'wallet' || !config.identity.walletAddress) {
        throw new Error('Sign in with a Solana wallet to use server-verified billing.');
      }
      const { token } = await loginWalletWithApi();
      let intentId = config.pendingPayment?.intentId;
      let signature = config.pendingPayment?.signature;

      if (!intentId || !signature) {
        const { intent } = await createProIntent(token);
        const payment = await payIntent(intent);
        intentId = intent.id;
        signature = payment.signature;
        await persistProfile({
          ...config,
          pendingPayment: { intentId, signature, createdAt: Date.now() },
        });
      }

      try {
        const result = await confirmProPayment(token, intentId, signature);
        await persistProfile({
          ...config,
          subscription: result.subscription,
          pendingPayment: undefined,
        });
        refresh();
        return signature;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 410 || err.status === 409)) {
          await persistProfile({ ...config, pendingPayment: undefined });
        }
        throw err;
      }
    }

    // Local demo mode: no API configured, so activation is device-local.
    const payment = await paySubscription(APP.plan.priceUsd);
    let verified = false;
    let reason = '';
    for (let i = 0; i < 3 && !verified; i++) {
      const v = await verifySolTransfer({
        signature: payment.signature,
        expectedRecipient: APP.treasury,
        minLamports: payment.lamports,
        expectedSender: config.identity.walletAddress,
        rpcUrl: APP.rpcUrl,
      });
      verified = v.ok;
      reason = v.reason;
      if (!verified) await new Promise((r) => setTimeout(r, 1500));
    }
    if (!verified) throw new Error(`Payment not verified on-chain: ${reason}`);
    const subscription = activateSubscription(config.subscription, {
      signature: payment.signature,
      now: Date.now(),
      periodDays: APP.plan.periodDays,
      plan: PRO_PLAN,
    });
    await persistProfile({ ...config, subscription });
    refresh();
    return payment.signature;
  }, [config, persistProfile, refresh]);

  const exportMemory = useCallback(() => engine.exportState(), [engine]);

  const importMemory = useCallback(
    async (json: string) => {
      await engine.importState(json);
      if (config) {
        await engine.ensureAgent({ id: config.agentId, userId: config.userId, name: config.settings.agentName, modelProvider: config.settings.provider });
      }
      refresh();
    },
    [config, engine, refresh],
  );

  const resetAgent = useCallback(async () => {
    if (!config) return;
    await engine.clearAgent(config.agentId);
    const agent = await engine.ensureAgent({
      userId: config.userId,
      name: config.settings.agentName,
      modelProvider: config.settings.provider,
    });
    const updated = { ...config, agentId: agent.id };
    await persistProfile(updated);
    setCurrentSessionId(null);
    setChatLog([]);
    setView('overview');
    refresh();
  }, [config, engine, persistProfile, refresh]);

  const allMemories = useCallback(
    (opts?: Omit<Parameters<LivingMemoryEngine['listMemories']>[0], 'agentId'>) => {
      if (!config) return { items: [], total: 0 };
      return engine.listMemories({ agentId: config.agentId, ...(opts ?? {}) });
    },
    [config, engine, version],
  );

  const retain = useCallback(
    async (input: Omit<RetainInput, 'agentId'>) => {
      if (!config) throw new Error('No agent');
      const res = await engine.retain({ ...input, agentId: config.agentId });
      refresh();
      return res.memory;
    },
    [config, engine, refresh],
  );

  const runMaintenance = useCallback(async () => {
    if (!config) return;
    await engine.runMaintenance(config.agentId);
    refresh();
  }, [config, engine, refresh]);

  const reflect = useCallback(async () => {
    if (!config) return null;
    let adapter = null;
    try {
      let apiKey = '';
      if (config.settings.encryptedKey) apiKey = await decryptString(config.settings.encryptedKey);
      adapter = createAdapter(config.settings.provider, { apiKey, baseUrl: config.settings.baseUrl, model: config.settings.model });
    } catch {
      adapter = null;
    }
    const memory = await engine.reflect(config.agentId, {
      force: true,
      summarizer: adapter
        ? async ({ episodes }) => {
            const { summarizeEpisodes } = await import('@living-memory/llm-adapters');
            return summarizeEpisodes(adapter!, episodes);
          }
        : undefined,
    });
    refresh();
    return memory;
  }, [config, engine, refresh]);

  const clearChat = useCallback(() => setChatLog([]), []);

  // Keep chat log in state by appending locally after send.
  const sendAndLog = useCallback(
    async (text: string) => {
      const userEntry: ChatEntry = { role: 'user', text, ts: Date.now() };
      setChatLog((prev) => [...prev, userEntry]);
      const agentEntry = await sendMessage(text);
      setChatLog((prev) => [...prev, agentEntry]);
      return agentEntry;
    },
    [sendMessage],
  );

  const value: AppContextValue = {
    ready,
    engine,
    config,
    pending,
    access,
    stats,
    projects,
    sessions,
    logs,
    view,
    setView,
    version,
    refresh,
    currentSessionId,
    chatLog,
    clearChat,
    toast,
    notify,
    beginWallet,
    beginGoogle,
    beginLocal,
    enterDemo,
    completeOnboarding,
    cancelOnboarding,
    logout,
    saveSettings,
    removeApiKey,
    sendMessage: sendAndLog,
    subscribeWithWallet,
    exportMemory,
    importMemory,
    resetAgent,
    allMemories,
    retain,
    runMaintenance,
    reflect,
    chooseSession,
    startSession,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

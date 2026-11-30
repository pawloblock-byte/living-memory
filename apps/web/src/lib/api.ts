import { APP } from './config';
import { connectWallet } from './wallet';

export interface ApiPaymentIntent {
  id: string;
  plan: 'pro';
  status: 'pending' | 'paid' | 'expired';
  reference: string;
  recipient: string;
  amountLamports: number;
  amountUsd: number;
  solUsd: number;
  memo: string;
  solanaPayUrl: string;
  createdAt: number;
  expiresAt: number;
}

export interface ApiSubscriptionResult {
  subscription: {
    userId: string;
    plan: 'pro';
    status: 'trialing' | 'active' | 'past_due' | 'none';
    trialEndsAt: number;
    currentPeriodEnd?: number;
    nextBillingAt?: number;
    lastPaymentSignature?: string;
    amountUsd: number;
    updatedAt: number;
  };
  access: {
    state: 'trialing' | 'active' | 'grace' | 'locked';
    hasAccess: boolean;
    reason: string;
    daysLeft: number;
    msLeft: number;
  };
  verified: { ok: boolean; reason: string; signature?: string };
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

function apiUrl(path: string): string {
  if (!APP.apiUrl) throw new ApiError(0, 'API URL is not configured');
  return `${APP.apiUrl.replace(/\/+$/, '')}${path}`;
}

async function apiFetch<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  if (token) headers.set('authorization', `Bearer ${token}`);
  const res = await fetch(apiUrl(path), { ...init, headers });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body
        ? String((body as { error?: unknown }).error)
        : `HTTP ${res.status}`;
    throw new ApiError(res.status, message);
  }
  return body as T;
}

export async function loginWalletWithApi(): Promise<{ token: string; userId: string }> {
  const challenge = await apiFetch<{ nonce: string; message: string }>('/auth/nonce');
  const session = await connectWallet(challenge.message);
  if (!session.verified) throw new ApiError(401, 'wallet signature could not be verified');
  return apiFetch<{ token: string; userId: string }>('/auth/wallet', {
    method: 'POST',
    body: JSON.stringify({
      walletAddress: session.address,
      message: challenge.message,
      signature: session.signature,
      nonce: challenge.nonce,
    }),
  });
}

export async function createProIntent(token: string): Promise<{ intent: ApiPaymentIntent }> {
  return apiFetch<{ intent: ApiPaymentIntent }>(
    '/subscription/intent',
    { method: 'POST', body: JSON.stringify({ plan: 'pro' }) },
    token,
  );
}

export async function confirmProPayment(
  token: string,
  intentId: string,
  signature: string,
): Promise<ApiSubscriptionResult> {
  return apiFetch<ApiSubscriptionResult>(
    '/subscription/confirm',
    { method: 'POST', body: JSON.stringify({ intentId, signature }) },
    token,
  );
}

export interface ApiSnapshotMeta {
  id: string;
  size: number;
  reason: string | null;
  createdAt: number;
}

export interface ApiSnapshot extends ApiSnapshotMeta {
  data: string;
}

export interface ApiTeam {
  id: string;
  name: string;
  owner_user_id: string;
  plan: string;
  created_at: number;
  role?: 'owner' | 'admin' | 'member' | 'viewer';
}

export interface ApiTeamMember {
  team_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'member' | 'viewer';
  created_at: number;
}

export interface ApiTeamAgent {
  agentId: string;
  role: 'viewer' | 'member';
  createdAt: number;
}

export interface ApiAuditEntry {
  id: string;
  actorUserId: string;
  action: string;
  target: string | null;
  meta: Record<string, unknown> | null;
  createdAt: number;
}

export async function listSnapshots(token: string): Promise<ApiSnapshotMeta[]> {
  const res = await apiFetch<{ snapshots: ApiSnapshotMeta[] }>('/sync/snapshots', {}, token);
  return res.snapshots;
}

export async function createSnapshot(token: string, data: string, reason = 'manual'): Promise<ApiSnapshotMeta> {
  const res = await apiFetch<{ snapshot: ApiSnapshotMeta }>(
    '/sync/snapshots',
    { method: 'POST', body: JSON.stringify({ data, reason }) },
    token,
  );
  return res.snapshot;
}

export async function getSnapshot(token: string, id: string): Promise<ApiSnapshot> {
  const res = await apiFetch<{ snapshot: ApiSnapshot }>(`/sync/snapshots/${id}`, {}, token);
  return res.snapshot;
}

export async function deleteSnapshot(token: string, id: string): Promise<void> {
  await apiFetch(`/sync/snapshots/${id}`, { method: 'DELETE' }, token);
}

export async function restoreSnapshot(token: string, id: string): Promise<void> {
  await apiFetch(`/sync/restore/${id}`, { method: 'POST' }, token);
}

export async function listTeams(token: string): Promise<ApiTeam[]> {
  const res = await apiFetch<{ teams: ApiTeam[] }>('/teams', {}, token);
  return res.teams;
}

export async function createTeam(token: string, name: string): Promise<ApiTeam> {
  const res = await apiFetch<{ team: ApiTeam }>('/teams', { method: 'POST', body: JSON.stringify({ name }) }, token);
  return res.team;
}

export async function getTeam(
  token: string,
  teamId: string,
): Promise<{ team: ApiTeam; role: string; members: ApiTeamMember[] }> {
  return apiFetch(`/teams/${teamId}`, {}, token);
}

export async function addTeamMember(
  token: string,
  teamId: string,
  input: { userId?: string; wallet?: string; role: 'admin' | 'member' | 'viewer' },
): Promise<void> {
  await apiFetch(`/teams/${teamId}/members`, { method: 'POST', body: JSON.stringify(input) }, token);
}

export async function removeTeamMember(token: string, teamId: string, userId: string): Promise<void> {
  await apiFetch(`/teams/${teamId}/members/${userId}`, { method: 'DELETE' }, token);
}

export async function listTeamAgents(token: string, teamId: string): Promise<ApiTeamAgent[]> {
  const res = await apiFetch<{ agents: ApiTeamAgent[] }>(`/teams/${teamId}/agents`, {}, token);
  return res.agents;
}

export async function listTeamAudit(token: string, teamId: string): Promise<ApiAuditEntry[]> {
  const res = await apiFetch<{ audit: ApiAuditEntry[] }>(`/teams/${teamId}/audit`, {}, token);
  return res.audit;
}

export async function shareAgent(
  token: string,
  teamId: string,
  agentId: string,
  role: 'viewer' | 'member',
): Promise<void> {
  await apiFetch(`/teams/${teamId}/agents/${agentId}/share`, { method: 'POST', body: JSON.stringify({ role }) }, token);
}

export async function unshareAgent(token: string, teamId: string, agentId: string): Promise<void> {
  await apiFetch(`/teams/${teamId}/agents/${agentId}/share`, { method: 'DELETE' }, token);
}

export interface ApiEmbeddingStatus {
  configured: boolean;
  provider: string;
  model: string;
  dims: number;
}

export async function getEmbeddingStatus(): Promise<ApiEmbeddingStatus> {
  return apiFetch<ApiEmbeddingStatus>('/embeddings/status');
}

export async function reindexEmbeddings(token: string): Promise<{ updated: number; provider: string; model: string }> {
  return apiFetch('/embeddings/reindex', { method: 'POST' }, token);
}

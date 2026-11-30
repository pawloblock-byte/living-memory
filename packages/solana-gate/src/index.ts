import type { Subscription } from '@living-memory/shared-types';

export const DAY = 86_400_000;

export interface PlanConfig {
  priceUsd: number;
  trialDays: number;
  graceDays: number;
  periodDays: number;
  /** Mainnet receiver. Never rendered in the UI. */
  treasury: string;
  network: 'mainnet-beta' | 'devnet' | 'testnet';
  rpcUrl: string;
  /** Fallback SOL/USD price used only if no oracle price is supplied. */
  solUsdFallback: number;
}

/** The public product plan. The treasury address is intentionally not exported to UI components. */
export const PRO_PLAN: PlanConfig = {
  priceUsd: 19,
  trialDays: 7,
  graceDays: 3,
  periodDays: 30,
  treasury: 'HfsGkUaCxKbgvhBfJfpr3oLrdbWTrYZnuR6x2HX5fhyS',
  network: 'mainnet-beta',
  rpcUrl: 'https://api.mainnet-beta.solana.com',
  solUsdFallback: 180,
};

export type AccessState = 'trialing' | 'active' | 'grace' | 'locked';

export interface AccessDecision {
  state: AccessState;
  hasAccess: boolean;
  reason: string;
  daysLeft: number;
  msLeft: number;
}

export function createTrial(userId: string, now = Date.now(), plan: PlanConfig = PRO_PLAN): Subscription {
  return {
    userId,
    plan: 'pro',
    status: 'trialing',
    trialEndsAt: now + plan.trialDays * DAY,
    amountUsd: plan.priceUsd,
    updatedAt: now,
  };
}

export function evaluateAccess(sub: Subscription | undefined, now = Date.now(), plan: PlanConfig = PRO_PLAN): AccessDecision {
  if (!sub || sub.status === 'none') {
    return { state: 'locked', hasAccess: false, reason: 'No subscription', daysLeft: 0, msLeft: 0 };
  }
  if (sub.status === 'active') {
    const periodEnd = sub.currentPeriodEnd ?? 0;
    if (periodEnd > now) {
      const ms = periodEnd - now;
      return { state: 'active', hasAccess: true, reason: 'Paid and active', daysLeft: Math.ceil(ms / DAY), msLeft: ms };
    }
    const graceEnd = periodEnd + plan.graceDays * DAY;
    if (graceEnd > now) {
      const ms = graceEnd - now;
      return { state: 'grace', hasAccess: true, reason: `${plan.graceDays}-day grace period`, daysLeft: Math.ceil(ms / DAY), msLeft: ms };
    }
    return { state: 'locked', hasAccess: false, reason: 'Subscription period ended — renew to continue (memory is never deleted)', daysLeft: 0, msLeft: 0 };
  }
  if (sub.status === 'past_due') {
    const periodEnd = sub.currentPeriodEnd ?? sub.trialEndsAt;
    const graceEnd = periodEnd + plan.graceDays * DAY;
    if (graceEnd > now) {
      const ms = graceEnd - now;
      return { state: 'grace', hasAccess: true, reason: `${plan.graceDays}-day grace period`, daysLeft: Math.ceil(ms / DAY), msLeft: ms };
    }
    return { state: 'locked', hasAccess: false, reason: 'Payment failed — renew to continue (memory is never deleted)', daysLeft: 0, msLeft: 0 };
  }
  if (sub.status === 'trialing' && sub.trialEndsAt > now) {
    const ms = sub.trialEndsAt - now;
    return { state: 'trialing', hasAccess: true, reason: 'Free 7-day trial', daysLeft: Math.ceil(ms / DAY), msLeft: ms };
  }
  return { state: 'locked', hasAccess: false, reason: 'Trial ended — subscribe to continue (memory is never deleted)', daysLeft: 0, msLeft: 0 };
}

export function activateSubscription(
  sub: Subscription,
  payment: { signature: string; now?: number; periodDays?: number; plan?: PlanConfig },
): Subscription {
  const plan = payment.plan ?? PRO_PLAN;
  const now = payment.now ?? Date.now();
  const period = (payment.periodDays ?? plan.periodDays) * DAY;
  const base = Math.max(now, sub.currentPeriodEnd ?? 0);
  return {
    ...sub,
    status: 'active',
    currentPeriodEnd: base + period,
    nextBillingAt: base + period,
    lastPaymentSignature: payment.signature,
    updatedAt: now,
  };
}

export function markPastDue(sub: Subscription, now = Date.now()): Subscription {
  return { ...sub, status: 'past_due', updatedAt: now };
}

export function usdToLamports(usd: number, solUsd: number): number {
  if (solUsd <= 0) throw new Error('invalid SOL price');
  return Math.ceil((usd / solUsd) * 1_000_000_000);
}

export function lamportsToSol(lamports: number): number {
  return lamports / 1_000_000_000;
}

export interface VerifyPaymentInput {
  signature: string;
  expectedRecipient: string;
  minLamports: number;
  expectedSender?: string;
  rpcUrl?: string;
  network?: PlanConfig['network'];
}

export interface VerifyPaymentResult {
  ok: boolean;
  reason: string;
  lamportsReceived?: number;
  sender?: string;
  slot?: number;
}

/**
 * Verify a SOL transfer on-chain using the JSON-RPC `getTransaction` method.
 * Used by the API before activating a subscription. Never trusts client input.
 */
export async function verifySolTransfer(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
  const rpcUrl = input.rpcUrl ?? PRO_PLAN.rpcUrl;
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getTransaction',
        params: [input.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }],
      }),
    });
    const json = (await res.json()) as {
      result?: {
        slot: number;
        meta?: { err: unknown; innerInstructions?: unknown[]; preBalances: number[]; postBalances: number[] };
        transaction: { message: { accountKeys: { pubkey: string }[] } };
      };
      error?: { message: string };
    };
    if (json.error) return { ok: false, reason: json.error.message };
    if (!json.result) return { ok: false, reason: 'transaction not found or not confirmed yet' };
    if (json.result.meta?.err) return { ok: false, reason: 'transaction failed on-chain' };
    const keys = json.result.transaction.message.accountKeys;
    const idx = keys.findIndex((k) => k.pubkey === input.expectedRecipient);
    if (idx < 0) return { ok: false, reason: 'recipient not present in transaction' };
    const pre = json.result.meta?.preBalances[idx] ?? 0;
    const post = json.result.meta?.postBalances[idx] ?? 0;
    const received = post - pre;
    const sender = keys[0]?.pubkey;
    if (received < input.minLamports) return { ok: false, reason: `underpaid: received ${received} lamports, need ${input.minLamports}` };
    if (input.expectedSender && sender !== input.expectedSender) return { ok: false, reason: 'sender mismatch' };
    return { ok: true, reason: 'verified', lamportsReceived: received, sender, slot: json.result.slot };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'verification error' };
  }
}

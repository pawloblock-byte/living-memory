import type { Subscription } from '@living-memory/shared-types';
import {
  PRO_PLAN,
  activateSubscription,
  createTrial,
  evaluateAccess,
  markPastDue,
  usdToLamports,
} from '../src/index.js';

let passed = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + name);
  } else {
    console.error('  ✗ ' + name);
    throw new Error('assertion failed: ' + name);
  }
}

const now = 1_700_000_000_000;
const sub: Subscription = createTrial('user-1', now);

check('trial grants access for 7 days', evaluateAccess(sub, now + 6 * 86_400_000).hasAccess);
check('trial day counter is sane', evaluateAccess(sub, now).daysLeft === 7);
check('trial locks after 7 days', !evaluateAccess(sub, now + 8 * 86_400_000).hasAccess);

const paid = activateSubscription(sub, { signature: 'sig', now: now + 7 * 86_400_000 });
check('payment activates subscription', evaluateAccess(paid, now + 7 * 86_400_000).state === 'active');
check('active subscription expires after a period', !evaluateAccess(paid, now + 40 * 86_400_000).hasAccess);

const due = markPastDue({ ...paid, currentPeriodEnd: now }, now);
check('grace period keeps access', evaluateAccess(due, now + 2 * 86_400_000).state === 'grace');
check('grace period ends after 3 days', !evaluateAccess(due, now + 5 * 86_400_000).hasAccess);

check('plan price is within professional range', PRO_PLAN.priceUsd >= 15 && PRO_PLAN.priceUsd <= 50);
check('usd to lamports conversion', usdToLamports(19, 190) === 100_000_000);
check('treasury is a plausible mainnet address', PRO_PLAN.treasury.length >= 32);

console.log(`\n${passed} solana-gate tests passed`);

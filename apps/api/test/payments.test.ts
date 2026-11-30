import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import {
  claimPayment,
  claimPaymentIntent,
  createDriver,
  createPaymentIntentRow,
  expireStalePaymentIntents,
  getPaymentIntentRow,
  initSchema,
} from '../src/db.js';

const path = `/tmp/lm-payments-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`;
process.env.SQLITE_PATH = path;

async function main() {
  console.log('Living Memory payment intent tests');
  const db = await createDriver();
  await initSchema(db);

  const now = Date.now();
  const base = {
    id: 'intent-1',
    userId: 'sol:user-a',
    reference: 'reference-1',
    recipient: 'treasury',
    amountLamports: 100_000_000,
    amountUsd: 19,
    plan: 'pro',
    memo: 'lm:intent-1',
    createdAt: now,
    expiresAt: now + 30 * 60_000,
  };
  await createPaymentIntentRow(db, base);

  const row = await getPaymentIntentRow(db, 'intent-1', 'sol:user-a');
  assert.equal(row?.status, 'pending');
  assert.equal(Number(row?.amount_lamports), 100_000_000);

  assert.equal(await claimPaymentIntent(db, { id: 'intent-1', userId: 'sol:user-b', signature: 'sig', now }), false);
  assert.equal(await claimPaymentIntent(db, { id: 'intent-1', userId: 'sol:user-a', signature: 'sig', now }), true);
  assert.equal(await claimPaymentIntent(db, { id: 'intent-1', userId: 'sol:user-a', signature: 'sig', now }), false);

  const paid = await getPaymentIntentRow(db, 'intent-1', 'sol:user-a');
  assert.equal(paid?.status, 'paid');
  assert.equal(paid?.signature, 'sig');

  const expired = {
    ...base,
    id: 'intent-2',
    reference: 'reference-2',
    memo: 'lm:intent-2',
    expiresAt: now - 1,
  };
  await createPaymentIntentRow(db, expired);
  assert.equal(await claimPaymentIntent(db, { id: 'intent-2', userId: 'sol:user-a', signature: 'sig-2', now }), false);
  assert.equal(
    await claimPaymentIntent(db, { id: 'intent-2', userId: 'sol:user-a', signature: 'sig-2', now, graceMs: 10 * 60_000 }),
    true,
  );

  await createPaymentIntentRow(db, {
    ...base,
    id: 'intent-3',
    reference: 'reference-3',
    memo: 'lm:intent-3',
    expiresAt: now - 60 * 60_000,
  });
  await expireStalePaymentIntents(db, now);
  assert.equal((await getPaymentIntentRow(db, 'intent-3', 'sol:user-a'))?.status, 'expired');

  assert.equal(await claimPayment(db, 'signature-a', 'sol:user-a'), true);
  assert.equal(await claimPayment(db, 'signature-a', 'sol:user-a'), true);
  assert.equal(await claimPayment(db, 'signature-a', 'sol:user-b'), false);

  await db.close();
  rmSync(path, { force: true });
  rmSync(path + '-wal', { force: true });
  rmSync(path + '-shm', { force: true });
  console.log('  ✓ intent ownership, single-use claim, expiry grace and signature replay');
  console.log('\n1 payment intent test passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

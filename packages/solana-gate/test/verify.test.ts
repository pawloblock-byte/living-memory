import assert from 'node:assert/strict';
import { verifySolTransfer } from '../src/index.js';

const nowSec = Math.floor(Date.now() / 1000);

function rpc(overrides: { reference?: string; memo?: string; received?: number; sender?: string; blockTime?: number } = {}) {
  const received = overrides.received ?? 100_000_000;
  return {
    result: {
      slot: 123,
      blockTime: overrides.blockTime ?? nowSec,
      meta: {
        err: null,
        preBalances: [1_000_000_000, 100_000_000],
        postBalances: [1_000_000_000 - received, 100_000_000 + received],
      },
      transaction: {
        message: {
          accountKeys: [
            { pubkey: overrides.sender ?? 'sender-wallet' },
            { pubkey: 'treasury-wallet' },
            { pubkey: overrides.reference ?? 'reference-key' },
          ],
          instructions: [{ program: 'spl-memo', parsed: overrides.memo ?? 'lm:intent-1' }],
        },
      },
    },
  };
}

function mockFetch(payload: unknown) {
  globalThis.fetch = (async () => new Response(JSON.stringify(payload), { status: 200 })) as typeof fetch;
}

async function main() {
  console.log('Living Memory payment verification tests');

  mockFetch(rpc());
  const ok = await verifySolTransfer({
    signature: 'sig',
    expectedRecipient: 'treasury-wallet',
    minLamports: 100_000_000,
    expectedSender: 'sender-wallet',
    reference: 'reference-key',
    memoIncludes: 'lm:intent-1',
    minBlockTimeMs: Date.now() - 60 * 60_000,
    maxAgeMs: 2 * 3600_000,
  });
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(ok.lamportsReceived, 100_000_000);

  mockFetch(rpc({ reference: 'other-reference' }));
  assert.equal((await verifySolTransfer({
    signature: 'sig', expectedRecipient: 'treasury-wallet', minLamports: 1, reference: 'reference-key',
  })).ok, false);

  mockFetch(rpc({ memo: 'lm:other-intent' }));
  assert.equal((await verifySolTransfer({
    signature: 'sig', expectedRecipient: 'treasury-wallet', minLamports: 1, memoIncludes: 'lm:intent-1',
  })).ok, false);

  mockFetch(rpc({ received: 99_000_000 }));
  assert.equal((await verifySolTransfer({
    signature: 'sig', expectedRecipient: 'treasury-wallet', minLamports: 100_000_000,
  })).ok, false);

  mockFetch(rpc({ sender: 'someone-else' }));
  assert.equal((await verifySolTransfer({
    signature: 'sig', expectedRecipient: 'treasury-wallet', minLamports: 1, expectedSender: 'sender-wallet',
  })).ok, false);

  mockFetch(rpc({ blockTime: nowSec - 3 * 3600 }));
  assert.equal((await verifySolTransfer({
    signature: 'sig', expectedRecipient: 'treasury-wallet', minLamports: 1, maxAgeMs: 2 * 3600_000,
  })).ok, false);

  console.log('  ✓ reference, memo, amount, sender and age checks');
  console.log('\n6 payment verification tests passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

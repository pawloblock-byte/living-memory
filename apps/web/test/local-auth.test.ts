import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { idbGet } from '../src/lib/idb.js';
import {
  createLocalAccount,
  localAccountExists,
  normalizeEmail,
  verifyLocalAccount,
  type LocalAccount,
} from '../src/lib/localAuth.js';

let passed = 0;
async function ok(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (err) {
    console.error('  ✗ ' + name);
    throw err;
  }
}

async function main() {
  console.log('Living Memory local account tests');
  const email = `Test.${Date.now()}@Example.com`;
  const normalized = normalizeEmail(email);
  const passphrase = 'correct horse battery staple';

  await ok('creates a local account and verifies the passphrase', async () => {
    const created = await createLocalAccount(email, passphrase, 'Test Owner');
    assert.equal(created.email, normalized);
    assert.equal(created.displayName, 'Test Owner');
    assert.equal(await localAccountExists(email), true);
    const verified = await verifyLocalAccount('  ' + email.toUpperCase() + '  ', passphrase);
    assert.deepEqual(verified, { email: normalized, displayName: 'Test Owner' });
  });

  await ok('stores a salted hash, never the passphrase', async () => {
    const account = await idbGet<LocalAccount>('kv', `auth:local:${normalized}`);
    assert.ok(account, 'account record exists');
    assert.equal(account.v, 1);
    assert.ok(account.salt.length > 0);
    assert.ok(account.hash.length > 0);
    assert.ok(!JSON.stringify(account).includes(passphrase));
    const second = await createLocalAccount(`other.${Date.now()}@example.com`, passphrase);
    const other = await idbGet<LocalAccount>('kv', `auth:local:${second.email}`);
    assert.notEqual(other?.hash, account.hash, 'same passphrase must hash differently with a new salt');
  });

  await ok('rejects a wrong passphrase', async () => {
    await assert.rejects(
      () => verifyLocalAccount(email, 'wrong passphrase'),
      /LOCAL_BAD_CREDENTIALS/,
    );
  });

  await ok('rejects duplicates, missing accounts, weak passphrases and bad emails', async () => {
    await assert.rejects(() => createLocalAccount(email, passphrase), /LOCAL_EXISTS/);
    await assert.rejects(
      () => verifyLocalAccount(`missing.${Date.now()}@example.com`, passphrase),
      /LOCAL_NOT_FOUND/,
    );
    await assert.rejects(
      () => createLocalAccount(`weak.${Date.now()}@example.com`, 'short'),
      /LOCAL_WEAK_PASSPHRASE/,
    );
    await assert.rejects(
      () => createLocalAccount('not-an-email', passphrase),
      /LOCAL_BAD_EMAIL/,
    );
  });

  console.log(`\n${passed} local account tests passed`);
}

await main();

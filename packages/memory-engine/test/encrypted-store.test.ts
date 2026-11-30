import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { IndexedDbPersistence, LivingMemoryEngine, type Encryptor } from '../src/index.js';

let passed = 0;
function ok(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      passed++;
      console.log('  ✓ ' + name);
    } catch (err) {
      console.error('  ✗ ' + name);
      throw err;
    }
  })();
}

const encryptor: Encryptor = {
  async encrypt(plaintext) {
    return 'enc:' + Buffer.from(plaintext, 'utf8').toString('base64');
  },
  async decrypt(ciphertext) {
    return Buffer.from(ciphertext.slice(4), 'base64').toString('utf8');
  },
};

function rawState(dbName: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('living-memory')) db.createObjectStore('living-memory');
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('living-memory', 'readonly');
      const get = tx.objectStore('living-memory').get('state');
      get.onsuccess = () => {
        db.close();
        resolve(get.result);
      };
      get.onerror = () => {
        db.close();
        reject(get.error);
      };
    };
    req.onerror = () => reject(req.error);
  });
}

async function main() {
  console.log('Living Memory encrypted persistence tests');

  await ok('snapshot is encrypted at rest and decrypts across sessions', async () => {
    const dbName = 'lm-enc-' + Date.now();
    const store = new IndexedDbPersistence(dbName, { encryptor });
    const e1 = await new LivingMemoryEngine(store).init();
    await e1.retain({
      agentId: 'a1',
      type: 'semantic',
      network: 'world',
      content: 'TOP-SECRET-MARKER the production database is PostgreSQL.',
    });
    await e1.flush();

    const raw = await rawState(dbName);
    assert.ok(raw && typeof raw === 'object', 'raw snapshot exists');
    assert.equal(typeof (raw as { __encrypted?: unknown }).__encrypted, 'string');
    assert.ok(!JSON.stringify(raw).includes('TOP-SECRET-MARKER'), 'plaintext must not be readable in IndexedDB');

    const e2 = await new LivingMemoryEngine(new IndexedDbPersistence(dbName, { encryptor })).init();
    const hits = await e2.recall({ agentId: 'a1', query: 'production database', limit: 3 });
    assert.ok(hits.some((h) => h.memory.content.includes('TOP-SECRET-MARKER')));
  });

  await ok('legacy plaintext snapshot migrates to an encrypted envelope', async () => {
    const dbName = 'lm-mig-' + Date.now();
    const legacy = new IndexedDbPersistence(dbName);
    const e1 = await new LivingMemoryEngine(legacy).init();
    await e1.retain({ agentId: 'a2', type: 'semantic', network: 'world', content: 'legacy memory about billing.' });
    await e1.flush();

    const before = await rawState(dbName);
    assert.ok(!(before as { __encrypted?: unknown }).__encrypted, 'legacy snapshot starts as plaintext');

    const migrated = await new LivingMemoryEngine(new IndexedDbPersistence(dbName, { encryptor })).init();
    const hits = await migrated.recall({ agentId: 'a2', query: 'billing', limit: 3 });
    assert.ok(hits.some((h) => h.memory.content.includes('billing')));

    const after = await rawState(dbName);
    assert.equal(typeof (after as { __encrypted?: unknown }).__encrypted, 'string');
  });

  await ok('refuses to open an encrypted snapshot without a decryptor', async () => {
    const dbName = 'lm-lock-' + Date.now();
    const e1 = await new LivingMemoryEngine(new IndexedDbPersistence(dbName, { encryptor })).init();
    await e1.retain({ agentId: 'a3', type: 'semantic', network: 'world', content: 'locked.' });
    await e1.flush();

    await assert.rejects(
      () => new LivingMemoryEngine(new IndexedDbPersistence(dbName)).init(),
      /encrypted/i,
    );
  });

  console.log(`\n${passed} encrypted persistence tests passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

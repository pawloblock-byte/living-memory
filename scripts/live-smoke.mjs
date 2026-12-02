#!/usr/bin/env node
/**
 * End-to-end smoke test against a running API.
 *
 *   BASE_URL=https://living-memory.kad.run ORIGIN=https://pawloblock-byte.github.io \
 *     node scripts/live-smoke.mjs
 *
 * Creates a throwaway wallet account, exercises auth, agents, memory, snapshots,
 * sync, payment intents and CORS, then prints PASS/FAIL for each check.
 */
import nacl from 'tweetnacl';
import bs58 from 'bs58';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const ORIGIN = process.env.ORIGIN || 'https://pawloblock-byte.github.io';
let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failed++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function api(method, path, { token, body, headers = {} } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(payload ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: payload,
    signal: AbortSignal.timeout(30_000),
  });
  let json;
  const text = await res.text();
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}

const nonce = await api('POST', '/auth/nonce', { body: {} });
check('auth nonce', nonce.status === 200 && typeof nonce.json?.message === 'string', `${nonce.status}`);

const keypair = nacl.sign.keyPair();
const walletAddress = bs58.encode(keypair.publicKey);
const signature = bs58.encode(nacl.sign.detached(Buffer.from(nonce.json.message), keypair.secretKey));
const auth = await api('POST', '/auth/wallet', {
  body: { walletAddress, message: nonce.json.message, signature, nonce: nonce.json.nonce },
});
check('wallet auth', auth.status === 200 && !!auth.json?.token, `${auth.status} ${JSON.stringify(auth.json).slice(0, 120)}`);
const token = auth.json.token;

const me = await api('GET', '/me', { token });
check('GET /me', me.status === 200 && me.json?.user?.id, `${me.status}`);

const agentRes = await api('POST', '/agents', { token, body: { name: 'Smoke Agent' } });
check('create agent', agentRes.status === 200 && !!agentRes.json?.agent?.id, `${agentRes.status} ${JSON.stringify(agentRes.json).slice(0, 160)}`);
const agentId = agentRes.json.agent.id;

const content = `smoke ${Date.now()} distributed systems durable recall`;
const retain = await api('POST', `/agents/${agentId}/memory`, {
  token,
  body: { content, type: 'semantic', network: 'world', tags: ['smoke'], importance: 0.8 },
});
check('retain memory', retain.status === 200 && !!retain.json?.memory?.id, `${retain.status}`);

const recall = await api('GET', `/agents/${agentId}/memory?query=durable%20recall&limit=8`, { token });
check('recall memory', recall.status === 200 && Array.isArray(recall.json?.hits) && recall.json.hits.length > 0, `${recall.status}`);

const snapshot = await api('POST', '/sync/snapshots', { token, body: { reason: 'live smoke' } });
check('create snapshot', snapshot.status === 200 && !!snapshot.json?.snapshot?.id, `${snapshot.status} ${JSON.stringify(snapshot.json).slice(0, 160)}`);
const snapshotId = snapshot.json?.snapshot?.id;

const list = await api('GET', '/sync/snapshots', { token });
check('list snapshots', list.status === 200 && Array.isArray(list.json?.snapshots), `${list.status}`);

const latest = await api('GET', '/sync/snapshots/latest', { token });
check('latest snapshot', latest.status === 200 && typeof latest.json?.snapshot?.data === 'string', `${latest.status}`);

const fetched = snapshotId ? await api('GET', `/sync/snapshots/${snapshotId}`, { token }) : { status: 0 };
check('fetch snapshot', fetched.status === 200 && typeof fetched.json?.snapshot?.data === 'string', `${fetched.status}`);

const restored = snapshotId ? await api('POST', `/sync/restore/${snapshotId}`, { token }) : { status: 0 };
check('restore snapshot', restored.status === 200 && restored.json?.ok === true, `${restored.status}`);

const exportRes = await api('GET', '/sync/export', { token });
check('export user', exportRes.status === 200 && typeof exportRes.json === 'object', `${exportRes.status}`);

const deleted = snapshotId ? await api('DELETE', `/sync/snapshots/${snapshotId}`, { token }) : { status: 0 };
check('delete snapshot', deleted.status === 200 && deleted.json?.ok === true, `${deleted.status}`);

const intent = await api('POST', '/subscription/intent', { token, body: { plan: 'pro' } });
check('payment intent', intent.status === 200 && !!intent.json?.intent?.memo?.startsWith('lm:'), `${intent.status} ${JSON.stringify(intent.json).slice(0, 160)}`);

const sub = await api('GET', '/subscription', { token });
check('subscription read', sub.status === 200 && !!sub.json?.access, `${sub.status}`);

const badConfirm = intent.json?.intent?.id
  ? await api('POST', '/subscription/confirm', { token, body: { intentId: intent.json.intent.id, signature: '1111111111111111111111111111111111111111111111111111111111111111' } })
  : { status: 0 };
check('invalid payment rejected', badConfirm.status >= 400 && (badConfirm.status < 500 || badConfirm.status === 502), `${badConfirm.status}`);

const cors = await api('OPTIONS', '/health', {
  headers: {
    origin: ORIGIN,
    'access-control-request-method': 'GET',
    'access-control-request-headers': 'authorization,content-type',
  },
});
check('CORS preflight', cors.status === 204 && cors.headers.get('access-control-allow-origin') === ORIGIN, `${cors.status} ${cors.headers.get('access-control-allow-origin')}`);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;

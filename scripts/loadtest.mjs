#!/usr/bin/env node
/**
 * Living Memory load test.
 *
 *   BASE_URL=http://127.0.0.1:8787 DURATION=20 CONCURRENCY=50 node scripts/loadtest.mjs
 *
 * It creates USERS throwaway wallet accounts (one agent each), then measures health,
 * recall (read), retain (write) and snapshot-list phases. Exit code 1 if the
 * error rate is above MAX_ERROR_RATE (default 1%).
 */
import http from 'node:http';
import https from 'node:https';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { randomUUID } from 'node:crypto';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const DURATION = Number(process.env.DURATION || 15);
const CONCURRENCY = Number(process.env.CONCURRENCY || 50);
const MAX_ERROR_RATE = Number(process.env.MAX_ERROR_RATE || 0.01);
const USERS = Math.max(1, Number(process.env.USERS || 1));
const url = new URL(BASE);
const client = url.protocol === 'https:' ? https : http;
const agent = new client.Agent({ keepAlive: true, maxSockets: CONCURRENCY * 2, maxFreeSockets: 64 });

function request(method, path, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = client.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path,
        method,
        agent,
        headers: {
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          let json;
          try { json = JSON.parse(text); } catch { json = text; }
          resolve({ status: res.statusCode, json });
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error('timeout')));
    if (payload) req.write(payload);
    req.end();
  });
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function phase(name, concurrency, seconds, fn) {
  const end = Date.now() + seconds * 1000;
  const latencies = [];
  const statuses = {};
  let errors = 0;
  const started = Date.now();
  await Promise.all(
    Array.from({ length: concurrency }, async (_, worker) => {
      let i = worker;
      while (Date.now() < end) {
        const t0 = process.hrtime.bigint();
        try {
          const res = await fn(i++);
          const ms = Number(process.hrtime.bigint() - t0) / 1e6;
          latencies.push(ms);
          const key = String(res.status);
          statuses[key] = (statuses[key] || 0) + 1;
          if (res.status >= 400) errors++;
        } catch {
          errors++;
          statuses.ERR = (statuses.ERR || 0) + 1;
        }
      }
    }),
  );
  const elapsed = (Date.now() - started) / 1000;
  latencies.sort((a, b) => a - b);
  const total = latencies.length;
  const result = {
    phase: name,
    seconds: Number(elapsed.toFixed(2)),
    requests: total,
    rps: Number((total / elapsed).toFixed(1)),
    errors,
    errorRate: Number(((errors / Math.max(total, 1)) * 100).toFixed(2)),
    p50ms: Number(percentile(latencies, 50).toFixed(2)),
    p95ms: Number(percentile(latencies, 95).toFixed(2)),
    p99ms: Number(percentile(latencies, 99).toFixed(2)),
    statuses,
  };
  console.log(JSON.stringify(result));
  return result;
}

async function createSession(index) {
  const nonce = await request('POST', '/auth/nonce', { body: {} });
  if (nonce.status !== 200) throw new Error(`nonce failed: ${nonce.status} ${JSON.stringify(nonce.json)}`);
  const kp = nacl.sign.keyPair();
  const walletAddress = bs58.encode(kp.publicKey);
  const signature = bs58.encode(nacl.sign.detached(Buffer.from(nonce.json.message), kp.secretKey));
  const auth = await request('POST', '/auth/wallet', {
    body: { walletAddress, message: nonce.json.message, signature, nonce: nonce.json.nonce },
  });
  if (auth.status !== 200) throw new Error(`auth failed: ${auth.status} ${JSON.stringify(auth.json)}`);
  const token = auth.json.token;
  const created = await request('POST', '/agents', { token, body: { name: `Load Test Agent ${index}` } });
  if (created.status !== 200) throw new Error(`agent failed: ${created.status} ${JSON.stringify(created.json)}`);
  return { token, agentId: created.json.agent.id };
}

async function main() {
  const sessions = [];
  for (let i = 0; i < USERS; i++) sessions.push(await createSession(i));

  const results = [];
  results.push(await phase('health', Math.min(CONCURRENCY, 200), 5, () => request('GET', '/health')));
  results.push(
    await phase('retain', Math.min(CONCURRENCY, 50), DURATION, (i) => {
      const session = sessions[i % sessions.length];
      return request('POST', `/agents/${session.agentId}/memory`, {
        token: session.token,
        body: {
          content: `Load test memory ${i} ${randomUUID()} topic${i % 97} note${Math.random().toString(36).slice(2)} about distributed systems and durable agent recall.`,
          type: 'semantic',
          tags: ['loadtest', `w${i % 10}`],
        },
      });
    }),
  );
  results.push(
    await phase('recall', CONCURRENCY, DURATION, (i) => {
      const session = sessions[i % sessions.length];
      return request('GET', `/agents/${session.agentId}/memory?query=distributed%20postgres&limit=8`, {
        token: session.token,
      });
    }),
  );
  results.push(
    await phase('snapshots', Math.min(CONCURRENCY, 20), 5, (i) =>
      request('GET', '/sync/snapshots', { token: sessions[i % sessions.length].token }),
    ),
  );

  const failed = results.filter((r) => r.errorRate > MAX_ERROR_RATE * 100);
  console.log(JSON.stringify({ base: BASE, users: USERS, concurrency: CONCURRENCY, results, ok: failed.length === 0 }, null, 2));
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { buildServer } from '../src/index.js';
import { createDriver, getUserSnapshot, initSchema, upsertUser } from '../src/db.js';
import { signToken } from '../src/security.js';

const path = `/tmp/lm-routes-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`;
process.env.SQLITE_PATH = path;
process.env.JWT_SECRET = 'test-jwt-secret-for-routes';
process.env.MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

async function main() {
  console.log('Living Memory route + RBAC tests');
  const { app } = await buildServer();
  const db = await createDriver();
  await initSchema(db);

  const owner = await upsertUser(db, { id: 'sol:owner', walletAddress: 'owner-wallet' });
  const member = await upsertUser(db, { id: 'sol:member', walletAddress: 'member-wallet' });
  const viewer = await upsertUser(db, { id: 'sol:viewer', walletAddress: 'viewer-wallet' });
  const outsider = await upsertUser(db, { id: 'sol:outsider', walletAddress: 'outsider-wallet' });
  const auth = (user: { id: string }) => ({ authorization: `Bearer ${signToken(user.id)}` });

  const created = await app.inject({
    method: 'POST',
    url: '/agents',
    headers: auth(owner),
    payload: { name: 'Shared Agent' },
  });
  assert.equal(created.statusCode, 200);
  const agentId = created.json().agent.id as string;

  const blocked = await app.inject({ method: 'GET', url: `/agents/${agentId}`, headers: auth(member) });
  assert.equal(blocked.statusCode, 404);

  const teamRes = await app.inject({
    method: 'POST',
    url: '/teams',
    headers: auth(owner),
    payload: { name: 'Core Team' },
  });
  assert.equal(teamRes.statusCode, 200);
  const teamId = teamRes.json().team.id as string;

  for (const [user, role] of [[member, 'member'], [viewer, 'viewer']] as const) {
    const res = await app.inject({
      method: 'POST',
      url: `/teams/${teamId}/members`,
      headers: auth(owner),
      payload: { userId: user.id, role },
    });
    assert.equal(res.statusCode, 200);
  }

  const outsiderAdd = await app.inject({
    method: 'POST',
    url: `/teams/${teamId}/members`,
    headers: auth(outsider),
    payload: { userId: outsider.id, role: 'member' },
  });
  assert.equal(outsiderAdd.statusCode, 404);

  const share = await app.inject({
    method: 'POST',
    url: `/teams/${teamId}/agents/${agentId}/share`,
    headers: auth(owner),
    payload: { role: 'member' },
  });
  assert.equal(share.statusCode, 200);

  const memberRead = await app.inject({ method: 'GET', url: `/agents/${agentId}`, headers: auth(member) });
  assert.equal(memberRead.statusCode, 200);
  const memberAgents = await app.inject({ method: 'GET', url: '/agents', headers: auth(member) });
  assert.equal(memberAgents.statusCode, 200);
  assert.ok(memberAgents.json().sharedAgents.some((entry: { agent: { id: string } }) => entry.agent.id === agentId));
  const memberWrite = await app.inject({
    method: 'POST',
    url: `/agents/${agentId}/memory`,
    headers: auth(member),
    payload: { content: 'Member can write to the shared agent.' },
  });
  assert.equal(memberWrite.statusCode, 200);

  const viewerRead = await app.inject({ method: 'GET', url: `/agents/${agentId}/memory`, headers: auth(viewer) });
  assert.equal(viewerRead.statusCode, 200);
  const viewerWrite = await app.inject({
    method: 'POST',
    url: `/agents/${agentId}/memory`,
    headers: auth(viewer),
    payload: { content: 'Viewer must not write.' },
  });
  assert.equal(viewerWrite.statusCode, 403);
  const viewerMcp = await app.inject({
    method: 'POST',
    url: '/mcp',
    headers: auth(viewer),
    payload: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'living_memory_retain', arguments: { agentId, content: 'MCP viewer write' } },
    },
  });
  assert.equal(viewerMcp.statusCode, 200);
  assert.equal(viewerMcp.json().error.code, -32003);

  const outsiderRead = await app.inject({ method: 'GET', url: `/agents/${agentId}`, headers: auth(outsider) });
  assert.equal(outsiderRead.statusCode, 404);

  const snapshot = await app.inject({ method: 'POST', url: '/sync/snapshots', headers: auth(owner), payload: { reason: 'test' } });
  assert.equal(snapshot.statusCode, 200);
  const snapshotId = snapshot.json().snapshot.id as string;
  const stored = await getUserSnapshot(db, owner.id, snapshotId);
  assert.match(stored?.data ?? '', /^v1:/);
  assert.ok(!(stored?.data ?? '').includes('Shared Agent'));
  const list = await app.inject({ method: 'GET', url: '/sync/snapshots', headers: auth(owner) });
  assert.equal(list.statusCode, 200);
  assert.ok(list.json().snapshots.some((s: { id: string }) => s.id === snapshotId));
  const restore = await app.inject({ method: 'POST', url: `/sync/restore/${snapshotId}`, headers: auth(owner) });
  assert.equal(restore.statusCode, 200);
  const exportRes = await app.inject({ method: 'GET', url: '/sync/export', headers: auth(owner) });
  assert.equal(exportRes.statusCode, 200);
  assert.match(exportRes.body, /Shared Agent/);

  const embeddingStatus = await app.inject({ method: 'GET', url: '/embeddings/status' });
  assert.equal(embeddingStatus.statusCode, 200);
  assert.equal(embeddingStatus.json().configured, false);
  const embeddingCall = await app.inject({
    method: 'POST',
    url: '/embeddings',
    headers: auth(owner),
    payload: { texts: ['hello'] },
  });
  assert.equal(embeddingCall.statusCode, 503);

  const audit = await app.inject({ method: 'GET', url: `/teams/${teamId}/audit`, headers: auth(owner) });
  assert.equal(audit.statusCode, 200);
  assert.ok(audit.json().audit.length >= 3);
  const auditDenied = await app.inject({ method: 'GET', url: `/teams/${teamId}/audit`, headers: auth(member) });
  assert.equal(auditDenied.statusCode, 404);

  await app.close();
  await db.close();
  rmSync(path, { force: true });
  rmSync(path + '-wal', { force: true });
  rmSync(path + '-shm', { force: true });
  console.log('  ✓ agent share RBAC, viewer read-only, MCP write guard, snapshots, export and audit');
  console.log('\n1 route + RBAC test passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

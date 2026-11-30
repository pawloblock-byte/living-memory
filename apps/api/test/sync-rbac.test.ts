import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import {
  addTeamMember,
  createDriver,
  createTeam,
  createUserSnapshot,
  deleteUserSnapshot,
  getLatestUserSnapshot,
  getSharedAgentRole,
  getTeamMember,
  getUserSnapshot,
  initSchema,
  listAudit,
  listTeamAgents,
  listTeamMembers,
  listUserSnapshots,
  pruneUserSnapshots,
  recordAudit,
  removeTeamMember,
  roleAtLeast,
  shareAgent,
  unshareAgent,
  upsertUser,
} from '../src/db.js';

const path = `/tmp/lm-sync-rbac-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`;
process.env.SQLITE_PATH = path;

async function main() {
  console.log('Living Memory sync + RBAC tests');
  const db = await createDriver();
  await initSchema(db);

  const owner = await upsertUser(db, { id: 'user-owner', walletAddress: 'wallet-owner' });
  const admin = await upsertUser(db, { id: 'user-admin', walletAddress: 'wallet-admin' });
  const member = await upsertUser(db, { id: 'user-member', walletAddress: 'wallet-member' });
  const viewer = await upsertUser(db, { id: 'user-viewer', walletAddress: 'wallet-viewer' });
  const outsider = await upsertUser(db, { id: 'user-outsider', walletAddress: 'wallet-outsider' });

  const now = Date.now();
  const team = await createTeam(db, { id: 'team-1', name: 'Core', ownerUserId: owner.id, now });
  assert.equal(team.owner_user_id, owner.id);
  assert.equal((await getTeamMember(db, team.id, owner.id))?.role, 'owner');

  await addTeamMember(db, { teamId: team.id, userId: admin.id, role: 'admin', now });
  await addTeamMember(db, { teamId: team.id, userId: member.id, role: 'member', now });
  await addTeamMember(db, { teamId: team.id, userId: viewer.id, role: 'viewer', now });
  assert.equal((await listTeamMembers(db, team.id)).length, 4);
  assert.equal(await getTeamMember(db, team.id, outsider.id), undefined);
  assert.ok(roleAtLeast('owner', 'admin'));
  assert.ok(!roleAtLeast('member', 'admin'));
  assert.ok(!roleAtLeast(undefined, 'viewer'));

  await shareAgent(db, { agentId: 'agent-1', teamId: team.id, role: 'member', now });
  assert.equal(await getSharedAgentRole(db, member.id, 'agent-1'), 'member');
  assert.equal(await getSharedAgentRole(db, viewer.id, 'agent-1'), 'viewer');
  assert.equal(await getSharedAgentRole(db, outsider.id, 'agent-1'), undefined);
  assert.equal((await listTeamAgents(db, team.id))[0]?.agentId, 'agent-1');
  assert.equal(await unshareAgent(db, 'agent-1', team.id), true);
  assert.equal(await getSharedAgentRole(db, member.id, 'agent-1'), undefined);

  await shareAgent(db, { agentId: 'agent-1', teamId: team.id, role: 'viewer', now });
  assert.equal(await getSharedAgentRole(db, viewer.id, 'agent-1'), 'viewer');

  await recordAudit(db, {
    id: 'audit-1',
    actorUserId: owner.id,
    teamId: team.id,
    action: 'agent.share',
    target: 'agent-1',
    meta: { role: 'viewer' },
    now,
  });
  const audit = await listAudit(db, team.id);
  assert.equal(audit.length, 1);
  assert.equal(audit[0]?.action, 'agent.share');

  assert.equal(await removeTeamMember(db, team.id, owner.id), false);
  assert.equal(await removeTeamMember(db, team.id, viewer.id), true);
  assert.equal(await getTeamMember(db, team.id, viewer.id), undefined);

  const data = JSON.stringify({ agents: [{ id: 'agent-1', userId: owner.id }], memories: [] });
  await createUserSnapshot(db, { id: 'snap-1', userId: owner.id, data, size: data.length, reason: 'manual', createdAt: now });
  await createUserSnapshot(db, { id: 'snap-2', userId: owner.id, data, size: data.length, createdAt: now + 1 });
  await createUserSnapshot(db, { id: 'snap-3', userId: member.id, data, size: data.length, createdAt: now + 2 });
  assert.equal((await listUserSnapshots(db, owner.id)).length, 2);
  assert.equal((await getLatestUserSnapshot(db, owner.id))?.id, 'snap-2');
  assert.equal((await getUserSnapshot(db, owner.id, 'snap-1'))?.data, data);
  assert.equal(await getUserSnapshot(db, member.id, 'snap-1'), undefined);
  assert.equal(await deleteUserSnapshot(db, member.id, 'snap-1'), false);
  assert.equal(await deleteUserSnapshot(db, owner.id, 'snap-1'), true);
  await pruneUserSnapshots(db, owner.id, 1);
  assert.equal((await listUserSnapshots(db, owner.id)).length, 1);

  await db.close();
  rmSync(path, { force: true });
  rmSync(path + '-wal', { force: true });
  rmSync(path + '-shm', { force: true });
  console.log('  ✓ snapshots are per-user; team roles, shares, audit and owner protection work');
  console.log('\n1 sync + RBAC test passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  DatabaseBackup,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import { useApp } from '../store';
import { APP } from '../lib/config';
import { dateTime } from '../lib/format';
import {
  addTeamMember,
  createSnapshot,
  createTeam,
  deleteSnapshot,
  getEmbeddingStatus,
  getSnapshot,
  getTeam,
  listSnapshots,
  listTeamAgents,
  listTeamAudit,
  listTeams,
  loginWalletWithApi,
  reindexEmbeddings,
  removeTeamMember,
  shareAgent,
  type ApiAuditEntry,
  type ApiEmbeddingStatus,
  type ApiSnapshotMeta,
  type ApiTeam,
  type ApiTeamAgent,
  type ApiTeamMember,
} from '../lib/api';

export function CloudView() {
  const { config, engine, refresh, notify } = useApp();
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [snapshots, setSnapshots] = useState<ApiSnapshotMeta[]>([]);
  const [teams, setTeams] = useState<ApiTeam[]>([]);
  const [activeTeam, setActiveTeam] = useState<ApiTeam | null>(null);
  const [members, setMembers] = useState<ApiTeamMember[]>([]);
  const [sharedAgents, setSharedAgents] = useState<ApiTeamAgent[]>([]);
  const [audit, setAudit] = useState<ApiAuditEntry[]>([]);
  const [embedding, setEmbedding] = useState<ApiEmbeddingStatus | null>(null);
  const [teamName, setTeamName] = useState('');
  const [inviteWallet, setInviteWallet] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'viewer'>('member');
  const [shareRole, setShareRole] = useState<'member' | 'viewer'>('member');

  const walletIdentity = config?.identity.kind === 'wallet';

  const loadSnapshots = useCallback(async (auth: string) => {
    setSnapshots(await listSnapshots(auth));
  }, []);

  const loadTeams = useCallback(async (auth: string) => {
    const list = await listTeams(auth);
    setTeams(list);
    if (list[0]) setActiveTeam((current) => current ?? list[0]);
  }, []);

  const loadTeam = useCallback(async (auth: string, team: ApiTeam) => {
    const detail = await getTeam(auth, team.id);
    setMembers(detail.members);
    setSharedAgents(await listTeamAgents(auth, team.id));
    try {
      setAudit(await listTeamAudit(auth, team.id));
    } catch {
      setAudit([]);
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    void loadSnapshots(token).catch((err) => notify(err instanceof Error ? err.message : 'could not load backups', 'err'));
    void loadTeams(token).catch((err) => notify(err instanceof Error ? err.message : 'could not load teams', 'err'));
    void getEmbeddingStatus().then(setEmbedding).catch(() => setEmbedding(null));
  }, [token, loadSnapshots, loadTeams, notify]);

  useEffect(() => {
    if (!token || !activeTeam) return;
    void loadTeam(token, activeTeam).catch((err) => notify(err instanceof Error ? err.message : 'could not load team', 'err'));
  }, [token, activeTeam, loadTeam, notify]);

  const connect = async () => {
    setBusy(true);
    try {
      const session = await loginWalletWithApi();
      setToken(session.token);
      notify('Connected to cloud sync');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'wallet sign-in failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const backup = async () => {
    if (!token || !config) return;
    setBusy(true);
    try {
      await createSnapshot(token, engine.exportUser(config.userId), 'manual');
      await loadSnapshots(token);
      notify('Encrypted backup uploaded');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'backup failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const restore = async (id: string) => {
    if (!token || !config) return;
    setBusy(true);
    try {
      const snapshot = await getSnapshot(token, id);
      await engine.importUserState(snapshot.data, config.userId);
      refresh();
      notify('Memory restored from backup');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'restore failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const reindex = async () => {
    if (!token) return;
    setBusy(true);
    try {
      const result = await reindexEmbeddings(token);
      notify(`Reindexed ${result.updated} memories with ${result.provider}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'reindex failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const removeSnapshot = async (id: string) => {
    if (!token) return;
    setBusy(true);
    try {
      await deleteSnapshot(token, id);
      await loadSnapshots(token);
      notify('Backup deleted');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'delete failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const newTeam = async () => {
    if (!token || teamName.trim().length < 2) return;
    setBusy(true);
    try {
      const team = await createTeam(token, teamName.trim());
      setTeamName('');
      await loadTeams(token);
      setActiveTeam(team);
      notify('Team created');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not create team', 'err');
    } finally {
      setBusy(false);
    }
  };

  const invite = async () => {
    if (!token || !activeTeam || !inviteWallet.trim()) return;
    setBusy(true);
    try {
      await addTeamMember(token, activeTeam.id, { wallet: inviteWallet.trim(), role: inviteRole });
      setInviteWallet('');
      await loadTeam(token, activeTeam);
      notify('Member added');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not add member', 'err');
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (userId: string) => {
    if (!token || !activeTeam) return;
    setBusy(true);
    try {
      await removeTeamMember(token, activeTeam.id, userId);
      await loadTeam(token, activeTeam);
      notify('Member removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not remove member', 'err');
    } finally {
      setBusy(false);
    }
  };

  const shareCurrentAgent = async () => {
    if (!token || !activeTeam || !config) return;
    setBusy(true);
    try {
      await createSnapshot(token, engine.exportUser(config.userId), 'share');
      await shareAgent(token, activeTeam.id, config.agentId, shareRole);
      await loadTeam(token, activeTeam);
      notify('Agent shared with the team');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not share agent', 'err');
    } finally {
      setBusy(false);
    }
  };

  if (!config) return null;

  if (!APP.apiUrl) {
    return (
      <div className="stack" style={{ gap: 18 }}>
        <div className="section-title">
          <div><h1>Cloud sync</h1><p>Encrypted backups, shared memory and audit history.</p></div>
        </div>
        <div className="note warn">
          <Cloud size={16} />
          <span>This static build has no API URL. Set <code>VITE_API_URL</code> and deploy the API to enable cloud sync and teams.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div><h1>Cloud sync</h1><p>Encrypted backups, shared memory and audit history.</p></div>
        <span className="badge badge-semantic"><Cloud size={13} /> {token ? 'connected' : 'offline'}</span>
      </div>

      {!walletIdentity ? (
        <div className="note warn">
          <Wallet size={16} />
          <span>Cloud sync and teams require a Solana wallet account. Local-only accounts stay on this device.</span>
        </div>
      ) : !token ? (
        <div className="card">
          <div className="card-head"><h3>Connect this wallet</h3><Wallet size={16} className="muted" /></div>
          <p className="faint">Sign one message to authorize backups, teams and sharing. Your wallet never leaves this device.</p>
          <button className="btn btn-primary" onClick={() => void connect()} disabled={busy}>
            {busy ? <span className="spinner" /> : <Wallet size={16} />} Connect cloud
          </button>
        </div>
      ) : (
        <>
          <div className="card">
            <div className="card-head"><h3><DatabaseBackup size={16} /> Backups</h3><button className="btn btn-primary btn-sm" onClick={() => void backup()} disabled={busy}><Plus size={14} /> Backup now</button></div>
            <p className="faint tiny">Backups are encrypted at rest on the server and contain only your memory. Restore never costs extra.</p>
            {snapshots.length === 0 ? (
              <div className="note"><History size={15} /><span>No backups yet. Create one after your first session.</span></div>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {snapshots.map((snap) => (
                  <div className="row-between" key={snap.id} style={{ borderBottom: '1px solid var(--border)', paddingBottom: 8 }}>
                    <div>
                      <div>{snap.reason || 'manual'} · {(snap.size / 1024).toFixed(1)} KB</div>
                      <div className="faint tiny">{dateTime(snap.createdAt, 'en')}</div>
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <button className="icon-btn" title="Restore" onClick={() => void restore(snap.id)} disabled={busy}><RotateCcw size={15} /></button>
                      <button className="icon-btn danger" title="Delete" onClick={() => void removeSnapshot(snap.id)} disabled={busy}><Trash2 size={15} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-head"><h3><History size={16} /> Embeddings</h3><span className="faint tiny">{embedding?.configured ? `${embedding.provider} · ${embedding.model}` : 'offline hash'}</span></div>
            <p className="faint tiny">Real embeddings are optional. Reindex after changing the provider; only your memories are rewritten.</p>
            <button className="btn btn-ghost btn-sm" onClick={() => void reindex()} disabled={busy || !embedding?.configured}>
              <RefreshCw size={14} /> Reindex my memories
            </button>
          </div>

          <div className="card">
            <div className="card-head"><h3><Users size={16} /> Teams</h3><span className="faint tiny">{teams.length} joined</span></div>
            <div className="row" style={{ gap: 8, marginBottom: 12 }}>
              <input className="input grow" placeholder="New team name" value={teamName} onChange={(e) => setTeamName(e.target.value)} />
              <button className="btn btn-ghost btn-sm" onClick={() => void newTeam()} disabled={busy || teamName.trim().length < 2}><Plus size={14} /> Create</button>
            </div>
            {teams.length > 0 && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                {teams.map((team) => (
                  <button key={team.id} className={`btn btn-sm ${activeTeam?.id === team.id ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setActiveTeam(team)}>
                    {team.name} <span className="faint tiny">{team.role}</span>
                  </button>
                ))}
              </div>
            )}

            {activeTeam && (
              <div className="stack" style={{ gap: 14 }}>
                <div>
                  <div className="eyebrow">Members</div>
                  <div className="stack" style={{ gap: 6 }}>
                    {members.map((member) => (
                      <div className="row-between" key={member.user_id}>
                        <span className="clip">{member.user_id} · {member.role}</span>
                        {member.role !== 'owner' && <button className="icon-btn danger" title="Remove" onClick={() => void removeMember(member.user_id)} disabled={busy}><Trash2 size={14} /></button>}
                      </div>
                    ))}
                  </div>
                  <div className="row" style={{ gap: 8, marginTop: 8 }}>
                    <input className="input grow" placeholder="Member wallet" value={inviteWallet} onChange={(e) => setInviteWallet(e.target.value)} />
                    <select className="input" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as 'member' | 'viewer')}>
                      <option value="member">member</option>
                      <option value="viewer">viewer</option>
                    </select>
                    <button className="btn btn-ghost btn-sm" onClick={() => void invite()} disabled={busy || !inviteWallet.trim()}>Add</button>
                  </div>
                </div>

                <div>
                  <div className="eyebrow">Shared agents</div>
                  {sharedAgents.length === 0 ? <div className="faint tiny">No shared agents yet.</div> : sharedAgents.map((agent) => (
                    <div className="row-between" key={agent.agentId}><span className="clip">{agent.agentId}</span><span className="faint tiny">{agent.role}</span></div>
                  ))}
                  <div className="row" style={{ gap: 8, marginTop: 8 }}>
                    <select className="input" value={shareRole} onChange={(e) => setShareRole(e.target.value as 'member' | 'viewer')}>
                      <option value="member">member</option>
                      <option value="viewer">viewer</option>
                    </select>
                    <button className="btn btn-ghost btn-sm" onClick={() => void shareCurrentAgent()} disabled={busy}><Share2 size={14} /> Share current agent</button>
                  </div>
                  <div className="faint tiny" style={{ marginTop: 6 }}>Sharing uploads a fresh backup so the server knows this agent.</div>
                </div>

                <div>
                  <div className="eyebrow">Audit</div>
                  {audit.length === 0 ? <div className="faint tiny">Admin-only. No events visible.</div> : audit.slice(0, 8).map((entry) => (
                    <div className="row-between" key={entry.id}><span>{entry.action}</span><span className="faint tiny">{dateTime(entry.createdAt, 'en')}</span></div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

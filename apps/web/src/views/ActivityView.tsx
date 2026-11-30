import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Brain,
  CheckCircle2,
  FolderKanban,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Trash2,
  UserRound,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { Memory } from '@living-memory/shared-types';
import { NetworkBadge, TypeBadge } from '../components/Badge';
import { Empty } from '../components/Empty';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { dateTime, relTime, short } from '../lib/format';

type EventKind = 'memory' | 'project' | 'session' | 'maintenance' | 'chat' | 'account';

interface AgentEvent {
  id: string;
  kind: EventKind;
  title: string;
  detail?: string;
  ts: number;
  memory?: Memory;
  badges?: string[];
}

const KIND_LABEL: Record<EventKind, string> = {
  memory: 'Memory',
  project: 'Project',
  session: 'Session',
  maintenance: 'Maintenance',
  chat: 'Conversation',
  account: 'Account',
};

const FILTERS: { id: 'all' | EventKind; label: string }[] = [
  { id: 'all', label: 'All activity' },
  { id: 'memory', label: 'Memory' },
  { id: 'project', label: 'Projects' },
  { id: 'session', label: 'Sessions' },
  { id: 'maintenance', label: 'Maintenance' },
  { id: 'chat', label: 'Conversation' },
  { id: 'account', label: 'Account' },
];

function EventIcon({ kind }: { kind: EventKind }) {
  if (kind === 'memory') return <Brain size={16} />;
  if (kind === 'project') return <FolderKanban size={16} />;
  if (kind === 'session') return <MessageSquare size={16} />;
  if (kind === 'maintenance') return <Wrench size={16} />;
  if (kind === 'chat') return <Sparkles size={16} />;
  return <Wallet size={16} />;
}

function operationLabel(operation: string): string {
  switch (operation) {
    case 'decay': return 'Applied importance decay';
    case 'dedup': return 'Merged duplicate memories';
    case 'reflect': return 'Reflected on recent experience';
    case 'trash': return 'Moved low-value memories to trash';
    case 'purge': return 'Permanently purged old trash';
    case 'restore': return 'Restored a memory from trash';
    default: return `Ran ${operation}`;
  }
}

export function ActivityView() {
  const { t } = useI18n();
  const {
    config, stats, access, projects, sessions, logs, chatLog, allMemories,
    currentSessionId, setView, runMaintenance, reflect, notify, refresh,
  } = useApp();
  const [filter, setFilter] = useState<'all' | EventKind>('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<'maintain' | 'reflect' | null>(null);

  const events = useMemo<AgentEvent[]>(() => {
    if (!config) return [];
    const out: AgentEvent[] = [];
    const memories = allMemories({ status: 'all', limit: 500 }).items;

    for (const m of memories) {
      const trashed = m.trashStatus === 'trashed';
      const superseded = !!m.supersededBy;
      out.push({
        id: `memory-${m.id}-${trashed ? 'trash' : superseded ? 'superseded' : 'active'}`,
        kind: 'memory',
        title: trashed ? 'Moved a memory to trash' : superseded ? 'Superseded an older memory' : 'Retained a new memory',
        detail: m.content,
        ts: trashed ? (m.trashedAt ?? m.createdAt) : m.createdAt,
        memory: m,
        badges: [m.type, m.network, `${Math.round(m.importance * 100)}% importance`],
      });
    }

    for (const p of projects) {
      out.push({
        id: `project-created-${p.id}`,
        kind: 'project',
        title: 'Created a project thread',
        detail: p.name,
        ts: p.createdAt,
        badges: [p.status],
      });
      if (p.lastUpdated > p.createdAt + 1500) {
        out.push({
          id: `project-updated-${p.id}`,
          kind: 'project',
          title: 'Updated project state',
          detail: `${p.name}${p.currentState.nextStep ? ` — next: ${p.currentState.nextStep}` : ''}${p.currentState.lastTask ? ` · last: ${p.currentState.lastTask}` : ''}`,
          ts: p.lastUpdated,
          badges: [p.status],
        });
      }
    }

    for (const s of sessions) {
      out.push({
        id: `session-start-${s.id}`,
        kind: 'session',
        title: 'Started a working session',
        detail: `${s.messageCount} messages${s.modelProvider ? ` · ${s.modelProvider}` : ''}`,
        ts: s.startedAt,
        badges: s.id === currentSessionId ? ['live now'] : undefined,
      });
      if (s.endedAt) {
        out.push({
          id: `session-end-${s.id}`,
          kind: 'session',
          title: 'Ended a working session',
          detail: s.summary || `${s.messageCount} messages summarized`,
          ts: s.endedAt,
          badges: ['summary retained'],
        });
      }
    }

    for (const log of logs) {
      out.push({
        id: `log-${log.id}`,
        kind: 'maintenance',
        title: operationLabel(log.operation),
        detail: `${log.affectedCount} ${log.affectedCount === 1 ? 'memory' : 'memories'} affected${log.detail ? ` · ${log.detail}` : ''}`,
        ts: log.runAt,
        badges: [log.operation],
      });
    }

    chatLog.forEach((entry, i) => {
      out.push({
        id: `chat-${i}-${entry.ts}`,
        kind: 'chat',
        title: entry.role === 'user' ? 'You asked the agent' : 'The agent replied',
        detail: entry.text,
        ts: entry.ts,
        badges: entry.memories?.length ? [`${entry.memories.length} memories auto-retained`] : undefined,
      });
    });

    out.push({
      id: 'account-created',
      kind: 'account',
      title: 'Agent identity created',
      detail: `${config.identity.kind} identity · ${config.settings.provider} provider`,
      ts: config.createdAt,
      badges: [config.settings.model],
    });
    if (config.subscription.updatedAt > config.createdAt + 1000) {
      out.push({
        id: 'account-subscription',
        kind: 'account',
        title: 'Subscription status changed',
        detail: `${config.subscription.status} · ${config.subscription.amountUsd} USD`,
        ts: config.subscription.updatedAt,
        badges: [config.subscription.status],
      });
    }

    return out.sort((a, b) => b.ts - a.ts);
  }, [allMemories, chatLog, config, currentSessionId, logs, projects, sessions]);

  if (!config || !stats) return null;

  const counts = events.reduce<Record<string, number>>((acc, event) => {
    acc[event.kind] = (acc[event.kind] ?? 0) + 1;
    return acc;
  }, {});
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const thisWeek = events.filter((e) => e.ts >= weekAgo).length;
  const filtered = events.filter((event) => {
    if (filter !== 'all' && event.kind !== filter) return false;
    const q = query.trim().toLowerCase();
    return !q || `${event.title} ${event.detail ?? ''} ${(event.badges ?? []).join(' ')}`.toLowerCase().includes(q);
  });
  const visible = filtered.slice(0, 150);
  const latest = events[0];

  const maintain = async () => {
    setBusy('maintain');
    try {
      await runMaintenance();
      notify('Maintenance complete. Review the new entries.');
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const doReflect = async () => {
    setBusy('reflect');
    try {
      const m = await reflect();
      notify(m ? 'Reflection retained as a new memory.' : 'Not enough new experience to reflect yet.', m ? 'ok' : 'err');
    } finally {
      setBusy(null);
      refresh();
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>Agent activity</h1>
          <p>{t('activity.sub')}</p>
        </div>
        <span className="pill"><Activity size={13} /> live audit trail</span>
      </div>

      <div className="stats-grid">
        <div className="stat">
          <div className="stat-label"><Activity size={13} /> Recorded actions</div>
          <div className="stat-value">{events.length}</div>
          <div className="stat-foot">{filtered.length} match your current filter</div>
        </div>
        <div className="stat">
          <div className="stat-label"><RefreshCw size={13} /> Last 7 days</div>
          <div className="stat-value">{thisWeek}</div>
          <div className="stat-foot">{latest ? `Latest ${relTime(latest.ts, 'en')}` : 'No activity recorded yet'}</div>
        </div>
        <div className="stat">
          <div className="stat-label"><Brain size={13} /> Memory events</div>
          <div className="stat-value">{counts.memory ?? 0}</div>
          <div className="stat-foot">{stats.active} active · {stats.trashed} trashed</div>
        </div>
        <div className="stat">
          <div className="stat-label"><UserRound size={13} /> Agent state</div>
          <div className="stat-value" style={{ fontSize: 20, textTransform: 'capitalize' }}>{access?.state ?? 'locked'}</div>
          <div className="stat-foot">{config.settings.provider} · {config.settings.model}</div>
        </div>
      </div>

      <div className="activity-layout">
        <div className="card">
          <div className="card-head">
            <div>
              <h3>Everything your agent did</h3>
              <span className="faint tiny">Newest first. Includes retained memories, project changes, sessions, maintenance and conversation.</span>
            </div>
            <span className="badge badge-neutral">{visible.length} shown</span>
          </div>

          <div className="activity-tools">
            <div className="tabs" style={{ margin: 0 }}>
              {FILTERS.map((f) => (
                <button key={f.id} className={`tab ${filter === f.id ? 'on' : ''}`} onClick={() => setFilter(f.id)}>
                  {f.label}{f.id !== 'all' && counts[f.id] ? ` ${counts[f.id]}` : ''}
                </button>
              ))}
            </div>
            <input
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search activity, memory text or tags…"
              aria-label="Search agent activity"
            />
          </div>

          {visible.length === 0 ? (
            <Empty title="No matching activity" action={<button className="btn btn-ghost btn-sm" onClick={() => { setFilter('all'); setQuery(''); }}>Clear filters</button>} />
          ) : (
            <div className="activity-feed">
              {visible.map((event) => (
                <div className="activity-item" key={event.id}>
                  <div className={`activity-icon ${event.kind}`}><EventIcon kind={event.kind} /></div>
                  <div className="grow">
                    <div className="row-between wrap" style={{ gap: 8 }}>
                      <strong style={{ fontSize: 13.5 }}>{event.title}</strong>
                      <span className="faint tiny" title={dateTime(event.ts, 'en')}>{relTime(event.ts, 'en')}</span>
                    </div>
                    {event.detail && <div className="activity-detail">{event.detail}</div>}
                    <div className="row wrap" style={{ gap: 6, marginTop: 7 }}>
                      <span className={`badge activity-kind ${event.kind}`}>{KIND_LABEL[event.kind]}</span>
                      {event.memory ? (
                        <>
                          <TypeBadge type={event.memory.type} />
                          <NetworkBadge network={event.memory.network} />
                        </>
                      ) : (
                        event.badges?.map((b) => <span className="badge badge-neutral" key={b}>{b}</span>)
                      )}
                      {event.memory && event.badges?.slice(2).map((b) => <span className="badge badge-neutral" key={b}>{b}</span>)}
                    </div>
                  </div>
                  {event.kind === 'memory' && (
                    <button className="icon-btn" onClick={() => setView('memory')} title="Open memory" aria-label="Open memory">
                      <ArrowRight size={15} />
                    </button>
                  )}
                  {event.kind === 'project' && (
                    <button className="icon-btn" onClick={() => setView('projects')} title="Open projects" aria-label="Open projects">
                      <ArrowRight size={15} />
                    </button>
                  )}
                  {event.kind === 'session' && (
                    <button className="icon-btn" onClick={() => setView('sessions')} title="Open sessions" aria-label="Open sessions">
                      <ArrowRight size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {filtered.length > visible.length && (
            <div className="faint tiny" style={{ padding: '10px 0 0' }}>
              Showing the newest {visible.length} of {filtered.length} events. Use search or filters to narrow the list.
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head"><h3>Agent status</h3><CheckCircle2 size={16} className="muted" /></div>
            <div className="kv">
              <div className="kv-row"><span className="k">Agent</span><span className="v">{config.settings.agentName}</span></div>
              <div className="kv-row"><span className="k">Identity</span><span className="v mono">{short(config.identity.walletAddress || config.identity.googleSub || config.identity.localId || 'demo', 8)}</span></div>
              <div className="kv-row"><span className="k">Provider</span><span className="v">{config.settings.provider}</span></div>
              <div className="kv-row"><span className="k">Model</span><span className="v mono">{config.settings.model}</span></div>
              <div className="kv-row"><span className="k">Current session</span><span className="v">{currentSessionId ? 'live' : 'not started'}</span></div>
              <div className="kv-row"><span className="k">Last maintenance</span><span className="v">{stats.lastMaintenanceAt ? relTime(stats.lastMaintenanceAt, 'en') : 'never'}</span></div>
              <div className="kv-row"><span className="k">Latest action</span><span className="v">{latest ? relTime(latest.ts, 'en') : '—'}</span></div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Controls</h3><Wrench size={16} className="muted" /></div>
            <div className="stack" style={{ gap: 8 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => setView('memory')}><Brain size={14} /> Open memory</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setView('projects')}><FolderKanban size={14} /> Open projects</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setView('sessions')}><MessageSquare size={14} /> Open sessions</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void doReflect()} disabled={busy !== null}>
                {busy === 'reflect' ? <span className="spinner" /> : <Sparkles size={14} />} Reflect now
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => void maintain()} disabled={busy !== null}>
                {busy === 'maintain' ? <span className="spinner" /> : <Trash2 size={14} />} Run maintenance
              </button>
            </div>
          </div>

          <div className="note">
            <Brain size={15} />
            <span>Every retained memory, project update, session and maintenance pass is recorded here. Conversations appear after they happen in this browser session.</span>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Brain,
  CalendarDays,
  ChevronRight,
  FolderKanban,
  MessagesSquare,
  Plus,
  Save,
  Send,
  Sparkles,
  User,
  Wrench,
} from 'lucide-react';
import { Entity } from '../components/Entity';
import { TypeBadge, NetworkBadge } from '../components/Badge';
import { Progress } from '../components/Progress';
import { Empty } from '../components/Empty';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { relTime, short } from '../lib/format';

export function Overview() {
  const { t, lang } = useI18n();
  const {
    config, stats, projects, sessions, access, allMemories, chatLog, sendMessage, notify,
    setView, runMaintenance, reflect, retain, refresh,
  } = useApp();
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const locale = lang === 'ar' ? 'ar' : 'en';

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight, behavior: 'smooth' });
  }, [chatLog.length, thinking]);

  if (!config || !stats) return null;
  const recent = allMemories({ status: 'active', limit: 5 }).items;
  const activeProjects = projects.filter((p) => p.status === 'active');
  const nextProject = activeProjects[0];
  const lastSession = sessions.find((s) => s.endedAt) ?? sessions[0];

  const submit = async () => {
    const text = input.trim();
    if (!text || thinking) return;
    setInput('');
    setThinking(true);
    try {
      await sendMessage(text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(`${t('overview.chatError')} — ${msg}`, 'err');
    } finally {
      setThinking(false);
    }
  };

  const saveReply = async (text: string) => {
    try {
      await retain({ type: 'semantic', network: 'world', content: text, importance: 0.7, confidence: 0.8, tags: ['from-chat'] });
      notify(t('overview.memorySaved'));
    } catch (err) {
      notify(err instanceof Error ? err.message : t('toast.error'), 'err');
    }
  };

  const quick = async (kind: 'maintain' | 'reflect' | 'add') => {
    if (kind === 'add') return setView('memory');
    if (kind === 'maintain') {
      await runMaintenance();
      notify(t('maintenance.done'));
      return;
    }
    const m = await reflect();
    notify(m ? t('maintenance.reflected') : t('maintenance.nothing'), m ? 'ok' : 'err');
    refresh();
  };

  const networkBars = (['world', 'experience', 'observation', 'opinion'] as const).map((n) => ({
    n,
    v: stats.byNetwork[n],
  }));
  const maxN = Math.max(1, ...networkBars.map((b) => b.v));

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>{t('overview.greeting')}</h1>
          <p>{t('overview.sub')}</p>
        </div>
        {access && (
          <span className={`access-pill ${access.state}`}>
            <Activity size={13} />
            {access.state === 'trialing'
              ? `${t('sub.trial')} · ${access.daysLeft} ${t('sub.daysLeft')}`
              : access.state === 'active'
                ? `${t('sub.active')} · ${access.daysLeft} ${t('sub.daysLeft')}`
                : access.state === 'grace'
                  ? t('sub.grace')
                  : t('sub.locked')}
          </span>
        )}
      </div>

      <div className="stats-grid">
        <div className="stat">
          <div className="stat-label"><Brain size={13} /> {t('overview.memories')}</div>
          <div className="stat-value">{stats.active}<small>/ {stats.total}</small></div>
          <div className="stat-foot"><span className="stat-trend">{stats.pinned} {t('common.pinned')}</span> · {stats.trashed} {t('common.trash')}</div>
        </div>
        <div className="stat">
          <div className="stat-label"><FolderKanban size={13} /> {t('overview.activeProjects')}</div>
          <div className="stat-value">{activeProjects.length}</div>
          <div className="stat-foot">{nextProject?.currentState?.nextStep ? <span className="clip">{nextProject.currentState.nextStep}</span> : t('overview.noProjects')}</div>
        </div>
        <div className="stat">
          <div className="stat-label"><MessagesSquare size={13} /> {t('overview.sessions')}</div>
          <div className="stat-value">{sessions.length}</div>
          <div className="stat-foot">{lastSession ? relTime(lastSession.startedAt, locale) : t('overview.noSessions')}</div>
        </div>
        <div className="stat">
          <div className="stat-label"><CalendarDays size={13} /> {t('overview.daysAlive')}</div>
          <div className="stat-value">{stats.daysAlive}</div>
          <div className="stat-foot">{stats.lastReflectionAt ? `${t('maintenance.lastReflection')}: ${relTime(stats.lastReflectionAt, locale)}` : t('maintenance.never')}</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card chat-card card-glow">
          <div className="chat-head">
            <Entity size="xs" state={thinking ? 'thinking' : 'awake'} />
            <div className="grow">
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{config.settings.agentName}</div>
              <div className="faint tiny" style={{ textTransform: 'capitalize' }}>
                {config.settings.provider} · {config.settings.model}
              </div>
            </div>
            <span className="pill"><span className="dot" style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--teal)', boxShadow: '0 0 8px var(--teal)' }} /> live</span>
          </div>
          <div className="chat-body" ref={bodyRef}>
            {chatLog.length === 0 && !thinking && (
              <div className="chat-empty">
                <Entity size="md" state="idle" />
                <h3 style={{ fontSize: 15 }}>{t('overview.talk')}</h3>
                <p>{t('overview.placeholder')}</p>
                <div className="row wrap" style={{ justifyContent: 'center', gap: 6 }}>
                  {['What should we do next on the project?', 'Remember that I prefer short answers.', 'What do you remember about me?'].map((p) => (
                    <button key={p} className="chip" onClick={() => setInput(p)}>{p}</button>
                  ))}
                </div>
              </div>
            )}
            {chatLog.map((m, i) => (
              <div className={`msg ${m.role}`} key={i}>
                <div className="msg-avatar">{m.role === 'agent' ? <Sparkles size={14} /> : <User size={14} />}</div>
                <div className="msg-bubble">
                  {m.text}
                  {m.memories && m.memories.length > 0 && (
                    <div className="msg-memories">
                      {m.memories.map((mm, j) => <span className="msg-memory" key={j}>+ {mm.slice(0, 60)}</span>)}
                    </div>
                  )}
                  {m.role === 'agent' && (
                    <div style={{ marginTop: 8 }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => void saveReply(m.text)}>
                        <Save size={12} /> {t('overview.saveReply')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {thinking && (
              <div className="msg agent">
                <div className="msg-avatar"><Sparkles size={14} /></div>
                <div className="msg-bubble row" style={{ gap: 10 }}>
                  <span className="typing"><i /><i /><i /></span>
                  <span className="faint tiny">{t('overview.thinking')}</span>
                </div>
              </div>
            )}
          </div>
          <div className="composer">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t('overview.placeholder')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
            <button className="btn btn-primary" onClick={() => void submit()} disabled={thinking || !input.trim()} aria-label={t('overview.send')}>
              <Send size={16} />
            </button>
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head">
              <h3>{t('overview.projectTitle')}</h3>
              <button className="icon-btn" onClick={() => setView('projects')} aria-label="Open projects"><ChevronRight size={16} /></button>
            </div>
            {nextProject ? (
              <div>
                <div className="row-between" style={{ marginBottom: 8 }}>
                  <strong style={{ fontSize: 14 }}>{nextProject.name}</strong>
                  <span className="badge badge-semantic">{nextProject.status}</span>
                </div>
                {nextProject.currentState.lastTask && (
                  <div className="tiny muted" style={{ marginBottom: 6 }}>
                    {t('projects.lastTask')}: {nextProject.currentState.lastTask}
                  </div>
                )}
                <div className="note" style={{ marginTop: 8 }}>
                  <ArrowUpRight size={15} />
                  <span><strong style={{ color: 'var(--cyan)' }}>{t('overview.nextStep')}:</strong> {nextProject.currentState.nextStep ?? '—'}</span>
                </div>
                <div className="tiny faint" style={{ marginTop: 8 }}>{relTime(nextProject.lastUpdated, locale)}</div>
              </div>
            ) : (
              <Empty title={t('overview.noProjects')} action={<button className="btn btn-ghost btn-sm" onClick={() => setView('projects')}>{t('projects.new')}</button>} />
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <h3>{t('common.network')}</h3>
              <span className="faint tiny">{stats.active} {t('common.active')}</span>
            </div>
            <div className="stack" style={{ gap: 10 }}>
              {networkBars.map((b) => (
                <div className="meter-row" key={b.n}>
                  <NetworkBadge network={b.n} />
                  <Progress value={b.v / maxN} tone={b.n === 'opinion' ? 'amber' : b.n === 'experience' ? 'violet' : 'cyan'} />
                  <span className="val">{b.v}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h3>{t('overview.recent')}</h3>
              <button className="icon-btn" onClick={() => setView('memory')} aria-label="Open memory"><ChevronRight size={16} /></button>
            </div>
            <div className="stack" style={{ gap: 10 }}>
              {recent.length === 0 && <div className="faint tiny">{t('memory.empty')}</div>}
              {recent.map((m) => (
                <button
                  key={m.id}
                  className="memory-card"
                  style={{ padding: '10px 12px', textAlign: 'start' }}
                  onClick={() => setView('memory')}
                >
                  <div>
                    <div className="row wrap" style={{ gap: 5, marginBottom: 4 }}>
                      <TypeBadge type={m.type} />
                      <NetworkBadge network={m.network} />
                    </div>
                    <div className="tiny clip" style={{ color: 'var(--muted)' }}>{m.content}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>{t('overview.quick')}</h3></div>
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => setView('activity')}><Activity size={14} /> Agent activity</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void quick('add')}><Plus size={14} /> {t('overview.addMemory')}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void quick('maintain')}><Wrench size={14} /> {t('overview.maintain')}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void quick('reflect')}><Sparkles size={14} /> {t('overview.reflect')}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

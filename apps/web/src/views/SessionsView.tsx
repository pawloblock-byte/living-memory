import { useState } from 'react';
import { Clock, MessagesSquare, Play, Square } from 'lucide-react';
import type { Session } from '@living-memory/shared-types';
import { Modal } from '../components/Modal';
import { Empty } from '../components/Empty';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { dateTime, relTime } from '../lib/format';

export function SessionsView() {
  const { t, lang } = useI18n();
  const { config, engine, sessions, currentSessionId, startSession, chooseSession, refresh, notify } = useApp();
  const [ending, setEnding] = useState<Session | null>(null);
  const [summary, setSummary] = useState('');
  const locale = lang === 'ar' ? 'ar' : 'en';

  if (!config) return null;
  const open = (s: Session) => setEnding(s);

  const begin = async () => {
    await startSession();
    notify(t('sessions.started'));
  };

  const end = async () => {
    if (!ending) return;
    await engine.endSession(config.agentId, ending.id, summary.trim() || undefined);
    chooseSession(null);
    setEnding(null);
    setSummary('');
    refresh();
    notify(t('sessions.ended'));
  };

  const memoryCount = (s: Session) =>
    engine.getState().memories.filter((m) => m.agentId === config.agentId && m.sessionId === s.id).length;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>{t('sessions.title')}</h1>
          <p>{t('sessions.sub')}</p>
        </div>
        <button className="btn btn-primary" onClick={() => void begin()}><Play size={15} /> {t('sessions.start')}</button>
      </div>

      {currentSessionId && (
        <div className="note">
          <Clock size={15} />
          <span>
            <strong style={{ color: 'var(--cyan)' }}>{t('sessions.ongoing')}</strong> · {relTime(sessions.find((s) => s.id === currentSessionId)?.startedAt ?? Date.now(), locale)}
          </span>
        </div>
      )}

      {sessions.length === 0 ? (
        <div className="card"><Empty title={t('sessions.empty')} action={<button className="btn btn-ghost btn-sm" onClick={() => void begin()}>{t('sessions.start')}</button>} /></div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {sessions.map((s) => {
            const live = s.id === currentSessionId;
            return (
              <div className="session-item" key={s.id}>
                <div className={`session-dot ${live ? '' : 'ended'}`} />
                <div style={{ minWidth: 0 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{dateTime(s.startedAt, locale)}</strong>
                    {live && <span className="badge badge-semantic">{t('sessions.ongoing')}</span>}
                    {s.endedAt && <span className="badge badge-neutral">{relTime(s.endedAt, locale)}</span>}
                    {s.modelProvider && <span className="badge badge-neutral">{s.modelProvider}</span>}
                  </div>
                  <div className="session-summary">{s.summary || '—'}</div>
                  <div className="row wrap faint tiny" style={{ gap: 14, marginTop: 5 }}>
                    <span><MessagesSquare size={11} /> {s.messageCount} {t('sessions.messages')}</span>
                    <span>{memoryCount(s)} memories</span>
                  </div>
                </div>
                {!s.endedAt && (
                  <button className="btn btn-ghost btn-sm" onClick={() => open(s)}><Square size={12} /> {t('sessions.end')}</button>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={!!ending}
        onClose={() => setEnding(null)}
        title={t('sessions.end')}
        subtitle={t('sessions.sub')}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setEnding(null)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={() => void end()}><Square size={14} /> {t('sessions.end')}</button>
          </>
        }
      >
        <div className="field">
          <label>{t('sessions.summary')}</label>
          <textarea className="input" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder={t('sessions.summary')} rows={5} autoFocus />
          <span className="hint">The summary is retained as durable episodic memory so a future agent can continue.</span>
        </div>
      </Modal>
    </div>
  );
}

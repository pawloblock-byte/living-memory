import { useEffect, useState } from 'react';
import { Activity, Save, Sparkles, Trash2, Wrench } from 'lucide-react';
import type { MaintenanceConfig } from '@living-memory/shared-types';
import { Progress } from '../components/Progress';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { dateTime, relTime } from '../lib/format';

const STORAGE = 'lm-maintenance-config';

export function MaintenanceView() {
  const { t, lang } = useI18n();
  const { config, engine, stats, logs, runMaintenance, reflect, refresh, notify, setView } = useApp();
  const [policy, setPolicy] = useState<MaintenanceConfig>(engine.getConfig());
  const [busy, setBusy] = useState<'run' | 'reflect' | null>(null);
  const locale = lang === 'ar' ? 'ar' : 'en';

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<MaintenanceConfig>;
        engine.setConfig(parsed);
        setPolicy(engine.getConfig());
      }
    } catch {
      /* ignore */
    }
  }, [engine]);

  if (!config || !stats) return null;

  const savePolicy = () => {
    engine.setConfig(policy);
    try {
      localStorage.setItem(STORAGE, JSON.stringify(policy));
    } catch {
      /* ignore */
    }
    notify(t('maintenance.saved'));
  };

  const run = async () => {
    setBusy('run');
    try {
      await runMaintenance();
      notify(t('maintenance.done'));
    } finally {
      setBusy(null);
    }
  };

  const doReflect = async () => {
    setBusy('reflect');
    try {
      const m = await reflect();
      notify(m ? t('maintenance.reflected') : t('maintenance.nothing'), m ? 'ok' : 'err');
    } catch (err) {
      notify(err instanceof Error ? err.message : t('toast.error'), 'err');
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const total = stats.total || 1;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>{t('maintenance.title')}</h1>
          <p>{t('maintenance.sub')}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => void doReflect()} disabled={busy !== null}>
            {busy === 'reflect' ? <span className="spinner" /> : <Sparkles size={15} />} {t('maintenance.reflect')}
          </button>
          <button className="btn btn-primary" onClick={() => void run()} disabled={busy !== null}>
            {busy === 'run' ? <span className="spinner" /> : <Wrench size={15} />} {t('maintenance.run')}
          </button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat">
          <div className="stat-label"><Activity size={13} /> {t('maintenance.lastRun')}</div>
          <div className="stat-value" style={{ fontSize: 18 }}>{stats.lastMaintenanceAt ? relTime(stats.lastMaintenanceAt, locale) : t('common.never')}</div>
          <div className="stat-foot">{stats.lastMaintenanceAt ? dateTime(stats.lastMaintenanceAt, locale) : '—'}</div>
        </div>
        <div className="stat">
          <div className="stat-label"><Sparkles size={13} /> {t('maintenance.lastReflection')}</div>
          <div className="stat-value" style={{ fontSize: 18 }}>{stats.lastReflectionAt ? relTime(stats.lastReflectionAt, locale) : t('common.never')}</div>
          <div className="stat-foot">{stats.lastReflectionAt ? dateTime(stats.lastReflectionAt, locale) : '—'}</div>
        </div>
        <div className="stat">
          <div className="stat-label"><Trash2 size={13} /> {t('common.trash')}</div>
          <div className="stat-value">{stats.trashed}</div>
          <div className="stat-foot">{stats.superseded} {t('common.superseded')}</div>
        </div>
        <div className="stat">
          <div className="stat-label">{t('common.pinned')}</div>
          <div className="stat-value">{stats.pinned}</div>
          <div className="stat-foot">{t('maintenance.protected')}</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head"><h3>{t('maintenance.config')}</h3><button className="btn btn-ghost btn-sm" onClick={savePolicy}><Save size={13} /> {t('common.save')}</button></div>
          <div className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label>{t('maintenance.halfLife')} · {policy.decayHalfLifeDays}</label>
              <input type="range" min={1} max={180} value={policy.decayHalfLifeDays} onChange={(e) => setPolicy({ ...policy, decayHalfLifeDays: Number(e.target.value) })} />
            </div>
            <div className="row wrap" style={{ gap: 12 }}>
              <div className="field grow">
                <label>{t('maintenance.threshold')}</label>
                <input className="input" type="number" step={0.01} min={0} max={1} value={policy.purgeThreshold} onChange={(e) => setPolicy({ ...policy, purgeThreshold: Number(e.target.value) })} />
              </div>
              <div className="field grow">
                <label>{t('maintenance.retention')}</label>
                <input className="input" type="number" min={1} max={365} value={policy.trashRetentionDays} onChange={(e) => setPolicy({ ...policy, trashRetentionDays: Number(e.target.value) })} />
              </div>
            </div>
            <div className="row wrap" style={{ gap: 12 }}>
              <div className="field grow">
                <label>{t('maintenance.dedup')}</label>
                <input className="input" type="number" step={0.01} min={0.5} max={1} value={policy.dedupCosine} onChange={(e) => setPolicy({ ...policy, dedupCosine: Number(e.target.value) })} />
              </div>
              <div className="field grow">
                <label>{t('maintenance.reflectEvery')}</label>
                <input className="input" type="number" min={1} max={100} value={policy.reflectEveryN} onChange={(e) => setPolicy({ ...policy, reflectEveryN: Number(e.target.value) })} />
              </div>
            </div>
            <div className="note"><Trash2 size={15} /><span>{t('maintenance.protected')}</span></div>
            <button className="btn btn-ghost btn-sm" onClick={() => setView('memory')}>{t('common.trash')} · {stats.trashed}</button>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><h3>{t('common.type')}</h3><span className="faint tiny">{stats.active} {t('common.active')}</span></div>
          <div className="stack" style={{ gap: 11 }}>
            {(['episodic', 'semantic', 'procedural', 'feedback'] as const).map((k) => (
              <div className="meter-row" key={k}>
                <span className="badge badge-neutral">{k}</span>
                <Progress value={stats.byType[k] / total} tone={k === 'feedback' ? 'amber' : k === 'episodic' ? 'violet' : k === 'procedural' ? 'green' : 'cyan'} />
                <span className="val">{stats.byType[k]}</span>
              </div>
            ))}
          </div>
          <div className="divider" style={{ margin: '14px 0' }} />
          <div className="kv">
            <div className="kv-row"><span className="k">{t('common.active')}</span><span className="v">{stats.active}</span></div>
            <div className="kv-row"><span className="k">Total ever</span><span className="v">{stats.total}</span></div>
            <div className="kv-row"><span className="k">{t('common.superseded')}</span><span className="v">{stats.superseded}</span></div>
            <div className="kv-row"><span className="k">{t('common.pinned')}</span><span className="v">{stats.pinned}</span></div>
            <div className="kv-row"><span className="k">{t('overview.daysAlive')}</span><span className="v">{stats.daysAlive}</span></div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>{t('maintenance.logs')}</h3><span className="faint tiny">{logs.length}</span></div>
        {logs.length === 0 ? (
          <div className="faint tiny">{t('maintenance.never')}</div>
        ) : (
          <div className="scroll-area">
            <table className="log-table">
              <thead>
                <tr><th>{t('maintenance.operation')}</th><th>{t('maintenance.affected')}</th><th>{t('common.status')}</th><th>When</th></tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td><span className="log-op"><Wrench size={11} /> {l.operation}</span></td>
                    <td className="mono">{l.affectedCount}</td>
                    <td>{l.detail ?? '—'}</td>
                    <td>{relTime(l.runAt, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

import { useState } from 'react';
import {
  Check,
  ClipboardCopy,
  FolderKanban,
  Pause,
  Pencil,
  Play,
  Plus,
  Sparkles,
} from 'lucide-react';
import type { Project } from '@living-memory/shared-types';
import { Modal } from '../components/Modal';
import { Empty } from '../components/Empty';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { relTime } from '../lib/format';

interface FormState {
  id?: string;
  name: string;
  status: Project['status'];
  lastTask: string;
  nextStep: string;
  files: string;
  notes: string;
}

const EMPTY: FormState = { name: '', status: 'active', lastTask: '', nextStep: '', files: '', notes: '' };

export function ProjectsView() {
  const { t, lang } = useI18n();
  const { config, engine, projects, refresh, notify } = useApp();
  const [form, setForm] = useState<FormState | null>(null);
  const [preview, setPreview] = useState<{ id: string; text: string } | null>(null);
  const locale = lang === 'ar' ? 'ar' : 'en';

  if (!config) return null;

  const openNew = () => setForm({ ...EMPTY });
  const openEdit = (p: Project) =>
    setForm({
      id: p.id,
      name: p.name,
      status: p.status,
      lastTask: p.currentState.lastTask ?? '',
      nextStep: p.currentState.nextStep ?? '',
      files: (p.currentState.files ?? []).join(', '),
      notes: p.currentState.notes ?? '',
    });

  const save = async () => {
    if (!form || !form.name.trim()) return;
    try {
      await engine.upsertProject(config.agentId, {
        id: form.id,
        name: form.name.trim(),
        status: form.status,
        currentState: {
          lastTask: form.lastTask.trim(),
          nextStep: form.nextStep.trim(),
          files: form.files.split(',').map((s) => s.trim()).filter(Boolean),
          notes: form.notes.trim(),
        },
      });
      setForm(null);
      refresh();
      notify(t('projects.saved'));
    } catch (err) {
      notify(err instanceof Error ? err.message : t('toast.error'), 'err');
    }
  };

  const setStatus = async (p: Project, status: Project['status']) => {
    await engine.upsertProject(config.agentId, { id: p.id, name: p.name, status });
    refresh();
  };

  const buildContext = async (p: Project, copy: boolean) => {
    const text = await engine.buildContext(
      config.agentId,
      `${p.name} ${p.currentState.nextStep ?? ''} ${p.currentState.lastTask ?? ''}`,
      8,
    );
    setPreview({ id: p.id, text });
    if (copy) {
      try {
        await navigator.clipboard.writeText(text);
        notify(t('projects.copied'));
      } catch {
        notify('Context ready below — copy it manually.', 'ok');
      }
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>{t('projects.title')}</h1>
          <p>{t('projects.sub')}</p>
        </div>
        <button className="btn btn-primary" onClick={openNew}><Plus size={15} /> {t('projects.new')}</button>
      </div>

      {projects.length === 0 ? (
        <div className="card"><Empty title={t('projects.empty')} action={<button className="btn btn-ghost btn-sm" onClick={openNew}>{t('projects.new')}</button>} /></div>
      ) : (
        <div className="project-list">
          {projects.map((p) => (
            <div className="project-item" key={p.id}>
              <div className="row-between">
                <div className="row" style={{ gap: 10 }}>
                  <div className="file-icon" style={{ color: 'var(--cyan)', background: 'rgba(95,240,255,.08)', borderColor: 'rgba(95,240,255,.16)' }}>
                    <FolderKanban size={17} />
                  </div>
                  <div>
                    <h4>{p.name}</h4>
                    <div className="faint tiny">{relTime(p.lastUpdated, locale)}</div>
                  </div>
                </div>
                <span className={`badge ${p.status === 'active' ? 'badge-semantic' : p.status === 'paused' ? 'badge-feedback' : 'badge-neutral'}`}>
                  {t(p.status === 'active' ? 'projects.active' : p.status === 'paused' ? 'projects.paused' : 'projects.done')}
                </span>
              </div>

              <div className="project-state">
                <div>
                  <div className="k">{t('projects.lastTask')}</div>
                  <div className="v">{p.currentState.lastTask || '—'}</div>
                </div>
                <div>
                  <div className="k">{t('projects.next')}</div>
                  <div className="v pending">{p.currentState.nextStep || '—'}</div>
                </div>
                {p.currentState.files && p.currentState.files.length > 0 && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <div className="k">{t('projects.files')}</div>
                    <div className="v mono" style={{ fontSize: 11 }}>{p.currentState.files.join(' · ')}</div>
                  </div>
                )}
                {p.currentState.notes && (
                  <div style={{ gridColumn: '1 / -1' }}>
                    <div className="k">{t('projects.notes')}</div>
                    <div className="v">{p.currentState.notes}</div>
                  </div>
                )}
              </div>

              <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                <button className="btn btn-ghost btn-sm" onClick={() => openEdit(p)}><Pencil size={13} /> {t('common.edit')}</button>
                <button className="btn btn-ghost btn-sm" onClick={() => void buildContext(p, true)}><ClipboardCopy size={13} /> {t('projects.copyContext')}</button>
                {p.status === 'active' ? (
                  <button className="btn btn-ghost btn-sm" onClick={() => void setStatus(p, 'paused')}><Pause size={13} /> {t('projects.paused')}</button>
                ) : (
                  <button className="btn btn-ghost btn-sm" onClick={() => void setStatus(p, 'active')}><Play size={13} /> {t('projects.active')}</button>
                )}
                {p.status !== 'done' && (
                  <button className="btn btn-ghost btn-sm" onClick={() => void setStatus(p, 'done')}><Check size={13} /> {t('projects.done')}</button>
                )}
              </div>

              {preview?.id === p.id && (
                <div style={{ marginTop: 12 }}>
                  <div className="row-between" style={{ marginBottom: 6 }}>
                    <span className="faint tiny"><Sparkles size={11} /> {t('overview.context')}</span>
                    <button className="icon-btn" onClick={() => setPreview(null)}>×</button>
                  </div>
                  <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0, padding: 14, borderRadius: 11, border: '1px solid var(--stroke)', background: 'rgba(4,8,13,.7)', fontSize: 11.5, lineHeight: 1.6, maxHeight: 300, overflow: 'auto' }}>{preview.text}</pre>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? t('common.edit') : t('projects.new')}
        subtitle={t('projects.sub')}
        wide
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setForm(null)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={() => void save()} disabled={!form?.name.trim()}><Check size={15} /> {t('projects.save')}</button>
          </>
        }
      >
        {form && (
          <div className="stack" style={{ gap: 14 }}>
            <div className="row wrap" style={{ gap: 12 }}>
              <div className="field grow">
                <label>{t('projects.name')}</label>
                <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
              </div>
              <div className="field" style={{ width: 140 }}>
                <label>{t('common.status')}</label>
                <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Project['status'] })}>
                  <option value="active">{t('projects.active')}</option>
                  <option value="paused">{t('projects.paused')}</option>
                  <option value="done">{t('projects.done')}</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label>{t('projects.lastTask')}</label>
              <input className="input" value={form.lastTask} onChange={(e) => setForm({ ...form, lastTask: e.target.value })} />
            </div>
            <div className="field">
              <label>{t('projects.next')}</label>
              <input className="input" value={form.nextStep} onChange={(e) => setForm({ ...form, nextStep: e.target.value })} placeholder={t('overview.nextStep')} />
            </div>
            <div className="field">
              <label>{t('projects.files')} <span className="faint">({t('memory.tagsHint')})</span></label>
              <input className="input" value={form.files} onChange={(e) => setForm({ ...form, files: e.target.value })} placeholder="src/app.tsx, README.md" />
            </div>
            <div className="field">
              <label>{t('projects.notes')}</label>
              <textarea className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

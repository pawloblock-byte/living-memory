import { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Fingerprint,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { Memory, MemoryNetwork, MemoryType } from '@living-memory/shared-types';
import { TypeBadge, NetworkBadge } from '../components/Badge';
import { Progress } from '../components/Progress';
import { Modal } from '../components/Modal';
import { Empty } from '../components/Empty';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { dateTime, relTime } from '../lib/format';

type Status = 'active' | 'trash' | 'superseded' | 'all';

interface FormState {
  type: MemoryType;
  network: MemoryNetwork;
  content: string;
  importance: number;
  confidence: number;
  tags: string;
  subject: string;
  pinned: boolean;
  supersedes?: string;
}

const EMPTY_FORM: FormState = {
  type: 'semantic',
  network: 'world',
  content: '',
  importance: 0.6,
  confidence: 0.8,
  tags: '',
  subject: '',
  pinned: false,
};

const TYPES: MemoryType[] = ['episodic', 'semantic', 'procedural', 'feedback'];
const NETWORKS: MemoryNetwork[] = ['world', 'experience', 'observation', 'opinion'];

export function MemoryView() {
  const { t, lang } = useI18n();
  const { config, engine, allMemories, refresh, notify } = useApp();
  const [q, setQ] = useState('');
  const [type, setType] = useState<MemoryType | 'all'>('all');
  const [network, setNetwork] = useState<MemoryNetwork | 'all'>('all');
  const [status, setStatus] = useState<Status>('active');
  const [form, setForm] = useState<FormState | null>(null);
  const [detail, setDetail] = useState<Memory | null>(null);
  const [correction, setCorrection] = useState(false);
  const locale = lang === 'ar' ? 'ar' : 'en';

  const links = useMemo(
    () => (detail && config ? engine.getLinks(config.agentId, detail.id) : []),
    [detail, engine, config?.agentId],
  );

  if (!config) return null;

  const { items, total } = allMemories({ type, network, status, q, limit: 200 });
  const current = detail ? engine.getMemory(config.agentId, detail.id) : undefined;

  const openNew = () => {
    setCorrection(false);
    setForm({ ...EMPTY_FORM });
  };

  const openCorrection = (m: Memory) => {
    setCorrection(true);
    setForm({
      type: m.type,
      network: m.network,
      content: '',
      importance: m.importance,
      confidence: m.confidence,
      tags: m.tags.join(', '),
      subject: (m.metadata?.subject as string) ?? '',
      pinned: m.pinned,
      supersedes: m.id,
    });
    setDetail(null);
  };

  const save = async () => {
    if (!form || !form.content.trim()) return;
    try {
      const res = await engine.retain({
        agentId: config.agentId,
        type: form.type,
        network: form.network,
        content: form.content.trim(),
        importance: form.importance,
        confidence: form.confidence,
        tags: form.tags.split(',').map((s) => s.trim()).filter(Boolean),
        subject: form.subject.trim() || undefined,
        pinned: form.pinned,
        supersedes: form.supersedes,
      });
      notify(
        res.action === 'superseded'
          ? 'Memory superseded — the old belief is kept in history'
          : res.action === 'merged'
            ? 'Merged into a near-identical memory'
            : t('memory.saved'),
      );
      setForm(null);
      setCorrection(false);
      refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('toast.error'), 'err');
    }
  };

  const act = async (fn: () => Promise<unknown>, message: string) => {
    try {
      await fn();
      notify(message);
      refresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('toast.error'), 'err');
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>{t('memory.title')}</h1>
          <p>{t('memory.sub')}</p>
        </div>
        <button className="btn btn-primary" onClick={openNew}><Plus size={15} /> {t('memory.add')}</button>
      </div>

      <div className="memory-toolbar">
        <div className="row grow" style={{ position: 'relative', maxWidth: 320 }}>
          <Search size={15} style={{ position: 'absolute', insetInlineStart: 12, color: 'var(--faint)' }} />
          <input className="input" style={{ paddingInlineStart: 36 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('memory.search')} />
        </div>
        <select className="input" style={{ maxWidth: 160 }} value={type} onChange={(e) => setType(e.target.value as MemoryType | 'all')}>
          <option value="all">{t('common.type')}: {t('common.all')}</option>
          {TYPES.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <select className="input" style={{ maxWidth: 170 }} value={network} onChange={(e) => setNetwork(e.target.value as MemoryNetwork | 'all')}>
          <option value="all">{t('common.network')}: {t('common.all')}</option>
          {NETWORKS.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
        <div className="segmented">
          {(['active', 'trash', 'superseded', 'all'] as Status[]).map((s) => (
            <button key={s} className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>
              {t(s === 'active' ? 'common.active' : s === 'trash' ? 'common.trash' : s === 'superseded' ? 'common.superseded' : 'common.all')}
            </button>
          ))}
        </div>
        <span className="faint tiny right">{t('memory.showing')} {items.length} / {total}</span>
      </div>

      {items.length === 0 ? (
        <div className="card"><Empty title={t('memory.empty')} action={<button className="btn btn-ghost btn-sm" onClick={openNew}><Plus size={14} /> {t('memory.add')}</button>} /></div>
      ) : (
        <div className="memory-list">
          {items.map((m) => (
            <div key={m.id} className={`memory-card ${m.trashStatus === 'trashed' ? 'is-trash' : ''} ${m.supersededBy ? 'is-superseded' : ''}`}>
              <div style={{ minWidth: 0 }}>
                <button
                  className="memory-top"
                  style={{ background: 'none', border: 'none', padding: 0, textAlign: 'start', cursor: 'pointer' }}
                  onClick={() => setDetail(m)}
                >
                  <TypeBadge type={m.type} />
                  <NetworkBadge network={m.network} />
                  {m.pinned && <span className="badge badge-pinned"><Pin size={10} /> {t('common.pinned')}</span>}
                  {m.trashStatus === 'trashed' && <span className="badge badge-trash">{m.trashReason ?? 'trash'}</span>}
                  {m.supersededBy && <span className="badge badge-neutral">{t('common.superseded')}</span>}
                </button>
                <div className="memory-content" style={{ marginTop: 6 }}>{m.content}</div>
                <div className="memory-meta">
                  <span className="meter">{t('common.importance')} <Progress value={m.importance} /><span className="mono">{m.importance.toFixed(2)}</span></span>
                  <span className="meter">{t('common.confidence')} <Progress value={m.confidence} tone="violet" /><span className="mono">{m.confidence.toFixed(2)}</span></span>
                  <span>{relTime(m.createdAt, locale)}</span>
                  <span>{m.accessCount} recalls</span>
                </div>
                {m.tags.length > 0 && (
                  <div className="memory-tags">
                    {m.tags.map((tag) => <span className="memory-tag" key={tag}>#{tag}</span>)}
                  </div>
                )}
              </div>
              <div className="memory-actions">
                <button className="icon-btn" title={m.pinned ? t('common.unpin') : t('common.pin')} onClick={() => void act(() => engine.pin(config.agentId, m.id, !m.pinned), t('settings.saved'))}>
                  {m.pinned ? <PinOff size={15} /> : <Pin size={15} />}
                </button>
                <button className="icon-btn" title={t('memory.correct')} onClick={() => openCorrection(m)}>
                  <Pencil size={15} />
                </button>
                {m.trashStatus === 'trashed' ? (
                  <>
                    <button className="icon-btn" title={t('common.restore')} onClick={() => void act(() => engine.restoreMemory(config.agentId, m.id), t('memory.restored'))}>
                      <RotateCcw size={15} />
                    </button>
                    <button className="icon-btn danger" title={t('common.delete')} onClick={() => void act(() => engine.purgeMemory(config.agentId, m.id), t('memory.deleted'))}>
                      <X size={15} />
                    </button>
                  </>
                ) : (
                  <button className="icon-btn danger" title={t('common.trash')} onClick={() => void act(() => engine.trashMemory(config.agentId, m.id), t('memory.trashed'))}>
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={!!form}
        onClose={() => { setForm(null); setCorrection(false); }}
        title={correction ? t('memory.correct') : t('memory.add')}
        subtitle={correction ? t('memory.correction') : t('memory.sub')}
        wide
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => { setForm(null); setCorrection(false); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={() => void save()} disabled={!form?.content.trim()}><Check size={15} /> {t('common.save')}</button>
          </>
        }
      >
        {form && (
          <div className="stack" style={{ gap: 14 }}>
            <div className="row wrap" style={{ gap: 12 }}>
              <div className="field grow">
                <label>{t('common.type')}</label>
                <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as MemoryType })}>
                  {TYPES.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </div>
              <div className="field grow">
                <label>{t('common.network')}</label>
                <select className="input" value={form.network} onChange={(e) => setForm({ ...form, network: e.target.value as MemoryNetwork })}>
                  {NETWORKS.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </div>
            </div>
            <div className="field">
              <label>{t('memory.content')}</label>
              <textarea className="input" value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} autoFocus placeholder={t('memory.content')} />
            </div>
            <div className="row wrap" style={{ gap: 16 }}>
              <div className="field grow">
                <label>{t('common.importance')} · {form.importance.toFixed(2)}</label>
                <input type="range" min={0} max={1} step={0.01} value={form.importance} onChange={(e) => setForm({ ...form, importance: Number(e.target.value) })} />
                <span className="hint">{t('memory.importanceHint')}</span>
              </div>
              <div className="field grow">
                <label>{t('common.confidence')} · {form.confidence.toFixed(2)}</label>
                <input type="range" min={0} max={1} step={0.01} value={form.confidence} onChange={(e) => setForm({ ...form, confidence: Number(e.target.value) })} />
                <span className="hint">{t('memory.confidenceHint')}</span>
              </div>
            </div>
            <div className="row wrap" style={{ gap: 12 }}>
              <div className="field grow">
                <label>{t('common.tags')}</label>
                <input className="input" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder={t('memory.tagsHint')} />
              </div>
              <div className="field grow">
                <label>{t('memory.subject')}</label>
                <input className="input" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder={t('memory.subjectHint')} />
              </div>
            </div>
            <label className="switch">
              <input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} />
              <span className="track" />
              <span>{t('memory.pin')}</span>
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={!!detail}
        onClose={() => setDetail(null)}
        title={t('memory.title')}
        subtitle={detail ? dateTime(detail.createdAt, locale) : ''}
        wide
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setDetail(null)}>{t('common.close')}</button>
            {current && <button className="btn btn-primary" onClick={() => openCorrection(current)}><ArrowLeftRight size={15} /> {t('memory.correct')}</button>}
          </>
        }
      >
        {current && (
          <div className="stack" style={{ gap: 14 }}>
            <div className="row wrap" style={{ gap: 6 }}>
              <TypeBadge type={current.type} />
              <NetworkBadge network={current.network} />
              {current.pinned && <span className="badge badge-pinned">{t('common.pinned')}</span>}
            </div>
            <div className="memory-content" style={{ fontSize: 14.5 }}>{current.content}</div>
            <div className="divider" />
            <div className="kv">
              <div className="kv-row"><span className="k">{t('common.importance')}</span><span className="v mono">{current.importance.toFixed(3)}</span></div>
              <div className="kv-row"><span className="k">{t('common.confidence')}</span><span className="v mono">{current.confidence.toFixed(3)}</span></div>
              <div className="kv-row"><span className="k">{t('common.created')}</span><span className="v">{dateTime(current.createdAt, locale)}</span></div>
              <div className="kv-row"><span className="k">{t('common.lastAccessed')}</span><span className="v">{dateTime(current.lastAccessed, locale)}</span></div>
              <div className="kv-row"><span className="k">Recalls</span><span className="v mono">{current.accessCount}</span></div>
              <div className="kv-row"><span className="k">{t('common.tags')}</span><span className="v">{current.tags.join(', ') || '—'}</span></div>
            </div>
            {current.supersededBy && (
              <div className="note warn">
                <Fingerprint size={15} />
                <span>
                  {t('memory.supersededBy')}: {engine.getMemory(config.agentId, current.supersededBy)?.content ?? current.supersededBy}
                </span>
              </div>
            )}
            {links.length > 0 && (
              <div>
                <div className="faint tiny" style={{ marginBottom: 6 }}>{t('memory.links')}</div>
                <div className="stack" style={{ gap: 6 }}>
                  {links.map((l) => {
                    const otherId = l.sourceId === current.id ? l.targetId : l.sourceId;
                    const other = engine.getMemory(config.agentId, otherId);
                    return (
                      <div className="kv-row" key={l.id}>
                        <span className="badge badge-neutral">{l.relation}</span>
                        <span className="v tiny clip" style={{ maxWidth: 380 }}>{other?.content ?? otherId}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

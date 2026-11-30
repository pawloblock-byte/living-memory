import { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Cpu,
  Download,
  FileText,
  Github,
  KeyRound,
  LogOut,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { PROVIDERS, type ProviderId } from '@living-memory/llm-adapters';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { APP } from '../lib/config';
import { short } from '../lib/format';

export function SettingsView() {
  const { t } = useI18n();
  const { config, saveSettings, removeApiKey, exportMemory, importMemory, resetAgent, logout, notify, setView } = useApp();
  const [provider, setProvider] = useState<ProviderId>(config?.settings.provider ?? 'mock');
  const [model, setModel] = useState(config?.settings.model ?? '');
  const [baseUrl, setBaseUrl] = useState(config?.settings.baseUrl ?? '');
  const [agentName, setAgentName] = useState(config?.settings.agentName ?? '');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [resetText, setResetText] = useState('');
  const [busy, setBusy] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  if (!config) return null;
  const info = PROVIDERS.find((p) => p.id === provider)!;

  const save = async () => {
    setBusy(true);
    try {
      await saveSettings({ provider, model: model || info.defaultModel, baseUrl: baseUrl.trim() || undefined, agentName: agentName.trim() || 'Living Agent' }, apiKey.trim() || undefined);
      setApiKey('');
      notify(t('settings.saved'));
    } catch (err) {
      notify(err instanceof Error ? err.message : t('toast.error'), 'err');
    } finally {
      setBusy(false);
    }
  };

  const doExport = () => {
    const blob = new Blob([exportMemory()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `living-memory-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Memory exported.');
  };

  const doImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      await importMemory(text);
      notify(t('settings.imported'));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Invalid memory file', 'err');
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>{t('settings.title')}</h1>
          <p>{t('settings.sub')}</p>
        </div>
        <span className="pill"><ShieldCheck size={13} /> local-first</span>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head"><h3>{t('settings.model')}</h3></div>
          <div className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label>{t('onboarding.agentName')}</label>
              <input className="input" value={agentName} onChange={(e) => setAgentName(e.target.value)} />
            </div>
            <div className="field">
              <label>{t('onboarding.provider')}</label>
              <select
                className="input"
                value={provider}
                onChange={(e) => {
                  const id = e.target.value as ProviderId;
                  setProvider(id);
                  setModel(PROVIDERS.find((p) => p.id === id)?.defaultModel ?? '');
                }}
              >
                {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </div>
            {provider === 'local' && (
              <div className="field">
                <label>{t('onboarding.baseUrl')}</label>
                <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://localhost:11434/v1" />
              </div>
            )}
            <div className="field">
              <label>{t('onboarding.modelId')}</label>
              <input className="input" value={model} onChange={(e) => setModel(e.target.value)} placeholder={info.defaultModel} />
            </div>
            <div className="field">
              <label>{t('onboarding.apiKey')}</label>
              {config.settings.encryptedKey && <span className="verified"><KeyRound size={12} /> {t('settings.apiKeyStored')}</span>}
              <div className="row" style={{ gap: 8 }}>
                <input className="input" type={showKey ? 'text' : 'password'} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={config.settings.encryptedKey ? '••••••••••••' : 'sk-…'} autoComplete="off" />
                <button className="btn btn-ghost btn-sm" onClick={() => setShowKey((v) => !v)}>{showKey ? 'Hide' : 'Show'}</button>
              </div>
              <span className="hint">{t('onboarding.apiKeyHint')}</span>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>
                {busy ? <span className="spinner" /> : <Save size={15} />} {t('common.save')}
              </button>
              {config.settings.encryptedKey && (
                <button className="btn btn-danger btn-sm" onClick={() => void removeApiKey().then(() => notify(t('settings.keyRemoved')))}>
                  <KeyRound size={14} /> {t('settings.removeKey')}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head"><h3>Help & documentation</h3><BookOpen size={16} className="muted" /></div>
            <p className="muted tiny" style={{ marginBottom: 12 }}>
              Step-by-step setup, troubleshooting and the full product whitepaper. The interface is English-only.
            </p>
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => setView('guide')}><BookOpen size={14} /> User guide</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setView('whitepaper')}><FileText size={14} /> Whitepaper</button>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>{t('settings.exportMemory')}</h3></div>
            <p className="muted tiny" style={{ marginBottom: 12 }}>{t('settings.exportNote')}</p>
            <div className="row wrap" style={{ gap: 8 }}>
              <button className="btn btn-ghost btn-sm" onClick={doExport}><Download size={14} /> {t('common.export')}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => importRef.current?.click()}><Upload size={14} /> {t('common.import')}</button>
              <input ref={importRef} type="file" accept="application/json" hidden onChange={(e) => void doImport(e.target.files?.[0])} />
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>{t('settings.about')}</h3><Cpu size={16} className="muted" /></div>
            <div className="kv">
              <div className="kv-row"><span className="k">Version</span><span className="v mono">{APP.version} · {APP.build.slice(0, 7)}</span></div>
              <div className="kv-row"><span className="k">License</span><span className="v">{APP.license}</span></div>
              <div className="kv-row"><span className="k">Identity</span><span className="v mono">{short(config.identity.walletAddress || config.identity.googleSub || 'demo')}</span></div>
              <div className="kv-row"><span className="k">Agent</span><span className="v mono">{short(config.agentId, 6)}</span></div>
            </div>
            <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
              <a className="btn btn-ghost btn-sm" href={APP.repo} target="_blank" rel="noreferrer"><Github size={14} /> GitHub</a>
              <button className="btn btn-ghost btn-sm" onClick={() => void logout()}><LogOut size={14} /> {t('settings.logout')}</button>
            </div>
          </div>
        </div>
      </div>

      <div className="card" style={{ borderColor: 'rgba(251,113,133,.18)' }}>
        <div className="card-head"><h3 style={{ color: 'var(--red)' }}>{t('settings.danger')}</h3><AlertTriangle size={16} color="var(--red)" /></div>
        <p className="muted tiny" style={{ marginBottom: 12 }}>{t('settings.resetNote')}</p>
        <div className="row wrap" style={{ gap: 8 }}>
          <input className="input" style={{ maxWidth: 220 }} value={resetText} onChange={(e) => setResetText(e.target.value)} placeholder={t('settings.resetConfirm')} />
          <button
            className="btn btn-danger"
            disabled={resetText.trim() !== 'RESET'}
            onClick={() => {
              void resetAgent();
              setResetText('');
              notify(t('settings.reset'));
            }}
          >
            <Trash2 size={15} /> {t('settings.reset')}
          </button>
        </div>
      </div>
    </div>
  );
}

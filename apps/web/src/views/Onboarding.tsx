import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Brain, Check, Cpu, FolderLock, KeyRound, Sparkles, Upload, Wallet } from 'lucide-react';
import { PROVIDERS, type ProviderId } from '@living-memory/llm-adapters';
import { Entity } from '../components/Entity';
import { useI18n } from '../i18n';
import { useApp, type AppSettings } from '../store';
import { encryptString } from '../lib/crypto';
import { addFileToVault } from '../lib/vault';
import { bytes, short } from '../lib/format';

export function Onboarding() {
  const { t } = useI18n();
  const { pending, completeOnboarding, cancelOnboarding, notify } = useApp();
  const [step, setStep] = useState(0);
  const [provider, setProvider] = useState<ProviderId>('mock');
  const [model, setModel] = useState('simulated-living-agent');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [agentName, setAgentName] = useState('Living Agent');
  const [seed, setSeed] = useState(pending?.kind !== 'wallet');
  const [files, setFiles] = useState<{ name: string; size: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const providerInfo = useMemo(() => PROVIDERS.find((p) => p.id === provider)!, [provider]);
  const needsKey = provider !== 'mock' && provider !== 'local';

  const pickProvider = (id: ProviderId) => {
    setProvider(id);
    const p = PROVIDERS.find((x) => x.id === id)!;
    setModel(p.defaultModel);
  };

  const onFiles = async (list: FileList | null) => {
    if (!list) return;
    for (const f of Array.from(list)) {
      try {
        await addFileToVault(f);
        setFiles((prev) => [...prev, { name: f.name, size: f.size }]);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not add file', 'err');
      }
    }
  };

  const finish = async () => {
    setBusy(true);
    try {
      let encryptedKey;
      if (apiKey.trim()) encryptedKey = await encryptString(apiKey.trim());
      const settings: AppSettings = {
        provider,
        model: model || providerInfo.defaultModel,
        baseUrl: baseUrl.trim() || undefined,
        agentName: agentName.trim() || 'Living Agent',
        encryptedKey,
      };
      await completeOnboarding(settings, seed);
    } catch (err) {
      notify(err instanceof Error ? err.message : t('toast.error'), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="onboarding">
      <div className="onboard-card">
        <div className="onboard-head">
          <Entity size="sm" state="awake" />
          <div className="grow">
            <h1 className="onboard-title">{t('onboarding.welcome')}</h1>
            <p className="onboard-sub">{t('onboarding.chooseIdentity')}</p>
            <div className="verified" style={{ marginTop: 6 }}>
              {pending?.kind === 'wallet' ? <Wallet size={13} /> : pending?.kind === 'google' ? <Sparkles size={13} /> : <Check size={13} />}
              {pending?.kind === 'wallet'
                ? `${t('onboarding.walletVerified')} · ${short(pending.walletAddress, 5)}`
                : pending?.kind === 'google'
                  ? `${t('onboarding.googleConnected')} · ${pending.displayName ?? ''}`
                  : pending?.displayName ?? 'Guest Explorer'}
            </div>
          </div>
        </div>
        <div className="onboard-body">
          <div className="steps">
            {[0, 1, 2].map((i) => (
              <div key={i} className={`step-dot ${i <= step ? 'on' : ''}`} />
            ))}
          </div>

          {step === 0 && (
            <div className="stack" style={{ gap: 16 }}>
              <div>
                <h3 style={{ fontSize: 15 }}>1 · {t('onboarding.model')}</h3>
                <p className="muted tiny" style={{ marginTop: 3 }}>{t('onboarding.secureKey')}</p>
              </div>
              <div className="field">
                <label>{t('onboarding.agentName')}</label>
                <input className="input" value={agentName} onChange={(e) => setAgentName(e.target.value)} placeholder="Living Agent" />
              </div>
              <div className="field">
                <label>{t('onboarding.provider')}</label>
                <div className="grid-auto" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))' }}>
                  {PROVIDERS.map((p) => (
                    <button
                      key={p.id}
                      className={`identity-option ${provider === p.id ? 'on' : ''}`}
                      onClick={() => pickProvider(p.id)}
                    >
                      <div className="io-icon">{p.id === 'mock' ? <Sparkles size={16} /> : p.id === 'local' ? <Cpu size={16} /> : <Brain size={16} />}</div>
                      <strong>{p.label}</strong>
                      <span>{p.needsKey ? t('onboarding.apiKey') : t('common.optional')}</span>
                    </button>
                  ))}
                </div>
              </div>
              {provider === 'local' && (
                <div className="field">
                  <label>{t('onboarding.baseUrl')}</label>
                  <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="http://localhost:11434/v1" />
                </div>
              )}
              <div className="field">
                <label>{t('onboarding.modelId')}</label>
                <input className="input" value={model} onChange={(e) => setModel(e.target.value)} placeholder={providerInfo.defaultModel} />
              </div>
              {needsKey && (
                <div className="field">
                  <label>{t('onboarding.apiKey')} <span className="faint">({t('common.optional')})</span></label>
                  <div className="row" style={{ gap: 8 }}>
                    <input
                      className="input"
                      type={showKey ? 'text' : 'password'}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="sk-…"
                      autoComplete="off"
                    />
                    <button className="btn btn-ghost btn-sm" onClick={() => setShowKey((v) => !v)}>{showKey ? 'Hide' : 'Show'}</button>
                  </div>
                  <span className="hint"><KeyRound size={11} style={{ verticalAlign: -1 }} /> {t('onboarding.apiKeyHint')}</span>
                </div>
              )}
              <label className="switch">
                <input type="checkbox" checked={seed} onChange={(e) => setSeed(e.target.checked)} />
                <span className="track" />
                <span>{t('onboarding.demoNote')}</span>
              </label>
            </div>
          )}

          {step === 1 && (
            <div className="stack" style={{ gap: 16 }}>
              <div>
                <h3 style={{ fontSize: 15 }}>2 · {t('onboarding.vault')}</h3>
                <p className="muted tiny" style={{ marginTop: 3 }}>{t('onboarding.vaultIntro')}</p>
              </div>
              <div className="dropzone" onClick={() => fileRef.current?.click()}>
                <div className="dz-icon"><FolderLock size={22} /></div>
                <div style={{ fontSize: 13.5 }}>{t('vault.drop')}</div>
                <div className="faint tiny" style={{ marginTop: 4 }}>AES-256-GCM · {t('common.optional')}</div>
              </div>
              <input ref={fileRef} type="file" multiple hidden onChange={(e) => void onFiles(e.target.files)} />
              {files.length > 0 && (
                <div className="file-list">
                  {files.map((f, i) => (
                    <div className="file-item" key={`${f.name}-${i}`}>
                      <div className="file-icon"><FolderLock size={16} /></div>
                      <div className="grow clip">{f.name}</div>
                      <span className="faint tiny">{bytes(f.size)}</span>
                      <span className="badge badge-procedural">{t('vault.encrypted')}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="note"><Upload size={15} /><span>{t('vault.note')}</span></div>
            </div>
          )}

          {step === 2 && (
            <div className="stack" style={{ gap: 16, alignItems: 'center', textAlign: 'center', padding: '10px 0' }}>
              <Entity size="md" state="awake" />
              <h3 style={{ fontSize: 20 }}>{t('onboarding.ready')}</h3>
              <p className="muted tiny" style={{ maxWidth: 420 }}>{t('onboarding.secureKey')}</p>
              <div className="row wrap" style={{ justifyContent: 'center' }}>
                <span className="chip"><Brain size={12} /> {providerInfo.label}</span>
                <span className="chip"><KeyRound size={12} /> {apiKey ? 'encrypted key' : 'no key'}</span>
                <span className="chip"><FolderLock size={12} /> {files.length} files</span>
              </div>
            </div>
          )}

          <div className="row-between" style={{ marginTop: 4 }}>
            <button className="btn btn-ghost btn-sm" onClick={() => (step === 0 ? cancelOnboarding() : setStep(step - 1))}>
              <ArrowLeft size={14} /> {step === 0 ? t('common.cancel') : t('common.back')}
            </button>
            {step < 2 ? (
              <button className="btn btn-primary" onClick={() => setStep(step + 1)}>
                {t('common.continue')} <ArrowRight size={15} />
              </button>
            ) : (
              <button className="btn btn-primary" disabled={busy} onClick={() => void finish()}>
                {busy ? <span className="spinner" /> : <Sparkles size={15} />} {t('onboarding.finish')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

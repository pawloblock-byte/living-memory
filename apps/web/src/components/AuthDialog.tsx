import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, ExternalLink, Globe, Mail, ShieldCheck, Sparkles, Wallet } from 'lucide-react';
import { Modal } from './Modal';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { APP } from '../lib/config';
import { isMobileDevice, hasWallet, waitForWallet, walletBrowseLinks, solanaInstallLinks, renderGoogleButton } from '../lib/wallet';
import { isValidEmail, localAccountExists } from '../lib/localAuth';

export type AuthMethod = 'wallet' | 'google' | 'local';

const METHODS: { id: AuthMethod; icon: typeof Wallet; key: 'auth.wallet' | 'auth.google' | 'auth.local' }[] = [
  { id: 'wallet', icon: Wallet, key: 'auth.wallet' },
  { id: 'google', icon: Globe, key: 'auth.google' },
  { id: 'local', icon: Mail, key: 'auth.local' },
];

export function AuthDialog({
  open,
  initial,
  onClose,
  onOpenGuide,
}: {
  open: boolean;
  initial: AuthMethod;
  onClose: () => void;
  onOpenGuide?: () => void;
}) {
  const { t } = useI18n();
  const { beginWallet, beginGoogle, beginLocal, enterDemo } = useApp();
  const [method, setMethod] = useState<AuthMethod>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [walletPresent, setWalletPresent] = useState(hasWallet);
  const [checking, setChecking] = useState(false);
  const [mobile] = useState(isMobileDevice);
  const links = useMemo(walletBrowseLinks, []);
  const install = useMemo(solanaInstallLinks, []);

  const [create, setCreate] = useState(true);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [accountExists, setAccountExists] = useState<boolean | null>(null);
  const googleSlot = useRef<HTMLDivElement>(null);
  const [googleReady, setGoogleReady] = useState(false);
  const methods = useMemo(
    () => METHODS.filter((m) => m.id !== 'google' || !!APP.googleClientId),
    [],
  );

  useEffect(() => {
    if (!open) return;
    setMethod(initial === 'google' && !APP.googleClientId ? 'local' : initial);
    setError('');
    setBusy(null);
    setWalletPresent(hasWallet());
    setGoogleReady(false);
  }, [open, initial]);

  useEffect(() => {
    if (!open || method !== 'google' || !APP.googleClientId) return;
    const el = googleSlot.current;
    if (!el) return;
    let cancelled = false;
    setError('');
    setGoogleReady(false);
    renderGoogleButton(
      el,
      APP.googleClientId,
      (profile) => {
        if (cancelled) return;
        setBusy('google');
        void beginGoogle(profile).then((result) => {
          if (cancelled) return;
          setBusy(null);
          if (result.ok) onClose();
          else setError(t('auth.error'));
        });
      },
      (message) => {
        if (!cancelled) setError(message === 'GOOGLE_BAD_CREDENTIAL' ? t('auth.error') : message);
      },
    )
      .then(() => {
        if (!cancelled) setGoogleReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error && err.message === 'NO_GOOGLE_CLIENT_ID' ? t('auth.googleMissing') : t('auth.error'));
      });
    return () => {
      cancelled = true;
      el.replaceChildren();
    };
  }, [open, method, beginGoogle, onClose, t]);

  const checkWallet = async () => {
    setChecking(true);
    setError('');
    const found = await waitForWallet(500);
    setWalletPresent(!!found);
    setChecking(false);
    if (!found) setError(t('auth.walletMissing'));
  };

  const connect = async () => {
    setBusy('wallet');
    setError('');
    const result = await beginWallet();
    setBusy(null);
    if (result.ok) onClose();
    else setError(result.error === 'NO_WALLET' ? t('auth.walletMissing') : t('auth.walletFailed'));
  };

  const onEmailChange = (value: string) => {
    setEmail(value);
    setAccountExists(null);
  };

  const onEmailBlur = async () => {
    if (!isValidEmail(email)) return;
    const exists = await localAccountExists(email);
    setAccountExists(exists);
    if (exists) setCreate(false);
  };

  const submitLocal = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!isValidEmail(email)) {
      setError(t('auth.localBadEmail'));
      return;
    }
    if (create && passphrase.length < 8) {
      setError(t('auth.localWeak'));
      return;
    }
    if (!passphrase) {
      setError(t('auth.localBad'));
      return;
    }
    setBusy('local');
    try {
      await beginLocal({ email, passphrase, create, displayName: name });
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message === 'LOCAL_EXISTS') {
        setCreate(false);
        setError(t('auth.localExists'));
      } else if (message === 'LOCAL_NOT_FOUND') {
        setCreate(true);
        setError(t('auth.localNotFound'));
      } else if (message === 'LOCAL_WEAK_PASSPHRASE') {
        setError(t('auth.localWeak'));
      } else if (message === 'LOCAL_BAD_EMAIL') {
        setError(t('auth.localBadEmail'));
      } else if (message === 'LOCAL_BAD_CREDENTIALS') {
        setError(t('auth.localBad'));
      } else {
        setError(t('auth.error'));
      }
    } finally {
      setBusy(null);
    }
  };

  const demo = async () => {
    setBusy('demo');
    setError('');
    try {
      await enterDemo();
      onClose();
    } catch {
      setError(t('auth.error'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('auth.title')}
      subtitle={t('auth.sub')}
      footer={
        <div className="row wrap" style={{ width: '100%', justifyContent: 'center', gap: 8 }}>
          <span className="faint tiny">{t('auth.orDemo')}</span>
          <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => void demo()}>
            {busy === 'demo' ? <span className="spinner" /> : <Sparkles size={14} />} {t('auth.demo')}
          </button>
          {onOpenGuide && (
            <button className="btn btn-ghost btn-sm" type="button" onClick={onOpenGuide}>
              Setup help
            </button>
          )}
        </div>
      }
    >
      <div className="segmented auth-tabs">
        {methods.map(({ id, icon: Icon, key }) => (
          <button
            key={id}
            type="button"
            className={method === id ? 'on' : ''}
            onClick={() => {
              setMethod(id);
              setError('');
            }}
          >
            <Icon size={14} /> {t(key)}
          </button>
        ))}
      </div>

      {error && (
        <div className="note warn" aria-live="assertive">
          <AlertTriangle size={15} />
          <span>{error}</span>
        </div>
      )}

      {method === 'wallet' && (
        <div className="stack" style={{ gap: 12 }}>
          {walletPresent ? (
            <>
              <p className="muted tiny">{t('auth.walletReady')}</p>
              <button className="btn btn-primary btn-block" disabled={!!busy} onClick={() => void connect()}>
                {busy === 'wallet' ? <span className="spinner" /> : <Wallet size={16} />}
                {busy === 'wallet' ? t('auth.connecting') : t('auth.connectWallet')}
              </button>
            </>
          ) : (
            <>
              <p className="muted tiny">{t('auth.walletMissing')}</p>
              {mobile && <p className="muted tiny">{t('auth.mobileHint')}</p>}
              {mobile ? (
                <div className="stack" style={{ gap: 8 }}>
                  <a className="btn btn-primary btn-block" href={links.phantom}>
                    <Wallet size={16} /> {t('auth.openPhantom')}
                  </a>
                  <a className="btn btn-ghost btn-block" href={links.solflare}>
                    <Wallet size={16} /> {t('auth.openSolflare')}
                  </a>
                  <div className="row wrap" style={{ justifyContent: 'center', gap: 12 }}>
                    <a className="faint tiny" href={install.phantom} target="_blank" rel="noreferrer">
                      {t('auth.installPhantom')}
                    </a>
                    <a className="faint tiny" href={install.solflare} target="_blank" rel="noreferrer">
                      {t('auth.installSolflare')}
                    </a>
                  </div>
                </div>
              ) : (
                <div className="grid-auto" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>
                  <a className="btn btn-ghost" href={install.phantom} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} /> {t('auth.installPhantom')}
                  </a>
                  <a className="btn btn-ghost" href={install.solflare} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} /> {t('auth.installSolflare')}
                  </a>
                </div>
              )}
              <div className="row wrap" style={{ justifyContent: 'center' }}>
                <button className="btn btn-ghost btn-sm" disabled={checking} onClick={() => void checkWallet()}>
                  {checking ? <span className="spinner" /> : <Check size={14} />} {t('auth.checkAgain')}
                </button>
                <span className="faint tiny">
                  {mobile ? t('auth.mobileHint') : t('auth.walletMissing')}
                </span>
              </div>
            </>
          )}
        </div>
      )}

      {method === 'google' && (
        <div className="stack" style={{ gap: 12 }}>
          {APP.googleClientId ? (
            <>
              <p className="muted tiny">{t('auth.googleContinue')}</p>
              <div ref={googleSlot} className="google-slot" aria-live="polite">
                {!googleReady && <span className="spinner" />}
              </div>
            </>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              <div className="note warn">
                <AlertTriangle size={15} />
                <span>
                  <strong>{t('auth.googleMissing')}</strong>
                  <br />
                  {t('auth.googleSetup')}
                </span>
              </div>
              <button
                className="btn btn-primary btn-block"
                type="button"
                onClick={() => {
                  setCreate(true);
                  setMethod('local');
                  setError('');
                }}
              >
                <Mail size={15} /> Create a local account instead
              </button>
            </div>
          )}
        </div>
      )}

      {method === 'local' && (
        <div className="stack" style={{ gap: 12 }}>
          <div className="segmented" style={{ alignSelf: 'flex-start' }}>
            <button
              type="button"
              className={create ? 'on' : ''}
              onClick={() => {
                setCreate(true);
                setError('');
              }}
            >
              {t('auth.localCreateMode')}
            </button>
            <button
              type="button"
              className={!create ? 'on' : ''}
              onClick={() => {
                setCreate(false);
                setError('');
              }}
            >
              {t('auth.localSignInMode')}
            </button>
          </div>

          <form className="stack" style={{ gap: 12 }} onSubmit={(event) => void submitLocal(event)}>
            {create && (
              <div className="field">
                <label htmlFor="auth-name">{t('auth.localName')}</label>
                <input
                  id="auth-name"
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Living Agent"
                  autoComplete="name"
                  maxLength={60}
                />
              </div>
            )}
            <div className="field">
              <label htmlFor="auth-email">{t('auth.localEmail')}</label>
              <input
                id="auth-email"
                className="input"
                type="email"
                inputMode="email"
                value={email}
                onChange={(event) => onEmailChange(event.target.value)}
                onBlur={() => void onEmailBlur()}
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
              {accountExists === true && <span className="hint">{t('auth.localExists')}</span>}
              {accountExists === false && !create && <span className="hint">{t('auth.localNotFound')}</span>}
            </div>
            <div className="field">
              <label htmlFor="auth-passphrase">{t('auth.localPassphrase')}</label>
              <div className="row" style={{ gap: 8 }}>
                <input
                  id="auth-passphrase"
                  className="input"
                  type={showPass ? 'text' : 'password'}
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                  placeholder="••••••••"
                  autoComplete={create ? 'new-password' : 'current-password'}
                  minLength={create ? 8 : undefined}
                  required
                />
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPass((value) => !value)}>
                  {showPass ? 'Hide' : 'Show'}
                </button>
              </div>
              {create && <span className="hint">{t('auth.localPassHint')}</span>}
            </div>
            <button className="btn btn-primary btn-block" type="submit" disabled={!!busy}>
              {busy === 'local' ? <span className="spinner" /> : <Mail size={15} />}
              {create ? t('auth.localCreateMode') : t('auth.localSignInMode')}
            </button>
          </form>

          <div className="note">
            <ShieldCheck size={15} />
            <span>{t('auth.localNote')}</span>
          </div>
        </div>
      )}
    </Modal>
  );
}

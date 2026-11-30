import { useCallback, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Brain,
  Cpu,
  FileText,
  Github,
  Globe,
  Lock,
  ShieldCheck,
  Sparkles,
  UserRound,
  Wallet,
  Zap,
} from 'lucide-react';
import { Entity } from '../components/Entity';
import { Logo } from '../components/Logo';
import { AuthDialog, type AuthMethod } from '../components/AuthDialog';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { APP } from '../lib/config';

export function Landing({ onOpenDoc }: { onOpenDoc: (doc: 'guide' | 'whitepaper') => void }) {
  const { t } = useI18n();
  const { enterDemo } = useApp();
  const googleConfigured = !!APP.googleClientId;
  const [authOpen, setAuthOpen] = useState(false);
  const [authMethod, setAuthMethod] = useState<AuthMethod>('local');
  const openAuth = useCallback((method: AuthMethod) => {
    setAuthMethod(method);
    setAuthOpen(true);
  }, []);
  const closeAuth = useCallback(() => setAuthOpen(false), []);

  return (
    <div className="landing">
      <div className="landing-top">
        <Logo />
        <div className="row" style={{ gap: 8 }}>
          <a className="btn btn-ghost btn-sm" href={APP.repo} target="_blank" rel="noreferrer">
            <Github size={15} /> GitHub
          </a>
          <button className="btn btn-ghost btn-sm" onClick={() => onOpenDoc('guide')}>
            <BookOpen size={15} /> Guide
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => onOpenDoc('whitepaper')}>
            <FileText size={15} /> Whitepaper
          </button>
        </div>
      </div>

      <div className="landing-hero">
        <motion.div
          className="hero-inner"
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: 'easeOut' }}
        >
          <div className="hero-entity">
            <Entity size="hero" state="idle" />
          </div>
          <div className="awaiting">
            <span className="dot" />
            {t('landing.awaiting')}
          </div>
          <h1 className="hero-title">
            {t('landing.title').split(' ').map((w, i) => (
              <span key={i}>{i === 1 ? <em>{w}</em> : w}{' '}</span>
            ))}
          </h1>
          <p className="hero-sub">{t('landing.sub')}</p>
          <div className="cta-row">
            <button className="btn btn-primary btn-lg" onClick={() => openAuth('local')}>
              <UserRound size={17} /> Create free account
            </button>
            <button className="btn btn-ghost btn-lg" onClick={() => openAuth('wallet')}>
              <Wallet size={17} /> {t('landing.connectWallet')}
            </button>
            {googleConfigured && (
              <button className="btn btn-ghost btn-lg" onClick={() => openAuth('google')}>
                <Globe size={17} /> {t('landing.google')}
              </button>
            )}
            <button className="btn btn-ghost btn-lg" onClick={() => void enterDemo()}>
              <Sparkles size={17} /> Open live dashboard
            </button>
          </div>
          <p className="hero-note">
            No wallet or Google account needed. A device-local account works immediately and keeps your memory in this browser.
          </p>
          <div className="hero-meta">
            <span><Zap size={13} /> {t('landing.trial')}</span>
            <span><ShieldCheck size={13} /> {t('landing.localFirst')}</span>
            <span><Github size={13} /> {t('landing.openSource')}</span>
          </div>
        </motion.div>
      </div>

      <div className="landing-update">
        <div className="landing-update-head">
          <span className="badge badge-semantic">New in this release</span>
          <h2>Your agent’s work is now visible</h2>
          <p>Open the live dashboard to see every action, read the step-by-step guide, or inspect the full system design.</p>
        </div>
        <div className="update-grid">
          <button className="update-card" onClick={() => void enterDemo()}>
            <div className="update-icon"><Activity size={19} /></div>
            <h3>Agent activity dashboard</h3>
            <p>Search and filter every retained memory, project change, session, maintenance pass, conversation and account event.</p>
            <span className="update-link">Open the live dashboard <ArrowRight size={14} /></span>
          </button>
          <button className="update-card" onClick={() => onOpenDoc('guide')}>
            <div className="update-icon"><BookOpen size={19} /></div>
            <h3>Complete user guide</h3>
            <p>Connect a wallet, local account or demo. Configure a model, use memory, projects and sessions, pay, back up and troubleshoot.</p>
            <span className="update-link">Read the guide <ArrowRight size={14} /></span>
          </button>
          <button className="update-card" onClick={() => onOpenDoc('whitepaper')}>
            <div className="update-icon"><FileText size={19} /></div>
            <h3>Public whitepaper</h3>
            <p>How the memory engine, architecture, security model and Solana payment flow work — without exposing secrets or credentials.</p>
            <span className="update-link">Read the whitepaper <ArrowRight size={14} /></span>
          </button>
        </div>
      </div>

      <div className="features">
        {[
          { icon: Brain, k: '1' },
          { icon: Cpu, k: '2' },
          { icon: Lock, k: '3' },
          { icon: ShieldCheck, k: '4' },
        ].map(({ icon: Icon, k }, i) => (
          <motion.div
            className="feature"
            key={k}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.15 + i * 0.08 }}
          >
            <div className="feature-icon"><Icon size={18} /></div>
            <h3>{t(`landing.feature${k}.title` as never)}</h3>
            <p>{t(`landing.feature${k}.body` as never)}</p>
          </motion.div>
        ))}
      </div>

      <div className="landing-foot">
        <span>© {new Date().getFullYear()} Living Memory · MIT License · v{APP.version} · build {APP.build.slice(0, 7)}</span>
        <span className="row" style={{ gap: 16 }}>
          <button className="link-button" onClick={() => onOpenDoc('guide')}>User guide</button>
          <button className="link-button" onClick={() => onOpenDoc('whitepaper')}>Whitepaper</button>
          <a href={`${APP.repo}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">Security</a>
          <a href="https://solana.com" target="_blank" rel="noreferrer">Built on Solana</a>
        </span>
      </div>

      <AuthDialog
        open={authOpen}
        initial={authMethod}
        onClose={closeAuth}
        onOpenGuide={() => {
          setAuthOpen(false);
          onOpenDoc('guide');
        }}
      />
    </div>
  );
}

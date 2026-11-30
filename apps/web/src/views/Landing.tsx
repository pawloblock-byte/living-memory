import { useCallback, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Brain,
  Cpu,
  Github,
  Globe,
  Languages,
  Lock,
  ShieldCheck,
  Sparkles,
  Wallet,
  Zap,
} from 'lucide-react';
import { Entity } from '../components/Entity';
import { Logo } from '../components/Logo';
import { AuthDialog, type AuthMethod } from '../components/AuthDialog';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { APP } from '../lib/config';

export function Landing() {
  const { t, lang, setLang } = useI18n();
  const { enterDemo } = useApp();
  const [authOpen, setAuthOpen] = useState(false);
  const [authMethod, setAuthMethod] = useState<AuthMethod>('wallet');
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
          <button className="btn btn-ghost btn-sm" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>
            <Languages size={15} /> {lang === 'ar' ? 'EN' : 'عربي'}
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
            <button className="btn btn-primary btn-lg" onClick={() => openAuth('wallet')}>
              <Wallet size={17} /> {t('landing.connectWallet')}
            </button>
            <button className="btn btn-ghost btn-lg" onClick={() => openAuth('google')}>
              <Globe size={17} /> {t('landing.google')}
            </button>
            <button className="btn btn-ghost btn-lg" onClick={() => void enterDemo()}>
              <Sparkles size={17} /> {t('landing.demo')}
            </button>
          </div>
          <div className="hero-meta">
            <span><Zap size={13} /> {t('landing.trial')}</span>
            <span><ShieldCheck size={13} /> {t('landing.localFirst')}</span>
            <span><Github size={13} /> {t('landing.openSource')}</span>
          </div>
        </motion.div>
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
        <span>© {new Date().getFullYear()} Living Memory · MIT License · v{APP.version}</span>
        <span className="row" style={{ gap: 16 }}>
          <a href={`${APP.repo}#readme`} target="_blank" rel="noreferrer">README</a>
          <a href={`${APP.repo}/blob/main/ARCHITECTURE.md`} target="_blank" rel="noreferrer">Architecture</a>
          <a href={`${APP.repo}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">Security</a>
          <a href="https://solana.com" target="_blank" rel="noreferrer">Built on Solana</a>
        </span>
      </div>

      <AuthDialog open={authOpen} initial={authMethod} onClose={closeAuth} />
    </div>
  );
}

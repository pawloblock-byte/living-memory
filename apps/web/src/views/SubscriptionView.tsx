import { useEffect, useState } from 'react';
import {
  Check,
  CreditCard,
  ExternalLink,
  Gift,
  Info,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { usdToLamports } from '@living-memory/solana-gate';
import { useI18n } from '../i18n';
import { useApp } from '../store';
import { APP } from '../lib/config';
import { dateTime } from '../lib/format';
import { explorerTx, hasWallet, getSolUsdPrice } from '../lib/wallet';

export function SubscriptionView() {
  const { t, lang } = useI18n();
  const { config, access, subscribeWithWallet, notify } = useApp();
  const [busy, setBusy] = useState(false);
  const [signature, setSignature] = useState<string | null>(config?.subscription.lastPaymentSignature ?? null);
  const [price, setPrice] = useState<number>(APP.solUsdFallback);
  const locale = lang === 'ar' ? 'ar' : 'en';

  useEffect(() => {
    void getSolUsdPrice().then(setPrice);
  }, []);

  if (!config || !access) return null;
  const sol = usdToLamports(APP.plan.priceUsd, price) / 1_000_000_000;
  const serverBilling = !!APP.apiUrl;
  const walletIdentity = config.identity.kind === 'wallet';
  const canPay = hasWallet() && (!serverBilling || walletIdentity);
  const blockedReason = !hasWallet()
    ? t('sub.noWallet')
    : serverBilling && !walletIdentity
      ? t('sub.walletOnly')
      : '';

  const pay = async () => {
    if (!canPay) {
      notify(blockedReason || t('sub.noWallet'), 'err');
      return;
    }
    setBusy(true);
    try {
      const sig = await subscribeWithWallet();
      setSignature(sig);
      notify(t('sub.success'));
    } catch (err) {
      notify(`${t('sub.failed')} ${err instanceof Error ? err.message : ''}`, 'err');
    } finally {
      setBusy(false);
    }
  };

  const trialTotal = APP.plan.trialDays * 86_400_000;
  const trialLeftMs = config.subscription.trialEndsAt - Date.now();

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>{t('sub.title')}</h1>
          <p>{t('sub.sub')}</p>
        </div>
        <span className={`access-pill ${access.state}`}>
          <ShieldCheck size={13} />
          {access.state === 'trialing'
            ? `${t('sub.trial')} · ${access.daysLeft} ${t('sub.daysLeft')}`
            : access.state === 'active'
              ? `${t('sub.active')} · ${access.daysLeft} ${t('sub.daysLeft')}`
              : access.state === 'grace'
                ? t('sub.grace')
                : t('sub.locked')}
        </span>
      </div>

      <div className="price-grid">
        <div className="price-card">
          <div className="row-between">
            <span className="eyebrow">Living Memory Pro</span>
            <span className="badge badge-semantic">Solana mainnet</span>
          </div>
          <div className="price-amount">
            <span className="num">{t('sub.price')}</span>
            <span className="per">{t('sub.perMonth')}</span>
          </div>
          <div className="faint tiny">{t('sub.priceSol', { sol: sol.toFixed(3) })}</div>
          <ul className="price-features">
            {[t('sub.f1'), t('sub.f2'), t('sub.f3'), t('sub.f4')].map((f) => (
              <li key={f}><Check size={14} className="check" /> {f}</li>
            ))}
          </ul>
          <button className="btn btn-primary btn-block btn-lg" onClick={() => void pay()} disabled={busy}>
            {busy ? <span className="spinner" /> : <Wallet size={16} />}
            {busy ? t('sub.paying') : access.state === 'active' ? t('sub.renew') : t('sub.subscribe')}
          </button>
          <div className="faint tiny" style={{ textAlign: 'center', marginTop: 10 }}>
            {canPay ? (serverBilling ? t('sub.serverNote') : t('sub.demoNote')) : blockedReason}
          </div>
          {config.pendingPayment && (
            <div className="note warn" style={{ marginTop: 12 }}>
              <RefreshCw size={15} />
              <span>{t('sub.pendingNote')}</span>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head"><h3>{t('common.status')}</h3><CreditCard size={16} className="muted" /></div>
            <div className="kv">
              <div className="kv-row"><span className="k">{t('sub.plan')}</span><span className="v">{t('sub.price')}{t('sub.perMonth')}</span></div>
              <div className="kv-row"><span className="k">{t('common.status')}</span><span className="v" style={{ textTransform: 'capitalize' }}>{access.state}</span></div>
              <div className="kv-row"><span className="k">{t('sub.trialEnds')}</span><span className="v">{dateTime(config.subscription.trialEndsAt, locale)}</span></div>
              {config.subscription.currentPeriodEnd && (
                <div className="kv-row"><span className="k">Next renewal</span><span className="v">{dateTime(config.subscription.currentPeriodEnd, locale)}</span></div>
              )}
              <div className="kv-row"><span className="k">{t('sub.daysLeft')}</span><span className="v">{access.daysLeft}</span></div>
            </div>
            {access.state === 'trialing' && (
              <div style={{ marginTop: 14 }}>
                <div className="progress"><div className="progress-fill" style={{ width: `${Math.max(0, Math.min(100, (trialLeftMs / trialTotal) * 100))}%` }} /></div>
                <div className="faint tiny" style={{ marginTop: 6 }}>{t('sub.trialNote')}</div>
              </div>
            )}
            {signature && (
              <a className="btn btn-ghost btn-sm" style={{ marginTop: 14 }} href={explorerTx(signature)} target="_blank" rel="noreferrer">
                <ExternalLink size={13} /> {t('sub.viewTx')}
              </a>
            )}
          </div>

          <div className="card">
            <div className="card-head"><h3>{t('sub.features')}</h3><Gift size={16} className="muted" /></div>
            <div className="stack" style={{ gap: 10 }}>
              <div className="note"><Sparkles size={15} /><span>{t('sub.trialNote')}</span></div>
              <div className="note"><RefreshCw size={15} /><span>{t('sub.graceNote')}</span></div>
              <div className="note"><ShieldCheck size={15} /><span>{t('sub.kept')}</span></div>
              <div className="note warn"><Info size={15} /><span>{t('sub.renewNote')}</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

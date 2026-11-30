import {
  Activity as ActivityIcon,
  BookOpen,
  Brain,
  Cloud,
  CreditCard,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Lock,
  LogOut,
  MessagesSquare,
  Settings as SettingsIcon,
  Wrench,
} from 'lucide-react';
import { useState, type ComponentType } from 'react';
import { Entity } from './components/Entity';
import { Logo } from './components/Logo';
import { Toast } from './components/Toast';
import { Background } from './components/Background';
import { useI18n, type DictKey } from './i18n';
import { useApp, type View } from './store';
import { Landing } from './views/Landing';
import { Onboarding } from './views/Onboarding';
import { Overview } from './views/Overview';
import { MemoryView } from './views/MemoryView';
import { ProjectsView } from './views/ProjectsView';
import { SessionsView } from './views/SessionsView';
import { VaultView } from './views/VaultView';
import { MaintenanceView } from './views/MaintenanceView';
import { SettingsView } from './views/SettingsView';
import { SubscriptionView } from './views/SubscriptionView';
import { CloudView } from './views/CloudView';
import { ActivityView } from './views/ActivityView';
import { GuideView } from './views/GuideView';
import { WhitepaperView } from './views/WhitepaperView';

interface NavDef {
  view: View;
  icon: ComponentType<{ size?: number }>;
  title: DictKey;
  sub: DictKey;
}

const NAV: NavDef[] = [
  { view: 'overview', icon: LayoutDashboard, title: 'nav.overview', sub: 'overview.sub' },
  { view: 'activity', icon: ActivityIcon, title: 'nav.activity', sub: 'activity.sub' },
  { view: 'memory', icon: Brain, title: 'nav.memory', sub: 'memory.sub' },
  { view: 'projects', icon: FolderKanban, title: 'nav.projects', sub: 'projects.sub' },
  { view: 'sessions', icon: MessagesSquare, title: 'nav.sessions', sub: 'sessions.sub' },
  { view: 'vault', icon: Lock, title: 'nav.vault', sub: 'vault.sub' },
  { view: 'maintenance', icon: Wrench, title: 'nav.maintenance', sub: 'maintenance.sub' },
  { view: 'subscription', icon: CreditCard, title: 'nav.subscription', sub: 'sub.sub' },
  { view: 'cloud', icon: Cloud, title: 'nav.cloud', sub: 'cloud.sub' },
  { view: 'guide', icon: BookOpen, title: 'nav.guide', sub: 'guide.sub' },
  { view: 'whitepaper', icon: FileText, title: 'nav.whitepaper', sub: 'whitepaper.sub' },
  { view: 'settings', icon: SettingsIcon, title: 'nav.settings', sub: 'settings.sub' },
];

const MOBILE_NAV = NAV.filter((n) => ['overview', 'activity', 'memory', 'projects', 'settings'].includes(n.view));

function Dashboard() {
  const { t } = useI18n();
  const { config, access, view, setView, logout } = useApp();
  if (!config) return null;
  const current = NAV.find((n) => n.view === view) ?? NAV[0];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Logo />
          <span className="faint tiny" style={{ paddingInlineStart: 2 }}>{t('app.tagline')}</span>
        </div>

        <div className="sidebar-agent">
          <Entity size="xs" state="awake" />
          <div className="meta grow">
            <div className="name clip">{config.settings.agentName}</div>
            <div className="sub clip">{config.settings.provider} · {access?.state ?? '—'}</div>
          </div>
        </div>

        <nav className="nav">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.view} className={`nav-item ${view === item.view ? 'on' : ''}`} onClick={() => setView(item.view)}>
                <Icon size={16} />
                <span>{t(item.title)}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <button className={`plan-chip ${access?.state === 'locked' ? 'locked' : access?.state === 'grace' ? 'grace' : ''}`} onClick={() => setView('subscription')} style={{ textAlign: 'start' }}>
            <span>
              <span style={{ display: 'block', color: 'var(--text)', fontWeight: 600 }}>Living Memory Pro</span>
              <span className="faint tiny">{t('sub.price')}{t('sub.perMonth')}</span>
            </span>
            <span className="state">
              {access?.state === 'trialing' ? `${access.daysLeft}d` : access?.state ?? '—'}
            </span>
          </button>
          <div className="row-between" style={{ paddingInline: 4 }}>
            <button className="icon-btn" onClick={() => setView('guide')} title={t('nav.guide')}>
              <BookOpen size={16} />
            </button>
            <button className="icon-btn" onClick={() => setView('settings')} title={t('nav.settings')}>
              <SettingsIcon size={16} />
            </button>
            <button className="icon-btn danger" onClick={() => void logout()} title={t('settings.logout')}>
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <div className="topbar-title">{t(current.title)}</div>
            <div className="topbar-sub">{t(current.sub)}</div>
          </div>
          <div className="topbar-actions">
            <span className={`access-pill ${access?.state ?? 'locked'}`} style={{ padding: '5px 11px', fontSize: 11 }}>
              {access?.state === 'trialing'
                ? `${t('sub.trial')} · ${access.daysLeft} ${t('sub.daysLeft')}`
                : access?.state === 'active'
                  ? t('sub.active')
                  : access?.state === 'grace'
                    ? t('sub.grace')
                    : t('sub.locked')}
            </span>
            <button className="icon-btn" onClick={() => setView('guide')} title={t('nav.guide')} aria-label="Open user guide">
              <BookOpen size={17} />
            </button>
          </div>
        </header>

        <div className="content">
          {view === 'overview' && <Overview />}
          {view === 'activity' && <ActivityView />}
          {view === 'memory' && <MemoryView />}
          {view === 'projects' && <ProjectsView />}
          {view === 'sessions' && <SessionsView />}
          {view === 'vault' && <VaultView />}
          {view === 'maintenance' && <MaintenanceView />}
          {view === 'subscription' && <SubscriptionView />}
          {view === 'cloud' && <CloudView />}
          {view === 'guide' && <GuideView />}
          {view === 'whitepaper' && <WhitepaperView />}
          {view === 'settings' && <SettingsView />}
        </div>
      </main>

      <nav className="mobile-nav">
        {MOBILE_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <button key={item.view} className={view === item.view ? 'on' : ''} onClick={() => setView(item.view)}>
              <Icon size={18} />
              <span>{t(item.title)}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

type PublicDoc = 'guide' | 'whitepaper';

function PublicDocument({ page, onBack }: { page: PublicDoc; onBack: () => void }) {
  return (
    <div className="landing doc-public">
      <div className="landing-top">
        <Logo />
        <button className="btn btn-ghost btn-sm" onClick={onBack}>← Back to home</button>
      </div>
      {page === 'guide' ? <GuideView publicMode /> : <WhitepaperView publicMode />}
    </div>
  );
}

export default function App() {
  const { ready, config, pending } = useApp();
  const { t } = useI18n();
  const [publicDoc, setPublicDoc] = useState<PublicDoc | null>(null);

  return (
    <>
      <Background />
      {!ready ? (
        <div className="loading-screen">
          <div className="stack" style={{ alignItems: 'center', gap: 18 }}>
            <Entity size="md" state="idle" />
            <span className="awaiting"><span className="dot" /> {t('common.loading')}…</span>
          </div>
        </div>
      ) : pending ? (
        <Onboarding />
      ) : !config ? (
        publicDoc ? <PublicDocument page={publicDoc} onBack={() => setPublicDoc(null)} /> : <Landing onOpenDoc={setPublicDoc} />
      ) : (
        <Dashboard />
      )}
      <Toast />
    </>
  );
}

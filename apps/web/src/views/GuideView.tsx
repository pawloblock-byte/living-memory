import type { ReactNode } from 'react';
import {
  ArrowRight,
  BookOpen,
  Brain,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  FolderKanban,
  KeyRound,
  LifeBuoy,
  Lock,
  MessageSquare,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  UserRound,
  Wallet,
  Wrench,
  Zap,
} from 'lucide-react';
import { useApp } from '../store';

function Section({ id, title, icon, children }: { id: string; title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="guide-section" id={`guide-${id}`}>
      <div className="guide-section-head">
        <div className="guide-section-icon">{icon}</div>
        <h2>{title}</h2>
      </div>
      {children}
    </section>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="guide-steps">{children}</ol>;
}

export function GuideView({ publicMode = false }: { publicMode?: boolean }) {
  const { config, setView } = useApp();
  const showDashboardLinks = !!config && !publicMode;

  return (
    <div className={publicMode ? 'doc-shell' : 'stack'} style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>User guide</h1>
          <p>Connect your agent, give it a model, and understand every part of Living Memory in plain English.</p>
        </div>
        <span className="pill"><BookOpen size={13} /> English · step by step</span>
      </div>

      <div className="guide-layout">
        <aside className="guide-toc card">
          <div className="card-head"><h3>On this page</h3></div>
          <nav>
            {[
              ['start', 'Quick start'],
              ['connect', 'Connect your identity'],
              ['model', 'Choose a model'],
              ['memory', 'Memory and chat'],
              ['projects', 'Project continuity'],
              ['sessions', 'Sessions'],
              ['vault', 'File vault'],
              ['maintenance', 'Maintenance and reflection'],
              ['subscription', 'Subscription and payment'],
              ['backup', 'Export, import and backup'],
              ['cloud', 'Cloud sync and teams'],
              ['troubleshooting', 'Troubleshooting'],
              ['privacy', 'Privacy and security'],
            ].map(([id, label]) => (
              <a className="guide-toc-link" href={`#guide-${id}`} key={id}>{label} <ArrowRight size={12} /></a>
            ))}
          </nav>
          {showDashboardLinks && (
            <button className="btn btn-primary btn-sm" style={{ marginTop: 14 }} onClick={() => setView('activity')}>
              <Sparkles size={14} /> Open agent activity
            </button>
          )}
        </aside>

        <div className="guide-body">
          <Section id="start" title="Quick start" icon={<Zap size={18} />}>
            <p>Living Memory gives an AI agent durable, self-curating memory. It keeps what matters, connects related ideas, and lets a future agent resume your work instead of starting from zero.</p>
            <Steps>
              <li><strong>Choose an identity.</strong> Connect a Solana wallet, use Google if configured, create a device-local account, or open the demo.</li>
              <li><strong>Name your agent and pick a model.</strong> Start with the simulated model to explore, or connect an OpenAI, Anthropic, Google or local model.</li>
              <li><strong>Talk to the agent.</strong> Say “Remember that…” for a durable fact. Normal conversation is also retained as episodic experience.</li>
              <li><strong>Create a project.</strong> Store the current state and next step so the agent can continue later.</li>
              <li><strong>End sessions with a summary.</strong> The summary becomes durable memory for the next session.</li>
              <li><strong>Review Agent activity.</strong> Every memory, project change, session and maintenance pass is visible in one audit trail.</li>
            </Steps>
            <div className="note">
              <ShieldCheck size={15} />
              <span>Everything is stored locally in this browser by default. No account password, LLM key or memory is sent to Living Memory unless you configure the optional self-hosted API or a cloud model provider.</span>
            </div>
          </Section>

          <Section id="connect" title="Connect your identity" icon={<UserRound size={18} />}>
            <p>Your identity decides which encrypted memory profile opens on this device. It is not a custodial account and Living Memory never receives your wallet private key.</p>

            <h3 className="guide-subhead"><Wallet size={15} /> Solana wallet</h3>
            <Steps>
              <li>Install Phantom, Solflare or another supported Solana wallet.</li>
              <li>Click <strong>Connect wallet</strong> on the home page.</li>
              <li>Approve the connection, then approve the free sign-in message. Signing proves ownership; it is not a transaction and costs no SOL.</li>
            </Steps>
            <p className="guide-callout"><strong>On mobile:</strong> open this site inside the wallet’s built-in browser, or use the wallet button in the sign-in dialog to switch to Phantom/Solflare. Browser tabs without a wallet cannot detect one.</p>

            <h3 className="guide-subhead"><Cloud size={15} /> Google</h3>
            <p>Google sign-in only appears as a working button when the deployment has a Google client ID. If it is not configured, use a local account or the demo. The app will explain this instead of failing silently.</p>

            <h3 className="guide-subhead"><KeyRound size={15} /> Device-local account</h3>
            <Steps>
              <li>Open the sign-in dialog and choose <strong>This device</strong>.</li>
              <li>Enter an email label and a passphrase of at least 8 characters.</li>
              <li>Use the same label and passphrase next time to unlock the same local profile.</li>
            </Steps>
            <div className="note warn">
              <KeyRound size={15} />
              <span>The local account is protected with PBKDF2-SHA-256 on this device. There is no password reset and no server-side recovery. If you lose the passphrase, the encrypted local profile cannot be recovered.</span>
            </div>

            <h3 className="guide-subhead"><Sparkles size={15} /> Demo</h3>
            <p>The demo creates a clearly labelled guest profile with seed memories. It is the fastest way to explore. You can reset it later from Settings.</p>
          </Section>

          <Section id="model" title="Choose a model" icon={<Cpu size={18} />}>
            <p>A model is the reasoning engine. Memory belongs to Living Memory; the model provider only receives the conversation and selected context needed for a reply.</p>
            <div className="guide-table-wrap">
              <table className="guide-table">
                <thead><tr><th>Provider</th><th>Best for</th><th>What you need</th></tr></thead>
                <tbody>
                  <tr><td>Simulated</td><td>Exploring without cost</td><td>Nothing</td></tr>
                  <tr><td>Local / Ollama</td><td>Maximum privacy</td><td>A local OpenAI-compatible endpoint</td></tr>
                  <tr><td>OpenAI</td><td>General quality</td><td>An API key</td></tr>
                  <tr><td>Anthropic</td><td>Long reasoning</td><td>An API key</td></tr>
                  <tr><td>Google Gemini</td><td>Fast general use</td><td>An API key</td></tr>
                </tbody>
              </table>
            </div>
            <Steps>
              <li>Open <strong>Settings → Model</strong> after onboarding.</li>
              <li>Select a provider. For local models, enter the base URL, for example <span className="mono">http://localhost:11434/v1</span>.</li>
              <li>Enter the model ID and API key if required.</li>
              <li>Click <strong>Save</strong>. The key is encrypted before it is stored on this device.</li>
            </Steps>
            <div className="note">
              <RefreshCw size={15} />
              <span>You can switch models at any time. Your memory, projects and sessions stay in place. The model label is shown on each session so you can compare results.</span>
            </div>
          </Section>

          <Section id="memory" title="Memory and chat" icon={<Brain size={18} />}>
            <p>The agent has four memory types and four networks. You do not need to manage them manually, but understanding them helps you read the dashboard.</p>
            <div className="guide-grid">
              <div className="guide-mini"><strong>Episodic</strong><span>What happened, including conversations and session summaries.</span></div>
              <div className="guide-mini"><strong>Semantic</strong><span>Durable facts, decisions and stable project knowledge.</span></div>
              <div className="guide-mini"><strong>Procedural</strong><span>How to do something: workflows, habits and repeatable steps.</span></div>
              <div className="guide-mini"><strong>Feedback</strong><span>Preferences, corrections and opinions with confidence levels.</span></div>
              <div className="guide-mini"><strong>World</strong><span>Objective facts about the project or world.</span></div>
              <div className="guide-mini"><strong>Experience</strong><span>The agent’s own history and lived context.</span></div>
              <div className="guide-mini"><strong>Observation</strong><span>Patterns inferred from more than one event.</span></div>
              <div className="guide-mini"><strong>Opinion</strong><span>Beliefs and preferences that may change.</span></div>
            </div>
            <h3 className="guide-subhead"><MessageSquare size={15} /> Talk to your agent</h3>
            <Steps>
              <li>Use the chat card on Overview.</li>
              <li>Write normally. To force a durable fact, say “Remember that…” or “Keep in mind…”.</li>
              <li>Use <strong>Save reply as memory</strong> when an answer is worth keeping.</li>
              <li>Open <strong>Memory</strong> to search, edit, pin, move to trash or restore entries.</li>
            </Steps>
            <p>Explicit memories are stored as semantic world knowledge. Preferences become feedback memories. Decisions are stored as semantic memories. Every chat exchange is also retained as episodic experience so the agent can recall what happened.</p>
          </Section>

          <Section id="projects" title="Project continuity" icon={<FolderKanban size={18} />}>
            <p>Projects are how the agent resumes real work across sessions and even across different models.</p>
            <Steps>
              <li>Open <strong>Projects</strong> and create a project.</li>
              <li>Record the current state: what was done, the next step and any files or notes.</li>
              <li>Ask the agent to continue the project. It reads the saved next step before replying.</li>
              <li>Update the next step whenever the work moves forward.</li>
            </Steps>
            <div className="note">
              <CheckCircle2 size={15} />
              <span>The Overview dashboard always surfaces the first active project and its next step. Agent activity records every project creation and update.</span>
            </div>
          </Section>

          <Section id="sessions" title="Sessions" icon={<Play size={18} />}>
            <p>A session is one focused period of work. Starting a session is optional: the first message starts one automatically.</p>
            <Steps>
              <li>Open <strong>Sessions</strong> and click <strong>Start session</strong>, or just send a chat message.</li>
              <li>Work normally. Message counts update as the conversation continues.</li>
              <li>When you finish, click <strong>End</strong> and write a short summary.</li>
              <li>The summary is retained as durable episodic memory and appears in Agent activity.</li>
            </Steps>
            <p>Ending a session does not delete the conversation memory. It adds a clean handoff for the next agent or model.</p>
          </Section>

          <Section id="vault" title="File vault" icon={<Lock size={18} />}>
            <p>The vault keeps files encrypted in this browser. It is separate from memory: files are not sent to the model unless you choose to use their contents.</p>
            <Steps>
              <li>Open <strong>File Vault</strong> and add a file.</li>
              <li>Download it later with the same browser profile.</li>
              <li>Delete files you no longer need. Deletion is immediate for the local copy.</li>
            </Steps>
            <div className="note warn">
              <Lock size={15} />
              <span>Clearing browser storage or losing the device can remove the local vault. Keep separate backups of important files.</span>
            </div>
          </Section>

          <Section id="maintenance" title="Maintenance and reflection" icon={<Wrench size={18} />}>
            <p>The agent curates its own memory so it does not become a noisy transcript dump.</p>
            <div className="guide-grid">
              <div className="guide-mini"><strong>Decay</strong><span>Gradually lowers the importance of unused, low-value memories.</span></div>
              <div className="guide-mini"><strong>Deduplication</strong><span>Merges near-identical memories and keeps the richer version.</span></div>
              <div className="guide-mini"><strong>Reflection</strong><span>Reads recent episodes and forms a higher-level insight.</span></div>
              <div className="guide-mini"><strong>Trash and purge</strong><span>Moves low-value memories to trash, then permanently removes old trash.</span></div>
            </div>
            <Steps>
              <li>Open <strong>Maintenance</strong> to see the last run, reflection time and trash counts.</li>
              <li>Click <strong>Run maintenance</strong> to curate now.</li>
              <li>Click <strong>Reflect now</strong> to form a new insight from recent experience.</li>
              <li>Adjust the policy if you want memories to decay faster or slower.</li>
            </Steps>
            <p>Pinned memories are protected from decay. Maintenance also runs periodically while the app is open.</p>
          </Section>

          <Section id="subscription" title="Subscription and payment" icon={<Wallet size={18} />}>
            <p>New profiles start with a 7-day trial. Living Memory Pro is $19 per 30 days, paid on Solana mainnet. There is no automatic card charge.</p>
            <Steps>
              <li>Open <strong>Subscription</strong>.</li>
              <li>Connect a Solana wallet that holds enough SOL.</li>
              <li>Approve the transfer in your wallet.</li>
              <li>Living Memory verifies the on-chain recipient, amount and sender before activating access.</li>
            </Steps>
            <div className="note">
              <ShieldCheck size={15} />
              <span>The service treasury address is never rendered in the interface. Payment signatures are single-use and replay-protected. Network fees are separate from the plan price.</span>
            </div>
            <p>If a payment is confirmed but access does not update, wait a few seconds and refresh. Keep the transaction signature if you need support.</p>
          </Section>

          <Section id="backup" title="Export, import and backup" icon={<Download size={18} />}>
            <p>Your memory is portable. You are not locked into this browser or this model.</p>
            <Steps>
              <li>Open <strong>Settings → Export memory</strong> to download a JSON snapshot.</li>
              <li>Store the file somewhere safe. It contains your memories, projects, sessions and maintenance history.</li>
              <li>Use <strong>Import</strong> on another device or after clearing storage.</li>
              <li>Reconnect the same identity to keep the profile consistent.</li>
            </Steps>
            <div className="note danger">
              <Upload size={15} />
              <span>Treat an export like a private diary. It is not encrypted by the app after export. Do not upload it to public services or share it with anyone you do not trust.</span>
            </div>
          </Section>

          <Section id="cloud" title="Cloud sync and teams" icon={<Cloud size={18} />}>
            <p>Cloud sync is optional. The local-first build keeps working without it; connect a deployed API to back up, restore and share memory.</p>
            <Steps>
              <li>Set <span className="mono">VITE_API_URL</span> at build time and deploy the API with PostgreSQL.</li>
              <li>Open <strong>Cloud</strong> and sign one message with a Solana wallet.</li>
              <li>Use <strong>Backup now</strong> to upload an encrypted snapshot of your local memory.</li>
              <li>Create a team, add members by wallet, and share the current agent as member or viewer.</li>
            </Steps>
            <div className="note">
              <ShieldCheck size={15} />
              <span>Backups are encrypted at rest on the server. Restoring and exporting your own memory are never paywalled. Team viewers are read-only through both the REST API and MCP.</span>
            </div>
          </Section>

          <Section id="troubleshooting" title="Troubleshooting" icon={<LifeBuoy size={18} />}>
            <div className="guide-table-wrap">
              <table className="guide-table">
                <thead><tr><th>Problem</th><th>What to do</th></tr></thead>
                <tbody>
                  <tr><td>No wallet detected</td><td>Install Phantom/Solflare, or open the site inside the wallet’s browser. Desktop extensions do not inject into every mobile browser.</td></tr>
                  <tr><td>Wallet will not sign</td><td>Use a wallet that supports message signing. Try the mobile deep link or a local account.</td></tr>
                  <tr><td>Google button unavailable</td><td>The deployment has no Google client ID. Use a device-local account or demo, or configure <span className="mono">VITE_GOOGLE_CLIENT_ID</span>.</td></tr>
                  <tr><td>Model request failed</td><td>Check the provider, model ID, API key and network. Your memory is safe; switch to Simulated in Settings to keep working.</td></tr>
                  <tr><td>Local account will not unlock</td><td>Use the exact same email label and passphrase. There is no reset. A lost passphrase means the profile cannot be recovered.</td></tr>
                  <tr><td>Memory looks empty</td><td>Confirm you are signed into the same identity and browser profile. Check the trash filter in Memory.</td></tr>
                  <tr><td>Payment verified but locked</td><td>Wait for confirmation, refresh, and check that the connected wallet is the sender.</td></tr>
                  <tr><td>Page looks stale after an update</td><td>Hard-refresh the page so the new asset bundle loads.</td></tr>
                </tbody>
              </table>
            </div>
          </Section>

          <Section id="privacy" title="Privacy and security" icon={<ShieldCheck size={18} />}>
            <p>Living Memory is local-first. The browser keeps an encrypted memory snapshot in IndexedDB with a non-extractable AES-GCM key. The key cannot be exported by JavaScript.</p>
            <ul className="guide-list">
              <li>LLM API keys are encrypted on this device and never shown again after saving.</li>
              <li>Wallet sign-in uses a signed message, never a private key or seed phrase.</li>
              <li>Memory exports are plaintext JSON: protect them yourself.</li>
              <li>Cloud model providers receive the context needed for a reply. Read their retention policies.</li>
              <li>The optional self-hosted API encrypts server snapshots with AES-256-GCM and refuses production startup without its secrets.</li>
              <li>Never share your passphrase, API key, wallet seed phrase or exported memory file.</li>
            </ul>
            <div className="note">
              <ShieldCheck size={15} />
              <span>For the full threat model and deployment guidance, read <span className="mono">SECURITY.md</span> in the repository. For the product and protocol design, open the Whitepaper.</span>
            </div>
            {showDashboardLinks && (
              <div className="row wrap" style={{ gap: 8 }}>
                <button className="btn btn-ghost btn-sm" onClick={() => setView('whitepaper')}>Read the whitepaper <ArrowRight size={13} /></button>
                <button className="btn btn-ghost btn-sm" onClick={() => setView('subscription')}>Manage subscription</button>
              </div>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}

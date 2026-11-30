import type { ReactNode } from 'react';
import {
  ArrowDown,
  ArrowRight,
  Brain,
  CheckCircle2,
  Cloud,
  Code2,
  Database,
  FileText,
  Fingerprint,
  GitBranch,
  Globe,
  Layers,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { APP } from '../lib/config';
import { useApp } from '../store';

function WpSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="wp-section" id={`wp-${id}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function WhitepaperView({ publicMode = false }: { publicMode?: boolean }) {
  const { config, setView } = useApp();
  const showLinks = !!config && !publicMode;

  return (
    <div className={publicMode ? 'doc-shell' : 'stack'} style={{ gap: 18 }}>
      <div className="section-title">
        <div>
          <h1>Living Memory whitepaper</h1>
          <p>A durable, self-curating memory layer for autonomous agents — local-first, model-agnostic and Solana-native.</p>
        </div>
        <span className="pill"><FileText size={13} /> v{APP.version} · English</span>
      </div>

      <div className="wp-layout">
        <aside className="guide-toc card">
          <div className="card-head"><h3>Contents</h3></div>
          <nav>
            {[
              ['abstract', 'Abstract'],
              ['problem', 'The problem'],
              ['principles', 'Design principles'],
              ['architecture', 'System architecture'],
              ['memory', 'Memory model'],
              ['lifecycle', 'Memory lifecycle'],
              ['agent', 'Agent continuity'],
              ['workflow', 'End-to-end workflow'],
              ['security', 'Security and privacy'],
              ['payments', 'Payments and access'],
              ['deployment', 'Deployment and self-hosting'],
              ['limits', 'Limitations'],
              ['roadmap', 'Roadmap'],
              ['secrets', 'Public information policy'],
            ].map(([id, label]) => (
              <a className="guide-toc-link" href={`#wp-${id}`} key={id}>{label} <ArrowRight size={12} /></a>
            ))}
          </nav>
          {showLinks && (
            <button className="btn btn-primary btn-sm" style={{ marginTop: 14 }} onClick={() => setView('guide')}>
              <Sparkles size={14} /> Read the user guide
            </button>
          )}
        </aside>

        <article className="wp-body">
          <div className="wp-hero">
            <div className="wp-mark"><Brain size={26} /></div>
            <div>
              <div className="faint tiny">LIVING MEMORY · WHITEPAPER</div>
              <h2 style={{ fontSize: 24, marginTop: 4 }}>The mind layer for autonomous agents</h2>
              <p className="muted" style={{ marginTop: 6 }}>
                Memory should outlive the model, the session and the device. Living Memory is an open, portable memory and continuity layer for AI agents.
              </p>
            </div>
          </div>

          <WpSection id="abstract" title="Abstract">
            <p>Most AI agents are amnesiac. A conversation ends, the context window is discarded, and the next session starts from zero. Vector databases help retrieve text, but retrieval alone is not memory: an agent also needs to decide what matters, connect related ideas, forget noise, resolve contradictions, and hand work to a different model without losing the thread.</p>
            <p>Living Memory is a local-first memory engine and user-facing workspace that gives an agent a durable, self-curating mind. It stores typed memories across four networks, recalls them with hybrid ranking, maintains them through decay, deduplication, reflection and trash, and exposes the whole process in a transparent activity dashboard. The agent can switch models, end a session and return later with its memory, project state and identity intact.</p>
            <p>The project is open source, model-agnostic and designed to be portable. A browser can run it with no backend; an optional self-hosted API adds accounts and encrypted server snapshots. A Solana payment gate unlocks the Pro workspace without custodial accounts.</p>
          </WpSection>

          <WpSection id="problem" title="The problem">
            <div className="wp-grid">
              <div className="wp-card"><h3>Context is not memory</h3><p>A larger context window delays forgetting; it does not decide what deserves to persist. Uncurated context becomes noisy, expensive and contradictory.</p></div>
              <div className="wp-card"><h3>Models are replaceable</h3><p>Users switch models as quality, price and privacy needs change. Continuity should belong to the user, not to a single vendor’s chat history.</p></div>
              <div className="wp-card"><h3>Sessions end abruptly</h3><p>Important decisions and next steps disappear when a chat closes. A summary is not enough without structured project state.</p></div>
              <div className="wp-card"><h3>Trust requires transparency</h3><p>If an agent claims to remember, the user should be able to inspect what was retained, changed, merged, forgotten and why.</p></div>
            </div>
          </WpSection>

          <WpSection id="principles" title="Design principles">
            <ul className="wp-list">
              <li><strong>Local-first.</strong> The default deployment needs no account or server. Memory is encrypted in the browser and remains under the user’s control.</li>
              <li><strong>Model-agnostic.</strong> Memory is stored independently of any LLM. The same mind can use a simulated model, a local model or a hosted provider.</li>
              <li><strong>Curated, not accumulated.</strong> Retention, deduplication, decay, contradiction handling and reflection are first-class operations.</li>
              <li><strong>Portable by design.</strong> A single JSON snapshot contains the mind: memories, links, projects, sessions, maintenance history and agent identity.</li>
              <li><strong>Transparent.</strong> Every automated action appears in a human-readable activity trail.</li>
              <li><strong>Least authority.</strong> Wallet sign-in proves ownership with a message signature. Private keys and seed phrases never touch the application.</li>
              <li><strong>No secrets in public artifacts.</strong> The interface, documentation and whitepaper never expose treasury addresses, server secrets, API keys or private credentials.</li>
            </ul>
          </WpSection>

          <WpSection id="architecture" title="System architecture">
            <div className="wp-flow">
              <div className="wp-node"><Globe size={18} /><strong>Web workspace</strong><span>React 19 + Vite SPA</span></div>
              <ArrowDown size={16} className="wp-arrow" />
              <div className="wp-node"><Brain size={18} /><strong>Memory engine</strong><span>Retain · recall · maintain</span></div>
              <ArrowDown size={16} className="wp-arrow" />
              <div className="wp-node"><Database size={18} /><strong>Encrypted storage</strong><span>IndexedDB · optional SQL</span></div>
            </div>
            <h3 className="guide-subhead">Browser mode</h3>
            <p>The default app runs entirely in the browser. The memory engine holds the portable state graph, the persistence adapter writes an encrypted snapshot to IndexedDB, and the UI derives views from the same state. A non-extractable AES-GCM key protects the snapshot. No backend is required.</p>
            <h3 className="guide-subhead">Optional API mode</h3>
            <p>The Fastify API adds user accounts, JWT sessions, encrypted server snapshots, wallet/Google verification, rate limits, CRUD and MCP-style tool endpoints. Server snapshots and LLM keys are encrypted at rest with a server master key. The API is optional; the static browser build remains fully usable with local accounts and the simulated model.</p>
            <h3 className="guide-subhead">Model adapters</h3>
            <p>A narrow adapter interface normalizes chat requests across OpenAI, Anthropic, Google, local OpenAI-compatible endpoints and a deterministic simulated model. The memory engine builds context before the call and retains the exchange after it. The model never owns the memory.</p>
            <h3 className="guide-subhead">Solana gate</h3>
            <p>The access layer evaluates a trial, active period, grace period or locked state. A wallet payment is verified on-chain for recipient, amount, sender and single-use signature before access is activated. In server mode the treasury address stays on the server; the browser receives only the payment instruction.</p>
          </WpSection>

          <WpSection id="memory" title="Memory model">
            <p>Living Memory separates <em>what kind</em> of memory something is from <em>which network</em> it belongs to. This keeps retrieval useful without collapsing facts, experiences and beliefs into one undifferentiated pile.</p>
            <div className="wp-grid">
              <div className="wp-card"><h3>Types</h3><p><strong>Episodic:</strong> events and conversations. <strong>Semantic:</strong> stable facts and decisions. <strong>Procedural:</strong> how-to knowledge and workflows. <strong>Feedback:</strong> preferences, corrections and opinions.</p></div>
              <div className="wp-card"><h3>Networks</h3><p><strong>World:</strong> objective project/world facts. <strong>Experience:</strong> the agent’s lived history. <strong>Observation:</strong> inferred patterns. <strong>Opinion:</strong> beliefs and preferences with confidence.</p></div>
              <div className="wp-card"><h3>Signals</h3><p>Each memory carries importance, confidence, tags, access count, recency, pin state, optional expiry, links to related memories and supersession metadata.</p></div>
              <div className="wp-card"><h3>Links</h3><p>Typed relations — refines, supersedes, derived from, contradicts and related — make the mind a graph, not a flat list.</p></div>
            </div>
            <p>Retrieval is hybrid: semantic similarity from the embedding, keyword overlap, importance, recency, reinforcement from access and tag affinity are combined into a ranked result. The agent receives a compact context assembled from relevant memories, recent episodes, important knowledge, project state and the last session.</p>
          </WpSection>

          <WpSection id="lifecycle" title="Memory lifecycle">
            <div className="wp-steps">
              <div><span>01</span><strong>Ingest</strong><p>Content is embedded, tagged and scored for importance and confidence. Explicit “remember” requests receive higher importance.</p></div>
              <div><span>02</span><strong>Deduplicate</strong><p>Near-identical memories are merged using cosine similarity plus token overlap; the richer content and combined tags are kept.</p></div>
              <div><span>03</span><strong>Resolve contradictions</strong><p>A newer belief about the same subject can supersede an older one, preserving the link and history instead of silently deleting it.</p></div>
              <div><span>04</span><strong>Recall</strong><p>Hybrid ranking selects relevant context, touching access counts and reinforcement so useful memories stay strong.</p></div>
              <div><span>05</span><strong>Maintain</strong><p>Importance decays over time; low-value memories move to trash; old trash is purged; pinned memories are protected.</p></div>
              <div><span>06</span><strong>Reflect</strong><p>Recent episodes are synthesized into a higher-level observation, creating new knowledge rather than only storing transcripts.</p></div>
            </div>
            <div className="note">
              <RefreshCw size={15} />
              <span>Maintenance is visible and reversible where possible. Trash can be restored before purge, and every pass is recorded in the activity trail.</span>
            </div>
          </WpSection>

          <WpSection id="agent" title="Agent continuity">
            <p>An agent identity is separate from the model. It owns a user identity, a display name, a provider label, a memory space and project threads. Switching from one model to another changes the reasoning engine, not the mind.</p>
            <p>A working session groups messages and memories. Ending a session with a summary adds a durable handoff. Project state stores the last task, next step, files and notes. Together these allow a future agent — possibly on a different device or model — to resume work with context instead of a blank prompt.</p>
            <p>The activity dashboard makes this continuity auditable: identity creation, retained memories, project changes, session starts and ends, maintenance passes, conversation turns and subscription changes all appear in one timeline.</p>
          </WpSection>

          <WpSection id="workflow" title="End-to-end workflow">
            <div className="wp-steps">
              <div><span>01</span><strong>Connect</strong><p>The user chooses a wallet, Google, device-local account or demo. The app resolves a stable user identity and loads the matching profile.</p></div>
              <div><span>02</span><strong>Configure</strong><p>The user names the agent and selects a model. API keys are encrypted before local storage; local endpoints need no key.</p></div>
              <div><span>03</span><strong>Converse</strong><p>The engine builds context, calls the adapter, returns a reply and retains the exchange plus any explicit facts, preferences or decisions.</p></div>
              <div><span>04</span><strong>Structure work</strong><p>Projects capture current state and next steps. Sessions capture focused periods of work and end with a summary.</p></div>
              <div><span>05</span><strong>Curate</strong><p>Maintenance decays, merges, trashes and reflects. Pinned and important memories survive. The user can inspect and correct everything.</p></div>
              <div><span>06</span><strong>Continue anywhere</strong><p>Export the mind as a portable snapshot, import it elsewhere, reconnect the identity and resume with another model.</p></div>
            </div>
          </WpSection>

          <WpSection id="security" title="Security and privacy">
            <div className="wp-grid">
              <div className="wp-card"><ShieldCheck size={18} /><h3>Local encryption</h3><p>The browser snapshot is encrypted with AES-GCM using a non-extractable key held by the browser. A stolen IndexedDB dump alone does not reveal memory.</p></div>
              <div className="wp-card"><KeyIcon /><h3>Secret handling</h3><p>LLM keys are encrypted at rest and never rendered after saving. Wallet sign-in uses a signed message; seed phrases and private keys are never requested.</p></div>
              <div className="wp-card"><Lock size={18} /><h3>Server hardening</h3><p>The optional API uses HMAC JWTs, strict CORS, rate limits, secure headers, encrypted snapshots and refuses production startup without required secrets.</p></div>
              <div className="wp-card"><Fingerprint size={18} /><h3>Payments</h3><p>On-chain verification checks recipient, amount, sender and a single-use signature. Replay attempts are rejected. The treasury address is not exposed by the UI.</p></div>
            </div>
            <h3 className="guide-subhead">Threat model summary</h3>
            <ul className="wp-list">
              <li><strong>Malicious web content</strong> is treated as untrusted; the UI avoids raw HTML injection and enforces a strict content security policy.</li>
              <li><strong>Stolen device or browser profile</strong> is outside the local threat boundary once the browsing session is unlocked. Use device encryption and sign out on shared devices.</li>
              <li><strong>Cloud model providers</strong> receive the prompt context needed for a reply. Use a local model for maximum privacy.</li>
              <li><strong>Exported snapshots</strong> are plaintext JSON by design for portability. They must be protected like a private diary.</li>
              <li><strong>Compromised server secrets</strong> can decrypt server-side snapshots. Rotate keys and re-encrypt before rotation.</li>
            </ul>
          </WpSection>

          <WpSection id="payments" title="Payments and access">
            <p>Living Memory Pro is priced at $19 per 30 days with a 7-day trial and a 3-day grace period. Payment is a wallet-approved SOL transfer on Solana mainnet-beta. There is no custodial balance and no automatic card charge.</p>
            <p>The access evaluator returns one of four states: trial, active, grace or locked. A payment is accepted only after the transaction is confirmed and verified against the expected recipient, minimum amount and sender. Each signature is recorded once to prevent replay across accounts. The UI never renders the service treasury address; it is configuration, not product content.</p>
            <p>Full on-chain recurring billing via Solana Subscriptions is documented as a future path. The current flow is an explicit renewal transfer approved by the wallet each period.</p>
          </WpSection>

          <WpSection id="deployment" title="Deployment and self-hosting">
            <div className="wp-grid">
              <div className="wp-card"><Code2 size={18} /><h3>Static build</h3><p>Build with Vite and host on GitHub Pages, any static host or a CDN. No server is required for local-first use.</p></div>
              <div className="wp-card"><Cloud size={18} /><h3>API + database</h3><p>Run the Fastify API with SQLite or PostgreSQL. Provide JWT, master-key and treasury configuration through environment secrets.</p></div>
              <div className="wp-card"><Layers size={18} /><h3>Docker</h3><p>The repository includes a multi-stage Docker image and nginx configuration with the same security headers and SPA fallback.</p></div>
              <div className="wp-card"><GitBranch size={18} /><h3>CI</h3><p>GitHub Actions run typecheck, engine/API/auth/payment tests, security checks, production build and Pages deployment.</p></div>
            </div>
            <p>Operators should terminate TLS, keep secrets out of source control, restrict CORS, monitor payment verification, back up the database, and rotate keys with a documented re-encryption procedure. The public demo can run without any secrets by using the simulated model and local identity.</p>
          </WpSection>

          <WpSection id="limits" title="Limitations">
            <ul className="wp-list">
              <li>Browser storage is per origin and per browser profile. Clearing site data removes the local mind unless it was exported.</li>
              <li>Device-local accounts have no passphrase recovery. This is a deliberate trade-off for local sovereignty.</li>
              <li>Embeddings are lightweight and deterministic in the local build; they are not a substitute for a large hosted embedding model.</li>
              <li>Cloud model quality and privacy depend on the selected provider and its retention policy.</li>
              <li>Payments are explicit transfers, not seamless recurring subscriptions. Renewal requires wallet approval.</li>
              <li>Real wallet-extension behavior varies by wallet and browser; mobile users may need the wallet’s in-app browser.</li>
              <li>The project is early software. Treat it as a transparent prototype, not a custody or compliance product.</li>
            </ul>
          </WpSection>

          <WpSection id="roadmap" title="Roadmap">
            <div className="wp-grid">
              <div className="wp-card"><h3>Near term</h3><p>Deeper activity filters, guided first-run checklist, richer reflection and clearer model diagnostics.</p></div>
              <div className="wp-card"><h3>Memory</h3><p>Stronger graph exploration, contradiction review, memory citations and team-shared but encrypted spaces.</p></div>
              <div className="wp-card"><h3>Agents</h3><p>MCP tool access, multi-agent handoff, scheduled reflection and portable signed memory bundles.</p></div>
              <div className="wp-card"><h3>Payments</h3><p>Optional on-chain subscriptions, multi-month plans and verifiable renewal receipts without exposing treasury data.</p></div>
            </div>
          </WpSection>

          <WpSection id="secrets" title="Public information policy">
            <div className="note warn">
              <Lock size={15} />
              <span>This whitepaper and the public site intentionally omit secret material: treasury addresses, private keys, wallet seed phrases, JWT signing secrets, master encryption keys, LLM API keys, agent/heir secrets and production credentials. Configuration values are supplied through environment secrets by the operator. Payment verification is described by behavior, not by publishing live credentials.</span>
            </div>
            <p>Public artifacts may describe security mechanisms, data flows and limits. They must never contain values that would let a reader move funds, decrypt another user’s data, impersonate a server or access a third-party account.</p>
            <div className="row wrap" style={{ gap: 8 }}>
              <a className="btn btn-ghost btn-sm" href={`${APP.repo}/blob/main/WHITEPAPER.md`} target="_blank" rel="noreferrer">
                <FileText size={14} /> Full markdown <ArrowRight size={13} />
              </a>
              <a className="btn btn-ghost btn-sm" href={`${APP.repo}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">
                <ShieldCheck size={14} /> Security model
              </a>
              <a className="btn btn-ghost btn-sm" href={APP.repo} target="_blank" rel="noreferrer">
                <Code2 size={14} /> Source code
              </a>
            </div>
            <div className="faint tiny" style={{ marginTop: 14 }}>
              <CheckCircle2 size={12} /> Living Memory · MIT License · v{APP.version} · This document is educational and does not constitute financial or legal advice.
            </div>
          </WpSection>
        </article>
      </div>
    </div>
  );
}

function KeyIcon() {
  return <Wallet size={18} />;
}

# Living Memory Whitepaper

**The mind layer for autonomous agents**

Version 0.1.0 · English · MIT License

Living Memory is an open, local-first memory and continuity layer for AI agents. It gives an agent durable, self-curating memory that outlives a chat session, a model choice and a device, while keeping the user in control of what is retained and what is forgotten.

This document explains the product, architecture and workflow. It intentionally contains no treasury address, private key, seed phrase, API key, JWT secret, master encryption key, agent/heir secret or production credential.

---

## 1. Abstract

Most AI agents are amnesiac. A conversation ends, the context window is discarded, and the next session starts from zero. Vector databases help retrieve text, but retrieval alone is not memory. An agent also needs to decide what matters, connect related ideas, forget noise, resolve contradictions and hand work to a different model without losing the thread.

Living Memory is a local-first memory engine and user-facing workspace that provides:

- typed memories across four networks;
- hybrid recall using similarity, keywords, importance, recency, reinforcement and tags;
- self-curation through deduplication, supersession, decay, trash, purge and reflection;
- project and session continuity across models;
- a transparent activity dashboard showing what the agent did;
- encrypted browser storage with an optional self-hosted API;
- a Solana-native payment gate for the Pro workspace;
- portable export and import of the entire mind.

The default build runs entirely in the browser. No backend, account password or hosted service is required. The optional API adds accounts, encrypted server snapshots, provider-backed embeddings, and team RBAC with audit history for multi-device or team deployments.

---

## 2. The problem

### 2.1 Context is not memory

A larger context window delays forgetting; it does not decide what deserves to persist. Uncurated context becomes noisy, expensive and contradictory. An agent that remembers everything is not necessarily an agent that remembers well.

### 2.2 Models are replaceable

Users switch models as quality, price, latency and privacy needs change. Continuity should belong to the user, not to a single vendor's chat history or a single model's context window.

### 2.3 Sessions end abruptly

Important decisions, preferences and next steps disappear when a chat closes. A transcript is not a handoff. A useful memory layer needs structured project state, session summaries and durable facts.

### 2.4 Trust requires transparency

If an agent claims to remember, the user should be able to inspect what was retained, changed, merged, forgotten and why. Memory that cannot be audited is difficult to trust and difficult to correct.

---

## 3. Design principles

1. **Local-first.** The default deployment needs no account or server. Memory is encrypted in the browser and remains under the user's control.
2. **Model-agnostic.** Memory is stored independently of any LLM. The same mind can use a simulated model, a local model or a hosted provider.
3. **Curated, not accumulated.** Retention, deduplication, decay, contradiction handling and reflection are first-class operations.
4. **Portable by design.** A single JSON snapshot contains the mind: memories, links, projects, sessions, maintenance history and agent identity.
5. **Transparent.** Every automated action appears in a human-readable activity trail.
6. **Least authority.** Wallet sign-in proves ownership with a message signature. Private keys and seed phrases never touch the application.
7. **No secrets in public artifacts.** The interface, documentation and whitepaper never expose treasury addresses, server secrets, API keys or private credentials.

---

## 4. System architecture

### 4.1 Browser mode

The default app is a React 19 + Vite static single-page application. The memory engine holds the portable state graph. The persistence adapter writes an encrypted snapshot to IndexedDB. A non-extractable AES-GCM key protects the snapshot. No backend is required.

Components:

- **Web workspace** — dashboard, memory, projects, sessions, vault, maintenance, subscription, activity, guide and whitepaper.
- **Memory engine** — retain, recall, link, update, pin, trash, restore, maintain, reflect, export and import.
- **Encrypted persistence** — IndexedDB snapshot with an application-layer encrypted envelope.
- **Model adapters** — OpenAI, Anthropic, Google, local OpenAI-compatible endpoints and a deterministic simulated model.
- **Wallet and identity layer** — Solana wallet message signing, optional Google identity, device-local PBKDF2 accounts and demo mode.

### 4.2 Optional API mode

The Fastify API adds:

- wallet/Google identity verification;
- HMAC JWT sessions;
- encrypted server-side snapshots;
- CRUD and MCP-style tool endpoints;
- rate limits, CORS controls and security headers;
- SQLite or PostgreSQL persistence;
- payment verification and subscription state.

The API is optional. The static browser build remains usable with local accounts and the simulated model.

### 4.3 Model adapters

A narrow adapter interface normalizes chat requests across providers. The memory engine builds context before the call and retains the exchange afterward. The model never owns the memory. Switching providers changes the reasoning engine, not the mind.

### 4.4 Solana gate

The access layer evaluates a trial, active period, grace period or locked state. In server mode the API issues a payment intent with a unique reference and memo, then verifies the finalized transaction for recipient, amount, sender, reference, memo and single-use signature before access is activated. Service treasury values are configuration, not public product content.

---

## 5. Memory model

Living Memory separates **what kind** of memory something is from **which network** it belongs to.

### 5.1 Types

- **Episodic** — events and conversations, including session summaries.
- **Semantic** — stable facts, decisions and project knowledge.
- **Procedural** — how-to knowledge, workflows and repeatable steps.
- **Feedback** — preferences, corrections and opinions with confidence levels.

### 5.2 Networks

- **World** — objective facts about the project or world.
- **Experience** — the agent's lived history and episodic traces.
- **Observation** — patterns inferred from more than one event.
- **Opinion** — beliefs and preferences that may change.

### 5.3 Signals

Each memory carries:

- content and embedding;
- importance and confidence;
- tags and access count;
- creation and last-access timestamps;
- pin state and optional expiry;
- trash/supersession status;
- optional session and project association;
- links to related memories.

### 5.4 Links

Typed relations make the mind a graph rather than a flat list:

- `refines`
- `supersedes`
- `derived_from`
- `contradicts`
- `related`

### 5.5 Recall

Recall is hybrid. It combines semantic similarity, keyword overlap, importance, recency, reinforcement from access and tag affinity into a ranked result. The agent receives a compact context assembled from relevant memories, recent episodes, important knowledge, project state and the last session.

---

## 6. Memory lifecycle

1. **Ingest.** Content is embedded, tagged and scored for importance and confidence. Explicit "remember" requests receive higher importance.
2. **Deduplicate.** Near-identical memories are merged using cosine similarity plus token overlap. The richer content and combined tags are kept.
3. **Resolve contradictions.** A newer belief about the same subject can supersede an older one, preserving the link and history instead of silently deleting it.
4. **Recall.** Hybrid ranking selects relevant context, touching access counts and reinforcement so useful memories stay strong.
5. **Maintain.** Importance decays over time. Low-value memories move to trash. Old trash is purged. Pinned memories are protected.
6. **Reflect.** Recent episodes are synthesized into a higher-level observation, creating new knowledge rather than only storing transcripts.

Maintenance is visible and reversible where possible. Trash can be restored before purge, and every pass is recorded in the activity trail.

---

## 7. Agent continuity

An agent identity is separate from the model. It owns:

- a user identity;
- a display name;
- a provider label;
- a memory space;
- project threads;
- sessions.

A working session groups messages and memories. Ending a session with a summary adds a durable handoff. Project state stores the last task, next step, files and notes. Together these allow a future agent — possibly on a different device or model — to resume work with context instead of a blank prompt.

The activity dashboard makes this continuity auditable. Identity creation, retained memories, project changes, session starts and ends, maintenance passes, conversation turns and subscription changes appear in one timeline.

---

## 8. End-to-end workflow

1. **Connect.** The user chooses a wallet, Google, device-local account or demo. The app resolves a stable user identity and loads the matching profile.
2. **Configure.** The user names the agent and selects a model. API keys are encrypted before local storage. Local endpoints need no key.
3. **Converse.** The engine builds context, calls the adapter, returns a reply and retains the exchange plus any explicit facts, preferences or decisions.
4. **Structure work.** Projects capture current state and next steps. Sessions capture focused periods of work and end with a summary.
5. **Curate.** Maintenance decays, merges, trashes and reflects. Pinned and important memories survive. The user can inspect and correct everything.
6. **Continue anywhere.** Export the mind as a portable snapshot, import it elsewhere, reconnect the identity and resume with another model.

---

## 9. Security and privacy

### 9.1 Local encryption

The browser snapshot is encrypted with AES-GCM using a non-extractable key held by the browser. The key cannot be exported by JavaScript. A stolen IndexedDB dump alone does not reveal memory.

### 9.2 Secret handling

- LLM API keys are encrypted at rest and never rendered after saving.
- Wallet sign-in uses a signed message. Seed phrases and private keys are never requested.
- Device-local accounts use PBKDF2-SHA-256 with a per-account salt and a high iteration count.
- The optional API encrypts server snapshots and LLM keys with a master-key-derived key.
- Production startup refuses to run without required server secrets.

### 9.3 Server hardening

The optional API uses HMAC JWTs, strict CORS, rate limits, secure headers, encrypted snapshots and single-use payment records. The browser build uses a strict content security policy that allows wallet extension schemes only where needed.

### 9.4 Payments

The API issues a short-lived payment intent containing a unique reference, memo, recipient and exact lamport quote. On-chain verification checks finality, recipient balance delta, amount, sender, reference, memo and a single-use signature. Replay and underpayment attempts are rejected. The treasury address is not displayed by the UI.

### 9.5 Threat model summary

- **Malicious web content** is treated as untrusted. The UI avoids raw HTML injection and enforces a strict content security policy.
- **Stolen device or browser profile** is outside the local threat boundary once the browsing session is unlocked. Use device encryption and sign out on shared devices.
- **Cloud model providers** receive the prompt context needed for a reply. Use a local model for maximum privacy.
- **Exported snapshots** are plaintext JSON by design for portability. Protect them like a private diary.
- **Compromised server secrets** can decrypt server-side snapshots. Rotate keys and re-encrypt before rotation.

### 9.6 Public information policy

Public artifacts may describe security mechanisms, data flows and limits. They must never contain values that would let a reader move funds, decrypt another user's data, impersonate a server or access a third-party account.

Intentionally excluded from this paper and the public site:

- treasury addresses
- private keys
- wallet seed phrases
- JWT signing secrets
- master encryption keys
- LLM API keys
- agent and heir secrets
- production credentials

Configuration values are supplied through environment secrets by the operator.

---

## 10. Payments and access

Living Memory Pro is priced at $19 per 30 days with a 7-day trial and a 3-day grace period. Payment is a wallet-approved SOL transfer on Solana mainnet-beta. There is no custodial balance and no automatic card charge.

The access evaluator returns one of four states:

- `trialing`
- `active`
- `grace`
- `locked`

A payment is accepted only after the API verifies the finalized transaction against the intent's recipient, exact minimum amount, sender, reference, memo and expiry window. The signature and intent are each claimed once to prevent replay. The UI never renders the service treasury address.

Full on-chain recurring billing via Solana Subscriptions is documented as a future path. The current flow is an explicit renewal transfer approved by the wallet each period.

---

## 11. Deployment and self-hosting

### 11.1 Static build

Build with Vite and host on GitHub Pages, any static host or a CDN. No server is required for local-first use.

### 11.2 API and database

Run the Fastify API with SQLite or PostgreSQL. Provide JWT, master-key and treasury configuration through environment secrets.

### 11.3 Docker

The repository includes a multi-stage Docker image and nginx configuration with the same security headers and SPA fallback.

### 11.4 CI

GitHub Actions run typecheck, engine/API/auth/payment tests, security checks, production build and Pages deployment.

Operators should terminate TLS, keep secrets out of source control, restrict CORS, monitor payment verification, back up the database, and rotate keys with a documented re-encryption procedure. The public demo can run without any secrets by using the simulated model and local identity.

---

## 12. Limitations

- Browser storage is per origin and per browser profile. Clearing site data removes the local mind unless it was exported.
- Device-local accounts have no passphrase recovery. This is a deliberate trade-off for local sovereignty.
- Embeddings are lightweight and deterministic in the local build; they are not a substitute for a large hosted embedding model.
- Cloud model quality and privacy depend on the selected provider and its retention policy.
- Payments are explicit transfers, not seamless recurring subscriptions. Renewal requires wallet approval.
- Real wallet-extension behavior varies by wallet and browser. Mobile users may need the wallet's in-app browser.
- The project is early software. Treat it as a transparent prototype, not a custody or compliance product.

---

## 13. Roadmap

- **Near term** — deeper activity filters, guided first-run checklist, richer reflection and clearer model diagnostics.
- **Memory** — stronger graph exploration, contradiction review, memory citations and team-shared but encrypted spaces.
- **Agents** — MCP tool access, multi-agent handoff, scheduled reflection and portable signed memory bundles.
- **Payments** — optional on-chain subscriptions, multi-month plans and verifiable renewal receipts without exposing treasury data.

---

## 14. Conclusion

Living Memory treats memory as infrastructure, not as a feature of one chat product. The mind belongs to the user, remains portable across models and devices, and is continuously curated rather than merely accumulated. The result is an agent that can resume real work, explain what it remembers and remain trustworthy as the underlying model changes.

---

## Links

- Repository: https://github.com/pawloblock-byte/living-memory
- Architecture: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- Security: [`SECURITY.md`](SECURITY.md)
- User guide: in-app **User guide** page
- License: MIT

*This document is educational and does not constitute financial or legal advice.*

# Living Memory

**The durable mind layer for autonomous agents.**
A local-first memory system that lets an agent remember, reflect, and resume work across sessions — without starting from zero and without surrendering its memory to a vendor.

[![CI](https://github.com/pawloblock-byte/living-memory/actions/workflows/ci.yml/badge.svg)](https://github.com/pawloblock-byte/living-memory/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e.svg)](LICENSE)
[![Live demo](https://img.shields.io/badge/live-demo-7c5cff.svg)](https://pawloblock-byte.github.io/living-memory/)

**Live demo:** https://pawloblock-byte.github.io/living-memory/

> Runs entirely in your browser with a built-in simulated model. No API key, no account, no server needed to try it. Your memories stay in IndexedDB on your device.

---

## Why

Most agents have a context window, not a memory. When the window closes they forget decisions, preferences, and unfinished work. Living Memory gives them a small, honest, open memory layer:

- **Retain** — store facts, decisions, preferences, procedures and feedback.
- **Recall** — hybrid relevance: semantic similarity + recency + importance + reinforcement + tags.
- **Reflect** — compress episodes into durable semantic knowledge.
- **Maintain** — deduplicate, detect contradictions, decay, archive and purge.
- **Resume** — reconstruct project state, last session and next step for a new agent.

It is model-agnostic, self-hostable, and readable for decades (plain JSON/SQLite, no proprietary format).

## Core model

Every memory lives on **two axes** plus a lifecycle:

| Axis | Values |
| --- | --- |
| Type | `episodic`, `semantic`, `procedural`, `feedback` |
| Network | `world` (facts), `experience` (events), `observation` (inferred), `opinion` (beliefs) |
| Lifecycle | active → superseded / trashed → purged |

- **Deduplication**: near-identical memories (cosine ≥ 0.94 **and** token Jaccard ≥ 0.7) are merged instead of piled up.
- **Contradiction handling**: a new memory supersedes an old one only when it shares a subject/tag or uses an explicit change cue (`instead`, `moved to`, `switched`, `انتقل`, `بدل`, `تغير`, `الآن`, `لم يعد`). History is never silently overwritten — the old memory is kept with a `supersededBy` pointer.
- **Forgetting is a feature**: decay lowers salience, low-value items move to trash, trash is purged after a retention window. Pinned memories are protected.

## Features

- **Browser app** — React 19 + Vite, English-only interface, dark futuristic UI, mobile-first.
- **Local-first** — all state in IndexedDB; export/import the whole mind as JSON.
- **Encrypted secrets** — LLM API keys encrypted with AES-256-GCM using a non-extractable browser `CryptoKey`; file vault encrypted the same way.
- **Bring your own model** — OpenAI, Anthropic, Google, any OpenAI-compatible local server (Ollama, LM Studio, vLLM), or the built-in simulated adapter.
- **Keyless embeddings** — the API can use a local Ollama embedding model (`EMBEDDING_PROVIDER=ollama`, `EMBEDDING_MODEL=all-minilm`), so real semantic retrieval does not require an external provider key.
- **Server mode** — Fastify API with SQLite (default) or PostgreSQL, wallet/Google auth, per-user agents, and an MCP endpoint.
- **MCP** — expose memory to Claude Code / any MCP client over JSON-RPC (`initialize`, `tools/list`, `tools/call`).
- **Agent activity dashboard** — a complete, searchable audit trail of retained memories, project changes, sessions, maintenance passes, conversations and account events.
- **Guided onboarding** — an in-app user guide covering identity, wallets, models, memory, projects, sessions, vault, maintenance, payments, backups and troubleshooting.
- **Whitepaper** — a public explanation of the memory model, architecture, security boundaries and payment flow, with no secret material.
- **Solana payments** — 7-day trial, then $19/month in server mode. Server-issued payment intents bind the exact amount, reference, memo and sender; the API verifies the finalized transaction before activation. The GitHub Pages build stays a local demo until `VITE_API_URL` is set. The treasury address is never rendered in the UI.

## Quick start (web)

```bash
git clone https://github.com/pawloblock-byte/living-memory.git
cd living-memory
npm install
npm run dev            # http://localhost:5173
```

Build a static site:

```bash
npm run build:web      # apps/web/dist
npm run build:pages    # same, with base path /living-memory/
```

Open the app and choose an identity:

- **Solana wallet** — Phantom/Solflare on desktop. On mobile, the dialog opens the site inside Phantom or Solflare's in-app browser, where the wallet provider is available.
- **Google** — the Google button appears only when `VITE_GOOGLE_CLIENT_ID` is configured; otherwise it is hidden and the local-account path is offered first.
- **Email on this device** — the default free-account path. A local account with a passphrase hashed by PBKDF2-SHA-256 (210k iterations). It works without a wallet, Google or a server, and the browser can save it like any other login.
- **Demo** — seeds a sample project, session and memories so you can see recall, reflection and resume immediately.

The current session is restored on reload. Disconnecting clears auto-login but keeps the profile and encrypted memory on the device so you can sign back in.

For Google sign-in, create an OAuth **Web application** client in Google Cloud, authorize the deployed origin (for example `https://pawloblock-byte.github.io`), and set `VITE_GOOGLE_CLIENT_ID` at build time. The live GitHub Pages demo intentionally works without it via local accounts and the demo.

## Quick start (API)

```bash
cp .env.example .env
npm run dev:api        # http://localhost:8787
curl http://localhost:8787/health
```

With no `DATABASE_URL`, data is stored in `./data/living-memory.sqlite` (via the built-in `node:sqlite`). Set `DATABASE_URL=postgres://…` for PostgreSQL.

### Auth

1. `POST /auth/nonce` → `{ nonce, message }`
2. Sign `message` with the wallet (ed25519).
3. `POST /auth/wallet` with `{ walletAddress, message, signature, nonce }` → `{ token }`
4. Send `Authorization: Bearer <token>` on every request.

Google sign-in: `POST /auth/google` with a Google ID token credential (verified against Google's `tokeninfo`; set `GOOGLE_CLIENT_ID` to enforce audience).

### Main endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | liveness + backend info |
| POST | `/auth/nonce` · `/auth/wallet` · `/auth/google` | authentication |
| GET/POST | `/agents` | list/create agents |
| GET/POST | `/agents/:id/memory` | list / recall / retain |
| GET | `/agents/:id/memory/:mid` | one memory + links |
| POST | `/agents/:id/memory/:mid/pin\|trash\|restore\|purge` | lifecycle |
| GET | `/agents/:id/memory?query=…` | recall |
| GET | `/agents/:id/context?query=…` | prompt-ready context block |
| GET | `/agents/:id/resume` | project + session handoff |
| POST | `/agents/:id/chat` | chat with memory injection |
| POST/GET | `/agents/:id/maintenance/run\|reflect\|logs` | maintenance |
| GET/POST | `/agents/:id/projects`, `/sessions` | projects and sessions |
| GET | `/agents/:id/export` | export one agent's mind (JSON) |
| GET/POST | `/subscription`, `/subscription/activate` | trial + on-chain activation |
| POST | `/mcp` | MCP JSON-RPC endpoint |

### MCP client config

```json
{
  "mcpServers": {
    "living-memory": {
      "url": "https://your-host/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

Tools: `living_memory_retain`, `living_memory_recall`, `living_memory_reflect`, `living_memory_resume`, `living_memory_context`, `living_memory_stats`.

## Self-hosting with Docker

```bash
cp .env.example .env
# set JWT_SECRET, MASTER_KEY, TREASURY_ADDRESS, POSTGRES_PASSWORD and VITE_API_URL
docker compose up --build
```

- Web: http://localhost:8080
- API: http://localhost:8787

The compose file runs PostgreSQL by default, the API against it, and the web app behind nginx. Change `POSTGRES_PASSWORD` before exposing the stack; set `DATABASE_URL` to use an external database. On a single node without a managed Postgres, set `PGLITE_PATH=./data/pglite` to run the same PostgreSQL schema through embedded PGlite (one API process only). See [ARCHITECTURE.md](ARCHITECTURE.md) and [SECURITY.md](SECURITY.md).

### Managed deployment (Render + Neon)

[`render.yaml`](render.yaml) deploys the API as a Docker web service on Render's free plan, and [`Dockerfile`](Dockerfile) builds the monorepo API. It expects one external PostgreSQL URL, for example a free Neon project.

1. Create a free project at [Neon](https://console.neon.tech) and copy its **direct** connection string (`postgresql://...?sslmode=require`).
2. Open the Render Blueprint: https://render.com/deploy?repo=https://github.com/pawloblock-byte/living-memory
3. When Render prompts for `DATABASE_URL`, paste the Neon string. `MASTER_KEY` and `JWT_SECRET` are generated by Render; treasury, RPC and CORS are already set in `render.yaml`.
4. Copy the service URL (`https://<name>.onrender.com`) and set it as the `VITE_API_URL` repository variable so the Pages build talks to the API.

The free Render instance sleeps after inactivity, so the first request after idle can take up to a minute. The API creates its schema on first boot; no migration step is needed. To switch to real embeddings, set `EMBEDDING_PROVIDER` and its key (or move to a host that can run Ollama) after the core deployment is verified.

## Payments — honest version

- The product is **7 days free**, then **$19 / 30 days**.
- Payment is a plain SOL transfer to the project treasury on **Solana mainnet-beta**, approved in the user's wallet.
- The browser builds the transfer, the wallet signs it, then the server independently verifies the transaction (`getTransaction`) for recipient, amount and sender before activating the subscription. Client claims are never trusted.
- The treasury address is configuration, not UI. It is never rendered in the product.
- **Static demo vs. enforcement:** the GitHub Pages build activates the subscription locally to demonstrate the flow; it is not a payment boundary. Only the API verifies the transaction on-chain before activation.
- **Not implemented yet:** fully automatic on-chain recurring billing through the Solana Subscriptions program. Current activation is per period; renewal is a new verified payment. This is stated plainly instead of pretending otherwise.

## Security model

Security is layered, and the limits are stated instead of hidden.

**Client (web)**
- The entire memory snapshot is encrypted at rest with AES-256-GCM using a non-extractable `CryptoKey`. Raw IndexedDB no longer contains readable memories; legacy plaintext snapshots migrate automatically.
- A strict Content-Security-Policy is injected into the production HTML: no `unsafe-eval`, no inline scripts, no remote JavaScript. Only Google Identity Services is allowed, for sign-in, plus extension schemes (`chrome-extension:`, `moz-extension:`, `safari-web-extension:`) so wallet providers can inject without requiring `unsafe-inline`.
- The Google Fonts stylesheet and all other third-party assets were removed; the UI uses the system font stack and works offline. Google Sign-In may load its own button font from Google.
- No `dangerouslySetInnerHTML`, `innerHTML`, `eval` or `new Function` in application code; `npm run security:check` fails CI if one appears or if the CSP weakens.
- LLM keys and vault files are encrypted with the same non-extractable key.
- Local email accounts store only a random salt and a PBKDF2-SHA-256 hash of the passphrase; the passphrase is never stored or transmitted. This is device-local convenience auth, not a substitute for device lock or full-disk encryption.

**Server**
- Helmet security headers, per-route rate limits (auth/payment), 1 MB body limit and request timeouts.
- Single-use nonces with an atomic claim, ed25519 signature verification, HMAC JWTs, and production startup refuses to run without `JWT_SECRET` and `MASTER_KEY`.
- Explicit CORS allowlist in production (`CORS_ORIGINS`); ownership checks on every agent route.
- Payments use server-issued intents: a unique reference and memo bind one finalized transaction to one account, one amount and one 30-day period. The API rejects replays, underpayment, wrong senders, expired quotes and reused signatures.
- The server memory snapshot is AES-256-GCM encrypted with `MASTER_KEY` before it reaches SQLite/PostgreSQL; legacy rows migrate on load.

**Honest limits — read this**
- No browser app can fully protect against **active XSS** or a **malicious extension** running in the same origin. A non-extractable key cannot be exported, but injected code can call the app's own decrypt functions while the page is open. Encryption protects data at rest (stolen disk/backup, casual inspection), not a compromised live session.
- Anyone with **physical access** and an unlocked browser profile can read the decrypted session. Use full-disk encryption, a separate browser profile, and lock your device.
- **GitHub Pages cannot send custom HTTP headers.** The meta CSP covers script execution there, but `frame-ancestors`/HSTS/COOP require a real server. The included nginx image sets the full set; use it (or Cloudflare) for a hardened deployment.
- Wallet extensions inject provider scripts by design; only install reputable wallets and keep them updated.

See [SECURITY.md](SECURITY.md) for the full threat model and deployment checklist.

## Documentation

- [Pricing and paid MVP](PRICING.md)
- [User guide](https://pawloblock-byte.github.io/living-memory/) — open the **User guide** page in the live app.
- [Whitepaper](WHITEPAPER.md) — product, memory model, architecture, security and payments.
- [Architecture](ARCHITECTURE.md) — engine, API and data flow.
- [Security](SECURITY.md) — threat model and deployment checklist.

## Repository layout

```
apps/web            React SPA (local-first, static-deployable)
apps/api            Fastify API, SQLite/Postgres, MCP
packages/memory-engine   retention, recall, reflection, maintenance
packages/solana-gate     plan, access states, on-chain payment verification
packages/llm-adapters    OpenAI/Anthropic/Google/local/simulated adapters
packages/shared-types    shared domain types
```

## Paid MVP (server mode)

The paid product is the API, not the static site. To enable real subscriptions:

1. Deploy `apps/api` with PostgreSQL and persistent object storage.
2. Set `DATABASE_URL` (or `PGLITE_PATH` for a single-node embedded PostgreSQL), `MASTER_KEY`, `JWT_SECRET`, `TREASURY_ADDRESS`, `SOLANA_RPC` and `CORS_ORIGINS` on the API host.
3. Build the web app with `VITE_API_URL=https://api.example.com`.
4. Open **Subscription**, sign in with a Solana wallet, and approve the quoted payment. The API verifies the finalized transaction, then activates 30 days.

Without `VITE_API_URL` the web app runs in local demo mode and says so on the Subscription page. It never pretends a device-local activation is a server payment.

## Production deployment and scale

The server keeps one in-memory engine per user and persists that shard as an
encrypted snapshot plus a small append-only journal. Retains write a few KB
instead of re-encrypting the whole shard; a full snapshot compacts the journal
every `ENGINE_JOURNAL_COMPACT_EVERY` patches and on shutdown/eviction. It is
designed for **one API writer per user**. The shipped production profile runs
Postgres, one API writer, an Nginx edge and the static web app:

```bash
cp .env.example .env          # fill MASTER_KEY, JWT_SECRET, TREASURY_ADDRESS, CORS_ORIGINS, POSTGRES_PASSWORD
docker compose -f deploy/docker-compose.prod.yml up -d --build
docker compose -f deploy/docker-compose.prod.yml logs -f api
```

- `deploy/nginx.conf` uses consistent hashing on the bearer token as a safe
  default for one device per user. Keep **one API replica** unless you add
  user-aware sticky routing (`JWT sub`) or a shared writer; two API writers can
  overwrite the same user shard.
- Scale vertically first (CPU + Postgres). The engine is CPU-bound on
  serialization/encryption per shard; per-user sharding keeps that cost bounded.
- Tune `PG_POOL_MAX`, `ENGINE_MAX_SHARDS` and `ENGINE_IDLE_EVICT_MS` for the box.
  Idle shards are flushed and evicted after `ENGINE_IDLE_EVICT_MS`.
- `deploy/backup-postgres.sh` writes gzipped logical backups and prunes old ones;
  run it from cron and copy backups off the host.
- Health endpoints: `/live` (process), `/ready` (database), `/health` (summary).
  `/metrics` is private unless `METRICS_PUBLIC=1` or `METRICS_TOKEN` is set.
- Put TLS in front of the edge (Caddy, Cloudflare Tunnel, or your load balancer).
  `TRUST_PROXY=1` is already set in the production profile.

Local load baseline on this Android/PRoot device (SQLite, in-process journal,
20 concurrent clients), 50 independent users/agents:

- retain: **~718 req/s**, p50 26 ms, p99 59 ms
- recall: **~394 req/s**, p50 47 ms, p99 101 ms
- health: ~2.6k req/s; snapshot list: ~2.3k req/s

A single agent grown to ~2,300 memories is the pathological case (dedup/recall
scan grows linearly): ~225 writes/s at p50 84 ms and ~60–100 recalls/s. That is
why the production profile shards by user and caps `MEMORY_WRITE_RPM`. See
`scripts/loadtest.mjs` (`USERS=50` for the multi-tenant profile):

```bash
BASE_URL=http://127.0.0.1:8787 USERS=50 CONCURRENCY=20 DURATION=10 node scripts/loadtest.mjs
```

**Honest scaling limit:** recalls still scan the user’s vectors linearly, and a
very large single agent (100k memories) makes that scan slow. Keep per-agent
counts bounded, run maintenance regularly, and shard by user. pgvector/HNSW
indexing is the next step for six-figure per-agent recall volume; writes are
already incremental.

## Development

```bash
npm run typecheck
npm test             # memory engine + encrypted persistence + API + payment intents + local auth
npm run test:solana  # access states + on-chain payment verification
npm run build:web
npm run security:check  # DOM sinks, cleartext URLs, production CSP
```

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT © Living Memory contributors. See [LICENSE](LICENSE).


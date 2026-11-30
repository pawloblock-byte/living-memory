# Architecture

Living Memory is a small set of orthogonal pieces. The same engine runs in the browser (IndexedDB) and on the server (SQLite/PostgreSQL). The UI never depends on the API; the API is for multi-device, team and MCP use.

```
┌──────────────────────────┐        ┌──────────────────────────┐
│ apps/web (React SPA)     │        │ apps/api (Fastify)       │
│ local-first, offline     │        │ auth, MCP, persistence   │
│ IndexedDB snapshot       │        │ SQLite or PostgreSQL     │
└────────────┬─────────────┘        └────────────┬─────────────┘
             │                                   │
             └──────────────┬────────────────────┘
                            ▼
              packages/memory-engine
        retain · recall · reflect · maintain · resume
                            │
          ┌─────────────────┼──────────────────┐
          ▼                 ▼                  ▼
  packages/shared-types  solana-gate      llm-adapters
```

## Packages

### `packages/shared-types`
Pure domain types: `Memory`, `Project`, `Session`, `Agent`, `EngineState`, `RetainInput`, `RecallOptions`, `ResumeContext`, `Subscription`, plus `DEFAULT_MAINTENANCE_CONFIG`. No runtime dependencies.

### `packages/memory-engine`
The core. Pure TypeScript, no I/O except an injectable `Persistence` and optional `Embedder`/`Summarizer`.

**Persistence** is a single snapshot: `load(): EngineState` and `save(state)`. This makes export/import trivial and works identically over IndexedDB, memory, SQLite or PostgreSQL. `IndexedDbPersistence` accepts an injected `Encryptor`, so the browser stores the snapshot as an AES-256-GCM envelope and transparently migrates legacy plaintext. Large deployments can replace it with a row-per-memory adapter without touching the engine API.

**Retain pipeline**
1. Normalize content, tags and subject.
2. Compute a deterministic 1536-dim hashed embedding, or use the configured OpenAI/Gemini/Ollama embedder injected by the API.
3. **Dedup**: compare against active semantic candidates using cosine ≥ `dedupCosine` (0.94) and token Jaccard ≥ `dedupJaccard` (0.7). Near-identical → merge (longer content wins, importance/confidence raised).
4. **Supersede**: detect contradictions only with a shared subject/tag or explicit change cue. Link old → new, keep history (`supersededBy`), never delete.
5. Link related memories (`related`, `contradicts`, `supersedes`, `derived_from`, `supports`).
6. Persist.

**Recall scoring** (hybrid, normalized):
```
score = 0.55 * similarity
      + 0.15 * recency
      + 0.12 * importance
      + 0.10 * reinforcement
      + 0.08 * tagOverlap
```
Pinned items get a small boost; superseded/trashed items are excluded from normal recall. Every hit returns its score breakdown for debuggability.

**Reflection** takes unreflected episodic memories, summarises them (injected LLM summarizer or a deterministic extractive fallback), stores a semantic `observation`, and marks source episodes as reflected.

**Maintenance** is idempotent and logged: decay, auto-trash, purge trash, dedup compaction, contradiction sweep. `runMaintenance` returns typed `MaintenanceLog[]`; the UI and API surface them.

**Resume** combines active projects (state, next step, blockers), the last session summary and recalled context into a `ResumeContext` — the handoff a new agent needs to continue work.

**Context** renders a prompt-ready block separating world facts, experience, observations, opinions, procedures and open work.

### `packages/solana-gate`
Pure logic for the commercial envelope:

- `PRO_PLAN`: $19 / 30 days, 7-day trial, 3-day grace, mainnet-beta.
- `evaluateAccess(sub, now, plan)` → `trialing | active | grace | locked`, evaluated in a fixed, tested order (`active → grace → trialing → locked`).
- `createTrial`, `activateSubscription`, `markPastDue`.
- `usdToLamports(usd, solUsd)` with the caller supplying the live price.
- `verifySolTransfer`: JSON-RPC `getTransaction`, checks success, recipient, minimum lamports and sender, with retries. The server uses this — the client cannot activate itself by lying.

The treasury address is intentionally not exported to UI components. In server mode only the API needs it.

**Roadmap (not implemented):** recurring billing through the Solana Subscriptions program, so renewal is automatic on-chain. Today each period is a separately verified transfer.

### `packages/llm-adapters`
Uniform `LLMAdapter` interface with `chat(messages, options)`:

| Provider | Notes |
| --- | --- |
| `openai` | `/v1/chat/completions` |
| `anthropic` | `/v1/messages` |
| `google` | Gemini `generateContent` |
| `local` | any OpenAI-compatible base URL (Ollama, LM Studio, vLLM) |
| `mock` | deterministic simulated agent, used by the demo and tests |

`summarizeEpisodes` is the reflection bridge; it degrades to extraction when no real model is configured.

## Web app

- `src/store.tsx` — `AppProvider`: profiles (`profile:<userId>` in IndexedDB), auth (wallet, Google, device-local email, demo), onboarding, chat orchestration, subscription, export/import, hourly maintenance. The active profile is stored separately for automatic restore; disconnect clears only that pointer, preserving the profile and encrypted memory.
- `src/lib/crypto.ts` — a non-extractable AES-256-GCM `CryptoKey` held in IndexedDB encrypts the **entire engine snapshot**, LLM keys and vault files. Keys never leave the device. This protects data at rest; it cannot stop active XSS from calling decrypt while the app is open (see SECURITY.md).
- `src/lib/wallet.ts` — wallet connect, provider detection/polling, mobile wallet deep links, ed25519 signature verification, Google GIS button rendering, SOL price + payment, explorer links.
- `src/lib/localAuth.ts` — device-local email accounts: PBKDF2-SHA-256 (210k iterations, random salt), constant-time hash comparison, no passphrase storage.
- `src/lib/idb.ts` — a tiny promise wrapper over IndexedDB.
- `src/views/*` — Overview, Memory, Projects, Sessions, Vault, Maintenance, Subscription, Settings.
- `src/i18n.tsx` — English/Arabic dictionaries; `dir="rtl"` is applied automatically for Arabic; default follows the browser locale.

Static hosting (GitHub Pages) uses `GITHUB_PAGES=1` to set the `/living-memory/` base path. No server is required. The production build injects a strict CSP meta tag (no inline scripts, no eval, no third-party fonts) and CI verifies it with `scripts/security-check.mjs`. Meta CSP cannot express `frame-ancestors`; the nginx image adds the full header set.

Secrets are handled defensively: the web app uses a non-extractable key, the API encrypts with AES-256-GCM and refuses to start in production without `JWT_SECRET` and `MASTER_KEY`.

## API

Fastify + `@fastify/cors`. Two interchangeable drivers behind one interface:

- **SQLite** via `node:sqlite` (`DatabaseSync`), WAL mode, default `./data/living-memory.sqlite`.
- **PostgreSQL** via `pg` `Pool` when `DATABASE_URL` is set. `?` placeholders are rewritten to `$n`.

Tables: `memory_state` (portable JSON snapshot, AES-256-GCM sealed with `MASTER_KEY` at rest), `app_users` (wallet/google identity, encrypted LLM key), `subscriptions` (JSON per user), `nonces` (single-use, 10-minute TTL, cleaned up on use), `used_payments` (one row per on-chain signature, prevents replay across accounts), `payment_intents` (server quote, reference, memo, amount, expiry and atomic single-use claim).

Auth: single-use nonce claimed atomically (`UPDATE … WHERE used = 0`) + ed25519 signature verification (tweetnacl/bs58) or Google `tokeninfo`; HMAC-SHA256 JWT with constant-time comparison; bearer on every protected route. Every agent route checks `agent.userId === user.id` before touching memory.

Hardening: Helmet headers, 300 req/min global + 10 req/min on auth/intent routes, 1 MB body limit, 30s timeout, explicit CORS allowlist in production, generic 500 messages, and `used_payments` + `payment_intents` replay protection. `security:check` plus `npm audit` run in CI.

Secrets at rest: LLM API keys are AES-256-GCM encrypted with a key derived from `MASTER_KEY` (`v1:iv:tag:ciphertext`, base64url). Missing `MASTER_KEY` falls back to a development key and logs a warning — never do that in production.

`POST /mcp` implements MCP JSON-RPC over HTTP: `initialize`, `notifications/initialized`, `tools/list`, `tools/call`. Tool calls are ownership-checked; arguments are validated loosely and errors are returned as JSON-RPC errors.

## Data flow: a single turn

```
user message
  → recall(query)                    (hybrid scoring over active memories)
  → buildContext()                   (facts / experience / beliefs / next steps)
  → LLMAdapter.chat(system+context, user)
  → retain(episodic conversation)    (session-linked)
  → (periodically) reflect → semantic memory
  → (daily/hourly) maintenance → decay / dedup / trash
```

## Design constraints

1. **No vendor lock-in.** Open formats, exportable state, model-agnostic.
2. **Local-first.** The demo needs no backend; the backend is optional.
3. **Honest memory.** Superseded knowledge is preserved, not silently rewritten.
4. **Small core.** The engine has no networking, no framework, no database driver.
5. **Payments are verified server-side.** Never trust a client's "I paid".

## Testing

- `packages/memory-engine/test/engine.test.ts` — retention, dedup, supersession, recall, reflection, maintenance, projects, sessions, resume, export/import.
- `packages/memory-engine/test/encrypted-store.test.ts` — encrypted snapshot at rest, legacy migration, refusal without a decryptor (fake-indexeddb).
- `packages/solana-gate/test/gate.test.ts` — trial, access state ordering, activation, price conversion, payment verification paths.
- `tsc` project check covers packages + API; Vite build covers the SPA.


## Cloud sync, RBAC and embeddings (server)

The API adds `user_snapshots`, `teams`, `team_members`, `agent_shares` and `audit_log`. Snapshot creation is Pro-gated; restore and export of your own data stay free. `requireAgent` resolves an owner or team-shared role on every agent route; viewers are read-only, including MCP write tools. Team owners cannot be removed, admin changes are owner-only, and member/share changes write an audit event. The optional embedder is selected at startup from `EMBEDDING_PROVIDER`; reindexing one user rewrites only that user's vectors.

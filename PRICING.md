# Living Memory — Pricing and Paid MVP

**Principle:** the free tier builds trust; paid tiers sell managed work: sync, backup, collaboration, compliance and operations. We never paywall export of a user's own memory.

## Plans

| Plan | Price | Who it is for | What is included |
| --- | --- | --- | --- |
| **Free** | $0 forever | One person, local-first | 1 agent, local encrypted vault, portable JSON export, bring-your-own model key, community support |
| **Pro** | **$19 / month** | One person using several agents/devices | 3 agents, encrypted cloud sync, 30-version backups, provider-backed embeddings, priority support |
| **Team** | **$29 / seat / month** | Small teams sharing context | Shared memory spaces, RBAC, audit log, 90-day backups, SSO-ready, usage dashboard |
| **Enterprise** | **from $10k / year** | Regulated or private deployments | Self-hosted licence, SLA, security review, custom retention, onboarding, named operator |

Annual Pro: **$190 / year** (two months free). Team annual: **$290 / seat / year**. Taxes and on-chain network fees are separate.

## What the paid MVP sells (Pro only)

The first paid release is deliberately narrow:

1. Server-backed account linked to a Solana wallet.
2. Server-verified Solana Pay subscription for 30 days.
3. Encrypted cloud snapshot per agent (sync + restore).
4. 30-version backups with one-click restore.
5. Real embedding provider for recall, with a local fallback.
6. A visible billing ledger: quote, transaction signature, period end, renewal.

Team features are not claimed until RBAC, shared spaces and audit logs exist. Enterprise is sold as a scoped contract, not a self-serve button.

## Why users pay

- **Sync:** the same memory on laptop, phone and a second agent.
- **Backup:** recover from a lost device or cleared browser storage.
- **Better recall:** real embeddings instead of hash similarity.
- **Operations:** uptime, monitoring, restores and support.
- **Trust:** server-verified billing, audit trail and documented retention.

## Implementation status

**Shipped in this slice**

- Server-issued Solana Pay intents with unique reference + memo.
- Finalized on-chain verification: recipient, exact minimum amount, sender, reference, memo and block-time window.
- Atomic single-use claims for the signature and the intent; replay and underpayment rejected.
- 30-day Pro activation, 10-minute confirmation grace and a resumable pending payment that prevents double charging.
- Public `GET /plans`, pricing document, environment settings and tests.

**Implemented foundation (not yet marketed as launched)**

- Encrypted-at-rest server snapshots per user with list, latest, fetch, delete and restore endpoints.
- Team, membership, agent-share and audit tables plus authenticated team/member/share/audit routes.
- Viewer read-only enforcement on memory, chat, projects, sessions and MCP tools; agent owners cannot be removed.
- Embedding adapters for OpenAI, Gemini and Ollama, a provider-status endpoint and a per-user reindex endpoint.
- Free export and restore of a user's own snapshots; cloud snapshot creation requires active Pro access.

**Still required before charging the public**

- Seat billing and email/invite flow (wallet-based team invites work).
- A configured embedding provider and retrieval benchmark.
- PostgreSQL deployment, object storage, monitoring, production headers and a clean-device restore drill.

The `/plans` endpoint marks each feature as available or planned. Do not market planned features as shipped.

## Payment architecture (Solana Pay intents)

The browser never decides that a payment succeeded.

1. The authenticated wallet calls `POST /subscription/intent`.
2. The API quotes $19 in lamports, creates a unique 32-byte **reference** and a memo `lm:<intentId>`, and stores a pending intent with a 30-minute expiry.
3. The wallet signs one transaction containing:
   - the exact SOL transfer to the treasury;
   - the reference as a read-only account;
   - the intent memo.
4. The wallet calls `POST /subscription/confirm` with `intentId` and `signature`.
5. The API fetches the **finalized** transaction and verifies:
   - success and recipient balance delta;
   - exact minimum amount;
   - sender is the authenticated wallet;
   - reference and memo match the intent;
   - transaction block time is inside the intent window.
6. The API atomically claims the signature and the intent, then activates the subscription. A replay returns the existing result; a different account is rejected.

The treasury address is configured only on the server (`TREASURY_ADDRESS`) and is never displayed in the product UI. The static GitHub Pages build remains a demo; it shows that server billing is not configured instead of pretending a local activation is a real payment.

## Unit economics to protect

- Free tier must cost near zero: local storage, no server inference.
- Pro price must cover managed Postgres, object storage, RPC, embeddings, backups and support.
- Set per-plan limits before launch: agents, stored memories, monthly embedding tokens, backup retention.
- Never sell “lifetime” access before measuring storage and inference costs.
- Keep a 3–6 month runway of paid-tier revenue before adding free cloud features.

## Launch gate

Do not charge the public until all of these are true:

- [ ] Payment intent flow tested on devnet and mainnet with replay/underpay/wrong-sender cases.
- [ ] Encrypted backup and restore drilled on a clean device.
- [ ] Real embedding provider benchmarked (Recall@k / MRR) with local fallback.
- [ ] RBAC, audit log and tenant isolation for Team.
- [ ] Strict MCP schemas, ownership checks and prompt-injection trust separation.
- [ ] Production headers via nginx/Cloudflare, monitoring, alerts and rollback.
- [ ] Security review/pen test and documented incident response.
- [ ] Terms, refund policy, privacy policy and tax handling.

## 90-day sequence

**Days 1–30 — paid Pro MVP**
Deploy API + Postgres + object storage. Finish intents, confirm, ledger, encrypted backup/restore. Onboard 10 design partners with a founding annual price.

**Days 31–60 — reliability and retrieval**
Real embeddings, backup drills, usage limits, monitoring, status page. Publish a public changelog and restore proof.

**Days 61–90 — Team pilot**
Shared spaces, RBAC, audit log, seat billing. Sell 2–3 paid pilots; keep Enterprise as a contract.

## Metrics that decide the next step

- Trial → paid conversion.
- Paid retention after 30/90 days.
- Restore success rate.
- Recall quality versus hash baseline.
- Gross margin per paid account.
- Support minutes per account.

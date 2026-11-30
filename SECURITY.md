# Security

Living Memory holds personal memory and, optionally, model API keys. Security is treated as a product feature, not an afterthought. This document states what is protected, how, and what is explicitly out of scope.

## Reporting

Do not open a public issue for a vulnerability. Email the maintainers at `security@living-memory.local` (replace with your deployment contact) with a description, reproduction steps and impact. We aim to acknowledge within 72 hours and to ship a fix or mitigation before disclosure.

## Threat model

| Asset | Threat | Mitigation |
| --- | --- | --- |
| Memory contents | Device theft, malicious extension, XSS | Local-first storage; no third-party scripts in the app; static bundle; export is explicit |
| LLM API keys | Storage exfiltration | AES-256-GCM with a non-extractable browser `CryptoKey` (web) / `MASTER_KEY`-derived key (API); never logged |
| Account identity | Signature replay, impersonation | Single-use nonce, 10-minute TTL, server-side ed25519 verification, HMAC JWT with expiry |
| Payments | Fake activation, wrong recipient | Server calls `getTransaction`, verifies success, recipient, amount and sender; client claims are ignored |
| Cross-user access | IDOR on agents/memories | Every agent route checks ownership before reading or mutating |
| Vault files | Plaintext exposure | Encrypted client-side before writing to IndexedDB |

## Secrets

### Browser
`src/lib/crypto.ts` creates a **non-extractable** AES-256-GCM `CryptoKey` stored in IndexedDB. It encrypts LLM API keys and vault blobs. The key material is not readable by JavaScript; encryption/decryption happen through WebCrypto. A user who can run code in the same origin can still call decrypt (that is inherent to any in-browser secret), so the app ships no third-party scripts and uses a strict CSP when served by the included nginx config.

### API
- LLM keys are encrypted at rest with AES-256-GCM: `v1:iv:tag:ciphertext` (base64url), key derived from `MASTER_KEY` (32-byte base64 or SHA-256 of the string).
- `JWT_SECRET` signs bearer tokens (HS256, constant-time comparison, 7-day expiry). Rotating it invalidates all sessions.
- The API never returns the encrypted key. `GET /me` exposes only `hasLlmKey`.
- If `MASTER_KEY` is unset, a development key is used and a warning is logged. **Never run production without `MASTER_KEY` and `JWT_SECRET`.**

Generate strong values:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"  # MASTER_KEY
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))" # JWT_SECRET
```

## Authentication

- **Wallet**: `POST /auth/nonce` issues a random nonce (stored, single-use, 10 min). The client signs a human-readable message containing it. The server consumes the nonce, checks the message contains it, then verifies the ed25519 signature over the exact bytes with `tweetnacl`. No password, no seed phrase, no key ever sent.
- **Google**: the ID token is verified with Google's `tokeninfo` endpoint. Set `GOOGLE_CLIENT_ID` to reject tokens issued for other clients.
- **Tokens**: stateless HMAC-SHA256 JWT, `sub` = user id, `exp` enforced. All protected routes require `Authorization: Bearer`.
- **Nonces** are deleted when used and older than 24h are cleaned up.

## Payments

1. The browser builds a SOL transfer to the treasury on **mainnet-beta** for the current USD price.
2. The wallet signs and submits it.
3. The server independently verifies the transaction via JSON-RPC `getTransaction`: success, recipient, minimum lamports (converted from USD with the configured SOL price) and sender. Three retries for propagation.
4. Only then is the subscription activated.
5. Each signature is claimed once in `used_payments`; replaying a public transaction from a block explorer cannot activate a different account.

The treasury address is configuration. It is never rendered in the UI. The browser fallback exists so the static demo can build a transfer, but self-hosters should set their own via `VITE_TREASURY_ADDRESS` / `TREASURY_ADDRESS`.

**Limitations, stated honestly:**
- There is no automatic on-chain recurring billing yet (Solana Subscriptions program is on the roadmap). Renewal requires a new verified payment.
- USD→SOL conversion uses the live SOL price at verification (CoinGecko), with a configured fallback and a 3% tolerance for price movement between quote and confirmation. A payment that underpay beyond tolerance is rejected.
- An on-chain transfer is final. Refunds are a manual, policy-level operation.

## Server deployment checklist

- [ ] Set strong `JWT_SECRET` and `MASTER_KEY`.
- [ ] Set `TREASURY_ADDRESS` to your own wallet.
- [ ] Put the API behind HTTPS (reverse proxy / platform TLS).
- [ ] Restrict CORS. The default `origin: true` is convenient for development; set an allowlist for production.
- [ ] Use PostgreSQL with TLS for multi-user deployments; keep SQLite on a private volume.
- [ ] Back up the database and `DATA_DIR`; the memory snapshot is the product.
- [ ] Run behind the included nginx config, which sets CSP, `X-Content-Type-Options`, `Referrer-Policy` and a restrictive `Permissions-Policy`.
- [ ] Do not enable request logging of bodies in production (Fastify logs metadata only by default).

## Client-side trust

The web app is a static bundle. Anyone can modify their own copy; that only affects their own local data. Anything security-relevant (payment activation, cross-user access) is enforced by the API. The app is honest about this boundary.

## Known non-goals

- Protecting against a compromised browser, OS or wallet.
- Hiding the treasury address from someone inspecting network traffic or the bundle — it is a public on-chain destination, only the UI is clean.
- Encrypting the server-side JSON memory snapshot at rest. It is protected by filesystem/permissions and database access controls; add disk encryption or a KMS-wrapped key if your threat model requires it.

## Dependencies

The dependency surface is intentionally small: React, Vite, Fastify, `node:sqlite`, `pg`, `tweetnacl`, `bs58`, `@solana/web3.js`. Run `npm audit` and keep Node on a current LTS line (Node 24+ for unflagged `node:sqlite`).

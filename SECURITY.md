# Security

Living Memory stores personal memory and, optionally, model API keys. This document describes the actual protections, the residual risks, and how to deploy it safely. It deliberately avoids "unhackable" claims.

## Reporting

Do not open a public issue for a vulnerability. Contact the maintainers privately with a description, reproduction steps and impact. We aim to acknowledge within 72 hours and to ship a fix or mitigation before disclosure.

## Security philosophy

1. **Reduce the attack surface first.** Fewer dependencies, no third-party fonts or scripts, no raw HTML sinks, strict CSP.
2. **Encrypt at rest, not as a magic shield.** Encryption protects stored data; it does not stop code already executing in the origin.
3. **Enforce sensitive actions server-side.** Payments and cross-user access are never trusted to the client.
4. **State the limits.** A browser app cannot defend an actively compromised page or a hostile extension.

## Threat model

| Asset | Threat | Mitigation |
| --- | --- | --- |
| Memory contents | Stolen device/backup, casual IndexedDB inspection | Whole snapshot encrypted at rest with AES-256-GCM; non-extractable key |
| Memory contents | Active XSS, malicious extension | Strict CSP, no HTML sinks, tiny no-third-party bundle, CI sink gate — reduces but cannot eliminate |
| LLM API keys | Storage exfiltration | Encrypted with the same non-extractable browser key / `MASTER_KEY`-derived key on the server; never logged or returned |
| Account identity | Signature replay, impersonation | Single-use nonce claimed atomically, 10-minute TTL, ed25519 verify, HMAC JWT with expiry |
| Payments | Fake activation, wrong recipient, replay, underpayment | Server-issued intent + finalized `getTransaction`; verifies recipient, amount, sender, reference, memo and block time; one signature and one intent activate once |
| Cross-user access | IDOR on agents/memories | Ownership check on every agent route |
| Vault files | Plaintext exposure | Encrypted client-side before writing to IndexedDB |
| Supply chain | Compromised dependency / injected script | No third-party runtime JS except Google sign-in; `npm audit` + source/CSP gate in CI; lockfile committed |

## XSS and the limits of local encryption

This is the most important section to read honestly.

- A non-extractable `CryptoKey` **cannot be exported** as text. That is real: a script cannot read the raw key and send it away.
- A non-extractable key **does not prevent misuse**. If an attacker executes JavaScript in the app's origin (XSS, malicious extension, compromised dependency), it can call the app's own `crypto.subtle.decrypt` path and read memory while the page is open. The key stays inside the browser, but the data does not.
- Therefore local encryption protects against **data theft at rest** — a copied IndexedDB, a stolen backup, a curious person with file access — not against an **active compromised session**.
- What we do to reduce XSS probability: a production CSP with no `unsafe-eval` and no inline scripts, no `innerHTML`/`eval` sinks in the codebase, no Google Fonts stylesheet, no analytics, and only Google Identity Services as an allowed script. `npm run security:check` fails CI if a sink or a weakened CSP appears.
- What we cannot do from inside a browser: prove the page is untampered, sandbox a malicious extension, or protect a device that is already unlocked and controlled by an attacker.

Practical guidance: use a dedicated browser profile for wallets and memory, keep extensions minimal and updated, lock your device, enable full-disk encryption, and prefer the self-hosted/API mode behind your own domain if you need stronger isolation and auditable headers.

## Content Security Policy

**Production web build** — a strict policy is injected into `index.html` at build time:

```
default-src 'self'; base-uri 'self'; object-src 'none';
script-src 'self' https://accounts.google.com https://apis.google.com chrome-extension: moz-extension: safari-web-extension:;
style-src 'self' 'unsafe-inline' https://accounts.google.com;
img-src 'self' data: blob: https://www.gstatic.com;
font-src 'self' data: https://fonts.gstatic.com;
connect-src 'self' https://api.mainnet-beta.solana.com https://api.coingecko.com https://accounts.google.com https://oauth2.googleapis.com chrome-extension: moz-extension: safari-web-extension:;
frame-src https://accounts.google.com chrome-extension: moz-extension: safari-web-extension:;
worker-src 'self' blob:; manifest-src 'self'; form-action 'self'
```

- No `unsafe-eval`, no `unsafe-inline` for scripts.
- `style-src 'unsafe-inline'` is required by React inline styles; it is not a script-execution vector.
- Wallet extensions inject their provider script (and sometimes an extension-origin iframe) into the page. The extension schemes are allowed for that reason. This does not permit inline or remote attacker-hosted JavaScript: an attacker cannot host code on an installed extension's origin, and a malicious extension already has host access to the page.
- `vm-browserify` was excluded from the bundle so eval is absent entirely.
- If you point `VITE_API_URL` or `VITE_SOLANA_RPC` at another origin, the build adds it to `connect-src`; re-run `npm run security:check` afterwards.

**Static hosting limits.** GitHub Pages cannot send custom HTTP headers. There, the meta CSP above is the enforceable baseline. A meta CSP cannot express `frame-ancestors`, `report-uri` or `sandbox`. For clickjacking protection, HSTS, COOP/CORP and `frame-ancestors 'none'`, serve the built app from the included nginx image (or a CDN that supports headers). See `docker/nginx.conf`.

**API.** Helmet sets `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy: no-referrer`, HSTS and related headers. The API serves JSON only.

## Data at rest

### Browser
- The engine snapshot is stored as `{ __encrypted, v: 2 }`, encrypted with AES-256-GCM (random 96-bit IV, authenticated) using a non-extractable key held in IndexedDB.
- Legacy plaintext snapshots are encrypted on first load; no manual migration.
- LLM API keys and vault blobs use the same key.
- The snapshot includes embeddings, memories, projects, sessions and logs — everything the agent knows.
- Server snapshots are per-user and require authentication; creating cloud snapshots requires active Pro access, while restoring/exporting your own snapshot is free.
- Snapshot bodies are AES-256-GCM encrypted at rest with `MASTER_KEY`; list endpoints expose metadata only, and fetch/restore decrypt after ownership checks.
- Team access is role-based (`owner`, `admin`, `member`, `viewer`). Viewers cannot write through REST or MCP; only agent owners can share/unshare agents; member and share changes are audited. The team owner cannot be removed.
- The key lives in the app's IndexedDB `crypto` store. Clearing site data or deleting that store makes the encrypted snapshot unrecoverable, by design. Export your mind before wiping browser data.

### Server
- LLM keys are encrypted at rest with AES-256-GCM: `v1:iv:tag:ciphertext` (base64url), key derived from `MASTER_KEY` (32-byte base64, otherwise SHA-256 of the string).
- `GET /me` never returns the encrypted key; only `hasLlmKey`.
- The memory snapshot is encrypted at the application layer with AES-256-GCM before it is written to SQLite/PostgreSQL (`lmenc:` prefix, key derived from `MASTER_KEY`); legacy plaintext snapshots migrate on load. A stolen database file therefore does not expose memories without the environment secret.
- Subscriptions and identity rows are not secret-bearing, but still rely on database access controls. Use disk encryption, a private volume and database TLS for defence in depth.
- Rotating `MASTER_KEY` invalidates existing server snapshots. Re-encrypt with the old key first, or export and re-import the mind after rotation.
- In production the API refuses to start without `JWT_SECRET` and `MASTER_KEY`.

Generate secrets:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # MASTER_KEY
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))" # JWT_SECRET
```

## Authentication

- **Wallet**: `POST /auth/nonce` issues a random nonce (stored, 10-minute TTL). The client signs a human-readable message containing it. The server claims the nonce with a single atomic `UPDATE … WHERE used = 0`, checks the message contains it, then verifies the ed25519 signature over the exact bytes. No seed phrase, private key or password is ever sent.
- **Google**: the ID token is verified with Google's `tokeninfo` endpoint. Set `GOOGLE_CLIENT_ID` to reject tokens minted for other clients. The web build needs `VITE_GOOGLE_CLIENT_ID`; without it the UI clearly offers local accounts and the demo instead of failing silently.
- **Local email (web, device-local)**: the passphrase is hashed with PBKDF2-SHA-256 (210,000 iterations, 16-byte random salt) and only the salt/hash are stored in IndexedDB. The passphrase is never stored or transmitted. This is convenience authentication for a local-first app, not a cloud identity: it does not protect against an attacker who already controls the unlocked device or the browser origin. Memory remains encrypted at rest by the non-extractable key regardless.
- **Session state**: the active profile is kept in IndexedDB for automatic restore. Disconnecting deletes only that active-session pointer, not the profile or memory, so signing in again restores the same agent.
- **Tokens**: stateless HS256 JWT, `sub` = user id, expiry enforced, constant-time signature comparison.
- **Rate limits**: 10 requests/minute per IP on nonce, wallet, Google and payment intents; 20/minute on confirmation; 300/minute globally.
- **Nonces** are single-use; stale rows are cleaned up.

## API hardening

- Explicit CORS allowlist via `CORS_ORIGINS` in production. With no allowlist, CORS is disabled (same-origin only). Development defaults to permissive for convenience.
- 1 MB body limit and a 30-second connection timeout.
- `trustProxy` only when `TRUST_PROXY=1`, so rate limiting keys on the real client IP behind a trusted proxy.
- Internal 500 errors return a generic message in production; details stay in server logs.
- Every agent route checks `agent.userId === user.id`.

## Payments

1. An authenticated wallet calls `POST /subscription/intent`.
2. The API quotes the current SOL price, creates a unique 32-byte reference and a memo `lm:<intentId>`, and stores a pending intent with a 30-minute expiry.
3. The browser builds one SOL transfer containing the exact quote, the reference as a read-only account, and the memo; the wallet signs and submits it.
4. The API independently verifies the **finalized** transaction with JSON-RPC `getTransaction`: success, recipient balance delta, minimum lamports, sender, reference, memo and block time. It polls briefly for finality.
5. The signature is claimed once in `used_payments` and the intent is claimed atomically; replaying a public transaction cannot activate another account or another intent.
6. Only then is the subscription activated for 30 days.

A quote fixes the lamport amount for its validity window. Confirmation is accepted for 10 minutes after expiry so a transaction that landed just before expiry is not lost.

**Limitations:** no automatic on-chain recurring billing yet (Solana Subscriptions program is roadmap); renewal requires a new verified payment. On-chain transfers are final; refunds are a policy-level manual operation.

## Supply chain and CI

- `npm run security:check` scans application sources for `dangerouslySetInnerHTML`, `innerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` and `srcdoc`, rejects cleartext `http://` URLs, verifies the built CSP, and confirms no Google Fonts returned.
- CI runs the gate plus `npm audit --audit-level=high` on every push and pull request.
- The runtime web bundle has no analytics, no ads, no third-party fonts and no third-party scripts other than Google Identity Services.
- Google Identity Services is loaded from Google's origin on demand; it is not bundled and cannot be pinned with SRI because Google rotates the file. Disable Google sign-in (`VITE_GOOGLE_CLIENT_ID` unset) if that trade-off is unacceptable.

## Client-side limits in local-first mode

The web app can run with no backend. In that mode it is a **local** product, not an authentication or payment boundary:

- Wallet ownership is proven locally by verifying an ed25519 signature, but there is no server session.
- The Google ID token is decoded in the browser for the local profile; its signature is **not** verified client-side. Server mode verifies it with Google.
- After a wallet transfer, the static demo activates the local subscription itself. This demonstrates the flow; it does not enforce payment. The API requires a server-issued intent, verifies the finalized transaction and claims both the intent and signature before activating anything.

Do not treat local IndexedDB state as an authorization boundary. Any security-relevant multi-user behavior must go through the API.

## Residual dependency risk

`@solana/web3.js` 1.x pulls `jayson`/`stream-json`/`uuid`, and the polyfill toolchain exposes `crypto-browserify`/`elliptic` in `node_modules`. `npm audit` reports low/moderate advisories there; there is no non-breaking upstream fix on the 1.x line. Mitigations: the web bundle **excludes** the Node `crypto` and `vm` polyfills, so `crypto-browserify`, `elliptic` and eval are not shipped to users (bundle shrank from ~1.46 MB to ~0.85 MB); native Web Crypto is used instead. Our web3 usage is limited to building/submitting a SOL transfer (no key generation, no signing, no untrusted JSON streaming). CI blocks **high** and **critical** advisories. Track the 1.x line and revisit when the v2/v3 transaction API is adopted. Do not describe the dependency tree as vulnerability-free.

## Deployment checklist

- [ ] Set strong, unique `JWT_SECRET` and `MASTER_KEY`.
- [ ] Set `TREASURY_ADDRESS` to your own wallet.
- [ ] Terminate TLS and serve only over HTTPS.
- [ ] Set `CORS_ORIGINS` to your web origin(s).
- [ ] Set `TRUST_PROXY=1` only behind a trusted reverse proxy.
- [ ] Use PostgreSQL with TLS for multi-user deployments; keep SQLite on a private volume.
- [ ] Serve the web app via nginx/Cloudflare so full headers apply; accept the meta-CSP limitation on GitHub Pages.
- [ ] Back up the database and `DATA_DIR`; the snapshot is the product.
- [ ] Run `npm audit` and update dependencies regularly.
- [ ] Keep Node on a current LTS (24+ for unflagged `node:sqlite`).

## Known non-goals

- Protecting against a compromised browser, OS, wallet or extension.
- Hiding the treasury address from someone inspecting network traffic or the bundle — it is a public on-chain destination; only the UI is clean.
- Protecting server memory from someone who holds both the database and the running environment (`MASTER_KEY`). Separation of secrets and a KMS are deployment choices.
- Proving page integrity to the user; that requires native code, signed clients or hardware attestation, which a web app cannot provide.

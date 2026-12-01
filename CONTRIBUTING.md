# Contributing to Living Memory

Thanks for wanting to make agents remember better. This project is MIT-licensed and welcomes issues, ideas and pull requests.

## Ground rules

- Be kind. Assume good intent. Arabic and English are both welcome in issues and discussions.
- Keep the core small. The engine has no networking, framework or database dependency; please keep it that way.
- Memory correctness beats cleverness. A change that silently loses or rewrites a user's memory will be rejected.
- Security-relevant changes (auth, crypto, payments) need tests and a short rationale.

## Setup

```bash
git clone https://github.com/pawloblock-byte/living-memory.git
cd living-memory
npm install
npm run dev          # web
npm run dev:api      # API (optional)
```

Requirements: Node 24+ (for `node:sqlite`), npm 11+. No Docker required for development.

## Before you open a PR

Run all of these and make sure they pass:

```bash
npm run typecheck
npm test
npm run test:solana
npm run build:web
npm run security:check
```

- Add or update tests for behavior changes, especially in `packages/memory-engine` and `packages/solana-gate`.
- Keep the public API types in `packages/shared-types` coherent. If you change a type, update every consumer.
- Do not commit secrets, `.env`, `data/`, SQLite files or `dist/`.
- Never introduce `dangerouslySetInnerHTML`, `innerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function` or `srcdoc`. Add a DOM sink only with an explicit security review; CI will fail otherwise.
- Do not add third-party runtime scripts, fonts, analytics or CDNs. Keep the CSP strict.
- Do not add comments that restate the code. Explain *why* when it is non-obvious.

## Project conventions

- TypeScript, strict mode, ESM, `.js` extensions in relative imports (Bundler resolution).
- Packages export source directly (`"main": "src/index.ts"`); there is no build step for packages.
- React function components + hooks; state lives in `src/store.tsx`.
- UI text goes through `src/i18n.tsx` in both English and Arabic. Keep RTL working: prefer logical CSS properties.
- Never render the treasury address in the UI.
- New user-facing features should work in the no-API local-first demo.

## Adding a memory capability

1. Add/extend types in `packages/shared-types`.
2. Implement in `packages/memory-engine/src/engine.ts` (or a focused module).
3. Add tests in `packages/memory-engine/test/engine.test.ts`.
4. Surface it in the API (`apps/api/src/index.ts`) and/or MCP tools if it should be reachable.
5. Add UI only if it is genuinely useful; the engine is the product.

## Adding an LLM provider

Implement the `LLMAdapter` interface in `packages/llm-adapters/src/index.ts`, register it in `createAdapter`, add it to `PROVIDERS`, and make sure `summarizeEpisodes` still degrades gracefully when the key is missing.

## Commit style

Short imperative subject, optional body explaining the why:

```
add contradiction detection for project decisions
fix nonce consumption race in wallet auth
```

## Reporting bugs

Include: what you expected, what happened, steps to reproduce, browser/Node version, and whether you used the demo or your own model key. For security issues, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

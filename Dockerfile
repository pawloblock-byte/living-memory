FROM node:24-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/memory-engine/package.json packages/memory-engine/package.json
COPY packages/solana-gate/package.json packages/solana-gate/package.json
COPY packages/llm-adapters/package.json packages/llm-adapters/package.json

RUN npm ci

COPY tsconfig.base.json tsconfig.check.json ./
COPY apps/api apps/api
COPY packages packages

USER node

CMD ["npm", "--workspace", "@living-memory/api", "run", "start"]

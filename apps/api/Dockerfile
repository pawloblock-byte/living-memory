FROM node:24-alpine

WORKDIR /app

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

ENV NODE_ENV=production
ENV PORT=8787
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- http://127.0.0.1:8787/health || exit 1

CMD ["npm", "--workspace", "@living-memory/api", "run", "start"]

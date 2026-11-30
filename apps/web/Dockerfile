FROM node:24-alpine AS build

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
COPY packages/shared-types/package.json packages/shared-types/package.json
COPY packages/memory-engine/package.json packages/memory-engine/package.json
COPY packages/solana-gate/package.json packages/solana-gate/package.json
COPY packages/llm-adapters/package.json packages/llm-adapters/package.json

RUN npm ci

COPY apps/web apps/web
COPY packages packages

ARG VITE_API_URL=""
ARG VITE_SOLANA_RPC="https://api.mainnet-beta.solana.com"
ARG VITE_TREASURY_ADDRESS=""
ARG VITE_SOL_USD_FALLBACK="180"
ARG VITE_GOOGLE_CLIENT_ID=""
ENV VITE_API_URL=$VITE_API_URL \
    VITE_SOLANA_RPC=$VITE_SOLANA_RPC \
    VITE_TREASURY_ADDRESS=$VITE_TREASURY_ADDRESS \
    VITE_SOL_USD_FALLBACK=$VITE_SOL_USD_FALLBACK \
    VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

RUN npm run build

FROM nginx:1.27-alpine

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1/ > /dev/null || exit 1

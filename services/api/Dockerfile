# syntax=docker/dockerfile:1
# Indexer API (P06): REST /v1, WS /v1/ws, /healthz; metrics on METRICS_PORT.
#
#   docker build -f services/api/Dockerfile -t degen-api:local .     # from the repository root
#   pnpm dev:stack                                                   # localnet "data" profile
#
# Build: pnpm installs only this service and its workspace dependencies, esbuild bundles
# everything into dist/main.js (services/shared/scripts/bundle.ts). Runtime: node, non-root, the
# bundle, sharp (native, installed for the image platform), migrations in /app/migrations.
# Secrets come from the environment at run time only (see services/api/.env.example).

ARG NODE_VERSION=22.23.5
# Docker Hub mirror override, e.g. --build-arg NODE_IMAGE=mirror.gcr.io/library/node
ARG NODE_IMAGE=node

FROM ${NODE_IMAGE}:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@degen/service-api..."
RUN pnpm --filter @degen/service-api build
# sharp at the version pinned in services/api/package.json, for this image's platform
RUN mkdir -p /out && node -e "const p=require('./services/api/package.json');require('fs').writeFileSync('/out/package.json',JSON.stringify({name:'degen-api-runtime',private:true,dependencies:{sharp:p.dependencies.sharp}}))" \
    && cd /out && npm install --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}:${NODE_VERSION}-bookworm-slim
ENV NODE_ENV=production DEGEN_MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /out/node_modules/ ./node_modules/
COPY --from=build /repo/services/api/dist/ ./dist/
COPY --from=build /repo/services/shared/migrations/ ./migrations/
# localnet without S3 writes uploads to MEDIA_DIR (default /app/.data/media)
RUN mkdir -p /app/.data && chown node:node /app/.data
USER node
EXPOSE 8080 9465
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/main.js"]

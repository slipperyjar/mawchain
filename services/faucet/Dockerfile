# syntax=docker/dockerfile:1
# Faucet service (P09): /api on PORT (8090), /healthz; metrics on METRICS_PORT (9466).
#
#   docker build -f services/faucet/Dockerfile -t degen-faucet:local .   # from the repository root
#   docker compose -f docker-compose.services.yml up -d --build faucet
#
# Build: pnpm installs only this service and its workspace dependencies, esbuild bundles
# everything into dist/main.js (services/shared/scripts/bundle.ts). Runtime: node, non-root, the
# bundle, migrations in /app/migrations. FAUCET_MNEMONIC and the other secrets come from the
# environment at run time only (see services/faucet/.env.example).

ARG NODE_VERSION=22.23.5
# Docker Hub mirror override, e.g. --build-arg NODE_IMAGE=mirror.gcr.io/library/node
ARG NODE_IMAGE=node

FROM ${NODE_IMAGE}:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@degen/service-faucet..."
RUN pnpm --filter @degen/service-faucet build

FROM ${NODE_IMAGE}:${NODE_VERSION}-bookworm-slim
ENV NODE_ENV=production DEGEN_FAUCET_MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /repo/services/faucet/dist/ ./dist/
COPY --from=build /repo/services/faucet/migrations/ ./migrations/
USER node
EXPOSE 8090 9466
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8090)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/main.js"]

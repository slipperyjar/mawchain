# syntax=docker/dockerfile:1
# Indexer (P06): CometBFT blocks → Postgres + Redis; runs migrations on start.
#
#   docker build -f services/indexer/Dockerfile -t degen-indexer:local .     # from the repository root
#   pnpm dev:stack                                                       # localnet "data" profile
#
# Build: pnpm installs only this service and its workspace dependencies, esbuild bundles
# everything into dist/main.js (services/shared/scripts/bundle.ts). Runtime: node, non-root, the
# bundle, migrations in /app/migrations.
# Secrets come from the environment at run time only (see services/indexer/.env.example).

ARG NODE_VERSION=22.23.5
# Docker Hub mirror override, e.g. --build-arg NODE_IMAGE=mirror.gcr.io/library/node
ARG NODE_IMAGE=node

FROM ${NODE_IMAGE}:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@degen/service-indexer..."
RUN pnpm --filter @degen/service-indexer build

FROM ${NODE_IMAGE}:${NODE_VERSION}-bookworm-slim
ENV NODE_ENV=production DEGEN_MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /repo/services/indexer/dist/ ./dist/
COPY --from=build /repo/services/shared/migrations/ ./migrations/
USER node
EXPOSE 9464
CMD ["node", "--enable-source-maps", "dist/main.js", "run"]

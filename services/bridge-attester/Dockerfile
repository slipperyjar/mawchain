# syntax=docker/dockerfile:1
# Bridge attester (P14): no public listener; metrics on METRICS_PORT (9467).
#
#   docker build -f services/bridge-attester/Dockerfile -t degen-bridge-attester:local .   # from the repository root
#
# Build: pnpm installs only this service and its workspace dependencies, esbuild bundles everything into
# dist/main.js (services/shared/scripts/bundle.ts). Runtime: node, non-root, the bundle, migrations in /app/migrations.
# Keys (ATTESTER_*, RELAYER_*, GUARDIAN_*) come from the environment at run time only (.env.example).

ARG NODE_VERSION=22.23.5
# Docker Hub mirror override, e.g. --build-arg NODE_IMAGE=mirror.gcr.io/library/node
ARG NODE_IMAGE=node

FROM ${NODE_IMAGE}:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@degen/service-bridge-attester..."
RUN pnpm --filter @degen/service-bridge-attester build

FROM ${NODE_IMAGE}:${NODE_VERSION}-bookworm-slim
ENV NODE_ENV=production DEGEN_BRIDGE_MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /repo/services/bridge-attester/dist/ ./dist/
COPY --from=build /repo/services/bridge-attester/migrations/ ./migrations/
USER node
EXPOSE 9467
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.METRICS_PORT||9467)+'/metrics').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/main.js"]

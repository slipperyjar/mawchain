# degend image (P01 §5): static build, non-root user, ENTRYPOINT degend, RPC healthcheck.
#
#   make -C chain docker                 # tags degend:local, degend:sha-<short>, degend:vX.Y.Z on a release tag
#   docker run --rm degend:local version
#
# The localnet compose service (infra/localnet) and the 4-validator testnet override the
# entrypoint with scripts in /opt/degen/scripts; production nodes (P04) use `degend start`.
# A vendor/ directory, if present in the build context, is used instead of downloading modules.

ARG GO_VERSION=1.26.11
ARG ALPINE_VERSION=3.25

# The build stage runs on the builder's platform and cross-compiles for TARGETARCH, so a
# multi-arch image (linux/amd64 + linux/arm64, release workflow) needs no emulation.
FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-alpine AS build
WORKDIR /src
ENV CGO_ENABLED=0 GOTOOLCHAIN=local
COPY . .
ARG VERSION=0.0.0-dev
ARG COMMIT=unknown
ARG TARGETOS=linux
ARG TARGETARCH
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    if [ ! -d vendor ]; then go mod download; fi && \
    GOOS=$TARGETOS GOARCH=${TARGETARCH:-$(go env GOARCH)} go build -trimpath -tags netgo \
      -ldflags "-s -w \
        -X github.com/cosmos/cosmos-sdk/version.Version=${VERSION} \
        -X github.com/cosmos/cosmos-sdk/version.Commit=${COMMIT} \
        -X github.com/cosmos/cosmos-sdk/version.BuildTags=netgo" \
      -o /out/degend ./cmd/degend && \
    if [ "${TARGETARCH:-$(go env GOARCH)}" = "$(go env GOHOSTARCH)" ]; then /out/degend version; fi

FROM alpine:${ALPINE_VERSION}
ARG VERSION=0.0.0-dev
ARG COMMIT=unknown
LABEL org.opencontainers.image.title="degend" \
      org.opencontainers.image.description="Testnet node and CLI (tokens have no value)" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${COMMIT}"

RUN addgroup -S -g 1000 degen && \
    adduser -S -D -u 1000 -G degen -h /home/degen degen && \
    mkdir -p /home/degen/.degen /home/degen/testnet && chown -R degen:degen /home/degen

COPY --from=build /out/degend /usr/local/bin/degend
COPY scripts/localnet.sh /opt/degen/scripts/localnet.sh
COPY scripts/genesis /opt/degen/scripts/genesis
COPY scripts/testnet-4val/setup.sh /opt/degen/scripts/testnet-4val/setup.sh

USER degen
WORKDIR /home/degen
# p2p, RPC, REST, gRPC, Prometheus
EXPOSE 26656 26657 1317 9090 26660

HEALTHCHECK --interval=5s --timeout=3s --start-period=60s --retries=12 \
  CMD wget -q -O /dev/null http://127.0.0.1:26657/status || exit 1

ENTRYPOINT ["degend"]
CMD ["start", "--home", "/home/degen/.degen"]

# degend — build, test, lint, proto, localnet, docker (P01 §5).
# Go version: go.mod (`go 1.26.11`); with GOTOOLCHAIN=auto (the default) an older Go downloads it.
# Network parameters are never set here: they come from app/params (chain.json → pnpm codegen).

GO          ?= go
BUILDDIR    ?= $(CURDIR)/build
TOOLSDIR    ?= $(BUILDDIR)/tools
BINARY      := degend

GIT_COMMIT  := $(shell git rev-parse HEAD 2>/dev/null)
SHORT_SHA   := $(shell git rev-parse --short=7 HEAD 2>/dev/null)
# A release is a clean checkout of a vX.Y.Z tag; everything else is a dev build.
VERSION     ?= $(shell git describe --tags --match 'v[0-9]*' --exact-match 2>/dev/null || echo "0.0.0-dev+$(SHORT_SHA)")
BUILD_TAGS  ?= netgo
# ldflags <version>,<build tags>
ldflags      = -s -w \
  -X github.com/cosmos/cosmos-sdk/version.Version=$(1) \
  -X github.com/cosmos/cosmos-sdk/version.Commit=$(GIT_COMMIT) \
  -X "github.com/cosmos/cosmos-sdk/version.BuildTags=$(2)"
BUILD_FLAGS := -mod=readonly -trimpath -tags "$(BUILD_TAGS)" -ldflags '$(call ldflags,$(VERSION),$(BUILD_TAGS))'
PRE_UPGRADE_TAGS := $(BUILD_TAGS) pre_v0_2_0

GOLANGCI_VERSION   := v2.15.0
GOLANGCI_LINT      := $(TOOLSDIR)/golangci-lint-$(GOLANGCI_VERSION)
COSMOVISOR_VERSION := v1.7.3
COSMOVISOR         := $(TOOLSDIR)/cosmovisor-$(COSMOVISOR_VERSION)

IMAGE       ?= degend
DOCKER      ?= docker

.DEFAULT_GOAL := build
.PHONY: build build-pre-upgrade release install test test-race vectors config-templates lint lint-go lint-proto \
  proto proto-go proto-ts proto-vendor localnet localnet-init localnet-start smoke smoke-defi smoke-nft-names upgrade-test \
  docker testnet-4val testnet-4val-setup testnet-4val-down testnet-4val-faults tools clean help

help: ## list targets
	@grep -E '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  %-22s %s\n", $$1, $$2}'

## ---- build -------------------------------------------------------------------

build: ## build build/degend (static, CGO off)
	CGO_ENABLED=0 $(GO) build $(BUILD_FLAGS) -o $(BUILDDIR)/$(BINARY) ./cmd/degend

build-pre-upgrade: ## build build/degend-pre-v0.2.0: the binary before the v0.2.0 upgrade (upgrade test)
	CGO_ENABLED=0 $(GO) build -mod=readonly -trimpath -tags "$(PRE_UPGRADE_TAGS)" \
	  -ldflags '$(call ldflags,0.1.0-pre-upgrade,$(PRE_UPGRADE_TAGS))' -o $(BUILDDIR)/$(BINARY)-pre-v0.2.0 ./cmd/degend

# Release artifacts for nodes (P04): static linux binaries + SHA256SUMS in build/release/.
# VERSION must be the tag (vX.Y.Z) the nodes will report; BUILD_TAGS can add pre_v0_2_0 for rehearsals.
RELEASE_DIR    ?= $(BUILDDIR)/release
RELEASE_ARCHES ?= amd64 arm64

release: ## static linux/amd64 + linux/arm64 binaries and SHA256SUMS in build/release (VERSION=vX.Y.Z)
	@case "$(VERSION)" in v[0-9]*) ;; *) echo "release: VERSION must look like vX.Y.Z (got '$(VERSION)')" >&2; exit 1 ;; esac
	mkdir -p $(RELEASE_DIR)
	set -e; for arch in $(RELEASE_ARCHES); do \
	  CGO_ENABLED=0 GOOS=linux GOARCH=$$arch $(GO) build $(BUILD_FLAGS) \
	    -o $(RELEASE_DIR)/$(BINARY)-$(VERSION)-linux-$$arch ./cmd/degend; \
	done
	cd $(RELEASE_DIR) && rm -f SHA256SUMS && sha256sum $(BINARY)-*-linux-* > SHA256SUMS && cat SHA256SUMS

install: ## go install degend into GOBIN
	CGO_ENABLED=0 $(GO) install $(BUILD_FLAGS) ./cmd/degend

## ---- test --------------------------------------------------------------------

test: ## unit + integration tests (also checks ta.json, merkle.json, config templates, literals)
	$(GO) test ./...

test-race: ## tests with the race detector (needs CGO)
	CGO_ENABLED=1 $(GO) test -race ./...

vectors: ## regenerate packages/config/vectors/{ta,amm,launchpad,merkle,bridge}.json
	$(GO) test ./x/token/types -run TestTAVectors -update-vectors
	$(GO) test ./x/amm/types -run TestAMMVectors -update-vectors
	$(GO) test ./x/launchpad/types -run TestLaunchpadVectors -update-vectors
	$(GO) test ./x/nftlaunch/types -run TestMerkleVectors -update-vectors
	$(GO) test ./x/bridge/types -run TestBridgeVectors -update-vectors

config-templates: ## regenerate config-templates/ from the Go defaults
	$(GO) test ./cmd/degend/cmd -run TestConfigTemplatesUpToDate -update-templates

## ---- lint --------------------------------------------------------------------

lint: lint-go lint-proto ## golangci-lint + buf lint

lint-go: $(GOLANGCI_LINT)
	$(GOLANGCI_LINT) run ./...

lint-proto: ## buf lint (buf comes from packages/proto-ts via pnpm)
	cd proto && $(BUF) lint

## ---- proto -------------------------------------------------------------------

BUF ?= $(shell command -v buf 2>/dev/null || echo $(CURDIR)/../packages/proto-ts/node_modules/.bin/buf)

proto: proto-go proto-ts ## generate Go and TS code from proto/

proto-go: ## proto → x/*/types/*.pb.go (gogoproto + grpc-gateway)
	scripts/protocgen.sh

proto-ts: ## proto → packages/proto-ts/src/generated (ts-proto)
	pnpm --dir .. codegen:proto

proto-vendor: ## refresh proto/third_party from the Go module cache
	scripts/proto-vendor.sh

## ---- local networks ----------------------------------------------------------

localnet: build ## single node from scratch (wipes ~/.degen or LOCALNET_HOME) and start
	DEGEND=$(BUILDDIR)/$(BINARY) scripts/localnet.sh all

localnet-init: build ## only create the localnet home
	DEGEND=$(BUILDDIR)/$(BINARY) scripts/localnet.sh init

localnet-start: build ## start an existing localnet home
	DEGEND=$(BUILDDIR)/$(BINARY) scripts/localnet.sh start

smoke: build ## E2E: fresh localnet → create a token via CLI → REST checks
	DEGEND=$(BUILDDIR)/$(BINARY) scripts/smoke.sh

smoke-defi: build ## E2E: fresh localnet → curve coin → buy/sell → graduation → pool swaps → claim
	DEGEND=$(BUILDDIR)/$(BINARY) scripts/smoke-defi.sh
smoke-nft-names: build ## E2E (P03): collection, mints, market, soulbound badge, names → events + REST
	DEGEND=$(BUILDDIR)/$(BINARY) scripts/smoke-nft-names.sh

upgrade-test: build build-pre-upgrade $(COSMOVISOR) ## old binary → gov upgrade v0.2.0 → Cosmovisor swaps to the new one
	DEGEND_OLD=$(BUILDDIR)/$(BINARY)-pre-v0.2.0 DEGEND_NEW=$(BUILDDIR)/$(BINARY) COSMOVISOR=$(COSMOVISOR) \
	  scripts/upgrade-test.sh

testnet-4val: docker ## 4 validators + 1 RPC node in docker (fresh genesis)
	IMAGE=$(IMAGE):local scripts/testnet-4val/testnet.sh up

testnet-4val-setup: docker ## only generate keys, gentxs, genesis and configs
	IMAGE=$(IMAGE):local scripts/testnet-4val/testnet.sh setup

testnet-4val-faults: ## stop 1 validator (chain continues), then 2 (chain halts), then recover
	IMAGE=$(IMAGE):local scripts/testnet-4val/testnet.sh faults

testnet-4val-down: ## stop the 4-validator testnet and delete its data
	IMAGE=$(IMAGE):local scripts/testnet-4val/testnet.sh down

## ---- docker ------------------------------------------------------------------

docker: ## build the image: degend:local, degend:sha-<short>, plus degend:vX.Y.Z on a release tag
	$(DOCKER) build --build-arg VERSION=$(VERSION) --build-arg COMMIT=$(GIT_COMMIT) \
	  -t $(IMAGE):local $(if $(SHORT_SHA),-t $(IMAGE):sha-$(SHORT_SHA)) \
	  $(if $(filter v%,$(VERSION)),-t $(IMAGE):$(VERSION)) .

## ---- tools -------------------------------------------------------------------

tools: $(GOLANGCI_LINT) $(COSMOVISOR) ## install pinned golangci-lint and cosmovisor into build/tools

$(GOLANGCI_LINT):
	mkdir -p $(TOOLSDIR)
	GOBIN=$(TOOLSDIR) $(GO) install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@$(GOLANGCI_VERSION)
	mv $(TOOLSDIR)/golangci-lint $@

$(COSMOVISOR):
	mkdir -p $(TOOLSDIR)
	GOBIN=$(TOOLSDIR) $(GO) install cosmossdk.io/tools/cosmovisor/cmd/cosmovisor@$(COSMOVISOR_VERSION)
	mv $(TOOLSDIR)/cosmovisor $@

clean: ## remove build/
	rm -rf $(BUILDDIR)

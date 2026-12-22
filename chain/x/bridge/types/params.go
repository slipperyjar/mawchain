package types

import (
	"fmt"
	"math"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"

	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// MaxAttesters caps the federation size (gas of vote counting, release transactions).
const MaxAttesters = 16

// MaxU64 is the largest amount a Solana release can carry (SPL amounts are u64).
var MaxU64 = sdkmath.NewIntFromUint64(math.MaxUint64)

// DefaultParams is an inactive bridge: no attesters, chains or assets. Networks configure it in
// genesis or through MsgUpdateBridgeParams (P14 SETUP).
func DefaultParams() Params {
	return Params{
		Attesters: []Attester{},
		Threshold: 0,
		Chains:    []ChainConfig{},
		Assets:    []Asset{},
	}
}

// BridgeModuleAddress is the creator and mint admin of every wrapped token.
func BridgeModuleAddress() sdk.AccAddress {
	return authtypes.NewModuleAddress(ModuleName)
}

// WrappedTA is the Token Address of the wrapped token of an origin asset (01 §2.3).
func WrappedTA(originChain, originAddress string) []byte {
	return tokentypes.DeriveTA(BridgeModuleAddress(), tokentypes.BridgeSalt(originChain, originAddress))
}

// Validate checks the parameters on their own (MsgUpdateBridgeParams also checks them against
// the stored ones: see keeper.UpdateParams).
func (p Params) Validate() error {
	if err := p.validateAttesters(); err != nil {
		return err
	}
	if p.Guardian != "" {
		if _, err := sdk.AccAddressFromBech32(p.Guardian); err != nil {
			return ErrInvalidParams.Wrapf("guardian: %v", err)
		}
	}
	kinds := make(map[string]ChainKind, len(p.Chains))
	for _, c := range p.Chains {
		if err := c.Validate(); err != nil {
			return err
		}
		if _, dup := kinds[c.Id]; dup {
			return ErrInvalidParams.Wrapf("duplicate chain %q", c.Id)
		}
		kinds[c.Id] = c.Kind
	}
	seen := make(map[string]bool, len(p.Assets))
	for _, a := range p.Assets {
		kind, ok := kinds[a.OriginChain]
		if !ok {
			return ErrInvalidParams.Wrapf("asset %s: unknown chain %q", a.OriginAddress, a.OriginChain)
		}
		if err := a.Validate(kind); err != nil {
			return err
		}
		key := a.OriginChain + "/" + a.OriginAddress
		if seen[key] {
			return ErrInvalidParams.Wrapf("duplicate asset %s", key)
		}
		seen[key] = true
	}
	return nil
}

func (p Params) validateAttesters() error {
	n := len(p.Attesters)
	if n > MaxAttesters {
		return ErrInvalidParams.Wrapf("%d attesters, at most %d", n, MaxAttesters)
	}
	if n == 0 {
		if p.Threshold != 0 {
			return ErrInvalidParams.Wrap("threshold must be 0 without attesters")
		}
		return nil
	}
	// A majority threshold means two different payloads can never both reach it.
	if p.Threshold == 0 || int(p.Threshold) > n || 2*int(p.Threshold) <= n {
		return ErrInvalidParams.Wrapf("threshold %d of %d: need a majority (2 × threshold > attesters)", p.Threshold, n)
	}
	ops, evms, sols := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for i, a := range p.Attesters {
		if _, err := sdk.AccAddressFromBech32(a.Operator); err != nil {
			return ErrInvalidParams.Wrapf("attester %d operator: %v", i, err)
		}
		evm, err := ParseEVMAddress(a.EvmSigner)
		if err != nil {
			return ErrInvalidParams.Wrapf("attester %d evm_signer: %v", i, err)
		}
		if isZero(evm) {
			return ErrInvalidParams.Wrapf("attester %d evm_signer is the zero address", i)
		}
		sol, err := ParseSolanaKey(a.SolanaSigner)
		if err != nil {
			return ErrInvalidParams.Wrapf("attester %d solana_signer: %v", i, err)
		}
		if isZero(sol) {
			return ErrInvalidParams.Wrapf("attester %d solana_signer is the zero key", i)
		}
		if ops[a.Operator] || evms[a.EvmSigner] || sols[a.SolanaSigner] {
			return ErrInvalidParams.Wrapf("attester %d repeats an operator or a signer key", i)
		}
		ops[a.Operator], evms[a.EvmSigner], sols[a.SolanaSigner] = true, true, true
	}
	return nil
}

// Validate checks one external network.
func (c ChainConfig) Validate() error {
	if err := ValidateChainID(c.Id); err != nil {
		return ErrInvalidParams.Wrap(err.Error())
	}
	switch c.Kind {
	case CHAIN_KIND_EVM:
		if c.EvmChainId == 0 {
			return ErrInvalidParams.Wrapf("chain %s: evm_chain_id is required", c.Id)
		}
		bz, err := ParseEVMAddress(c.BridgeAddress)
		if err != nil || isZero(bz) {
			return ErrInvalidParams.Wrapf("chain %s: bridge_address must be a non-zero EIP-55 address", c.Id)
		}
	case CHAIN_KIND_SOLANA:
		if c.EvmChainId != 0 {
			return ErrInvalidParams.Wrapf("chain %s: evm_chain_id is EVM only", c.Id)
		}
		if c.Confirmations != 0 {
			return ErrInvalidParams.Wrapf("chain %s: Solana uses the finalized commitment; confirmations must be 0", c.Id)
		}
		bz, err := ParseSolanaKey(c.BridgeAddress)
		if err != nil || isZero(bz) {
			return ErrInvalidParams.Wrapf("chain %s: bridge_address must be a base58 program id", c.Id)
		}
	default:
		return ErrInvalidParams.Wrapf("chain %s: kind %s", c.Id, c.Kind)
	}
	return nil
}

// Validate checks one asset of a chain of kind.
func (a Asset) Validate(kind ChainKind) error {
	if _, err := ParseExternalAddress(kind, a.OriginAddress); err != nil {
		return ErrInvalidParams.Wrapf("asset origin_address: %v", err)
	}
	if err := tokentypes.ValidateSymbol(a.Symbol); err != nil {
		return ErrInvalidParams.Wrapf("asset %s: %v", a.OriginAddress, err)
	}
	if err := tokentypes.ValidateName(a.Name); err != nil {
		return ErrInvalidParams.Wrapf("asset %s: %v", a.OriginAddress, err)
	}
	if err := tokentypes.ValidateDecimals(a.Decimals); err != nil {
		return ErrInvalidParams.Wrapf("asset %s: %v", a.OriginAddress, err)
	}
	for _, f := range []struct {
		name  string
		value sdkmath.Int
	}{{"min_amount", a.MinAmount}, {"max_per_tx", a.MaxPerTx}, {"daily_limit", a.DailyLimit}} {
		name, v := f.name, f.value
		if v.IsNil() || !v.IsPositive() {
			return ErrInvalidParams.Wrapf("asset %s: %s must be positive", a.OriginAddress, name)
		}
		if v.GT(tokentypes.MaxSupply) {
			return ErrInvalidParams.Wrapf("asset %s: %s above the token supply cap", a.OriginAddress, name)
		}
	}
	if a.MaxPerTx.LT(a.MinAmount) || a.DailyLimit.LT(a.MaxPerTx) {
		return ErrInvalidParams.Wrapf("asset %s: need min_amount ≤ max_per_tx ≤ daily_limit", a.OriginAddress)
	}
	if kind == CHAIN_KIND_SOLANA && a.MaxPerTx.GT(MaxU64) {
		return ErrInvalidParams.Wrapf("asset %s: max_per_tx above u64", a.OriginAddress)
	}
	if a.Ta != "" {
		want := tokentypes.TAString(WrappedTA(a.OriginChain, a.OriginAddress))
		if a.Ta != want {
			return ErrInvalidParams.Wrapf("asset %s: ta %s, the derived TA is %s", a.OriginAddress, a.Ta, want)
		}
	}
	return nil
}

// FindAttester returns the attester whose operator is addr.
func (p Params) FindAttester(operator string) (Attester, bool) {
	for _, a := range p.Attesters {
		if a.Operator == operator {
			return a, true
		}
	}
	return Attester{}, false
}

// FindChain returns the chain with this id.
func (p Params) FindChain(id string) (ChainConfig, bool) {
	for _, c := range p.Chains {
		if c.Id == id {
			return c, true
		}
	}
	return ChainConfig{}, false
}

// FindAsset returns the asset of an origin token on a chain.
func (p Params) FindAsset(chain, originAddress string) (Asset, bool) {
	for _, a := range p.Assets {
		if a.OriginChain == chain && a.OriginAddress == originAddress {
			return a, true
		}
	}
	return Asset{}, false
}

// AssetByTA returns the asset whose wrapped token is ta.
func (p Params) AssetByTA(ta string) (Asset, bool) {
	for _, a := range p.Assets {
		if a.Ta == ta {
			return a, true
		}
	}
	return Asset{}, false
}

// String renders an inbound key for errors and logs.
func (k InboundKey) Label() string {
	return fmt.Sprintf("%s/%s/%d", k.Chain, k.OriginTxId, k.EventIndex)
}

func isZero(bz []byte) bool {
	for _, b := range bz {
		if b != 0 {
			return false
		}
	}
	return true
}

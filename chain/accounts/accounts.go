// Package accounts names the protocol module accounts of 01 §2.5 and their permissions.
//
// It is a leaf package (no dependencies on app or x/*) so that every module can refer to
// shared accounts such as the treasury without import cycles. The app registers exactly
// this table in x/auth; a test checks it against the spec.
package accounts

import authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"

// Names of the protocol module accounts (01 §2.5). Standard SDK module accounts
// (fee_collector, distribution, mint, bonded/not_bonded pools, gov, transfer) are
// registered by the app next to these.
const (
	// Token mints and burns x/token denoms ("t/{TA}").
	Token = "token"
	// Launchpad holds curve tokens and the collected quote (P02).
	Launchpad = "launchpad"
	// AMM holds pool reserves and mints LP shares (P02).
	AMM = "amm"
	// Names collects nothing itself; the account exists for x/names (P03).
	Names = "names"
	// NFTLaunch escrows NFT mint proceeds (P03).
	NFTLaunch = "nftlaunch"
	// NFTMarket escrows listed NFTs and offer funds (P03).
	NFTMarket = "nftmarket"
	// Bridge mints and burns wrapped assets (P14).
	Bridge = "bridge"
	// Treasury receives protocol fees; it is spent through governance only.
	Treasury = "treasury"
	// Burn is the black hole for LP after graduation and MINIMUM_LIQUIDITY.
	Burn = "burn"
)

// Permission pairs a module account with its x/auth permissions.
type Permission struct {
	Account     string
	Permissions []string
}

// Protocol returns the protocol module accounts of 01 §2.5 in spec order.
func Protocol() []Permission {
	return []Permission{
		{Account: Token, Permissions: []string{authtypes.Minter, authtypes.Burner}},
		{Account: Launchpad},
		{Account: AMM, Permissions: []string{authtypes.Minter, authtypes.Burner}},
		{Account: Names},
		{Account: NFTLaunch},
		{Account: NFTMarket},
		{Account: Bridge, Permissions: []string{authtypes.Minter, authtypes.Burner}},
		{Account: Treasury},
		{Account: Burn, Permissions: []string{authtypes.Burner}},
	}
}

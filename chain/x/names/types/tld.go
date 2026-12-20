package types

import "github.com/slipperyjar/degen-chain/chain/app/params"

// tldName is the implied TLD of every name: the public short brand lowercased would change on
// a rebrand, so the codename is used (01 §1: "degen" may stay internal; the TLD is fixed with
// the freeze list of 04 §4).
func tldName() string {
	return params.CodeName
}

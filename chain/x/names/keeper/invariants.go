package keeper

import (
	"context"
	"errors"
	"fmt"

	"cosmossdk.io/collections"

	"github.com/slipperyjar/degen-chain/chain/invariants"
	"github.com/slipperyjar/degen-chain/chain/x/names/types"
)

// Invariants lists the x/names invariants.
func (k Keeper) Invariants() []invariants.Invariant {
	return []invariants.Invariant{
		{Module: types.ModuleName, Name: "index", Check: k.CheckIndexInvariant},
	}
}

// CheckIndexInvariant verifies that the owner index matches the records and that primary
// entries and primary_for flags agree: Primary[a] = n ⇔ names[n].primary_for = a, and then a
// owns n (stale entries after expiry keep their owner, so this holds with lazy expiry too).
func (k Keeper) CheckIndexInvariant(ctx context.Context) error {
	var broken []string
	records := 0
	err := k.Names.Walk(ctx, nil, func(name string, r types.NameRecord) (bool, error) {
		records++
		owner, err := k.addressCodec.StringToBytes(r.Owner)
		if err != nil {
			return true, err
		}
		if has, err := k.NamesByOwner.Has(ctx, collections.Join(owner, name)); err != nil {
			return true, err
		} else if !has {
			broken = append(broken, fmt.Sprintf("%s missing from the owner index", name))
		}
		if r.PrimaryFor != "" {
			if r.PrimaryFor != r.Owner {
				broken = append(broken, fmt.Sprintf("%s: primary_for %s is not the owner %s", name, r.PrimaryFor, r.Owner))
			}
			if cur, err := k.Primary.Get(ctx, owner); err != nil || cur != name {
				broken = append(broken, fmt.Sprintf("%s: flagged primary but the primary entry is %q", name, cur))
			}
		}
		return false, nil
	})
	if err != nil {
		return err
	}
	indexed := 0
	if err := k.NamesByOwner.Walk(ctx, nil, func(collections.Pair[[]byte, string]) (bool, error) {
		indexed++
		return false, nil
	}); err != nil {
		return err
	}
	if indexed != records {
		broken = append(broken, fmt.Sprintf("owner index has %d entries for %d names", indexed, records))
	}
	if err := k.Primary.Walk(ctx, nil, func(addr []byte, name string) (bool, error) {
		r, err := k.Names.Get(ctx, name)
		if errors.Is(err, collections.ErrNotFound) {
			broken = append(broken, fmt.Sprintf("primary entry points to missing name %s", name))
			return false, nil
		} else if err != nil {
			return true, err
		}
		owner, err := k.addressCodec.BytesToString(addr)
		if err != nil {
			return true, err
		}
		if r.Owner != owner || r.PrimaryFor != owner {
			broken = append(broken, fmt.Sprintf("primary %s → %s: owner %s, primary_for %q", owner, name, r.Owner, r.PrimaryFor))
		}
		return false, nil
	}); err != nil {
		return err
	}
	if len(broken) > 0 {
		return fmt.Errorf("x/names index invariant broken: %v", broken)
	}
	return nil
}

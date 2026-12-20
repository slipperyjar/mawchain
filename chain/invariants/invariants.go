// Package invariants is the in-repo replacement for the deprecated x/crisis invariant registry
// (sdk.InvariantRegistry, module.HasInvariants): a module lists named checks of its state, and
// tests, simulations and operator tooling run them. Nothing runs them in consensus, so a broken
// invariant never halts the chain by itself.
package invariants

import (
	"context"
	"fmt"
)

// Invariant is one named state check of a module. Check returns nil when the state is sound.
type Invariant struct {
	Module string
	Name   string
	Check  func(ctx context.Context) error
}

// Route is "module/name".
func (i Invariant) Route() string { return i.Module + "/" + i.Name }

// Provider is implemented by the AppModule of every module with invariants.
type Provider interface {
	Invariants() []Invariant
}

// Run runs every invariant and returns the first broken one as an error.
func Run(ctx context.Context, all []Invariant) error {
	for _, inv := range all {
		if err := inv.Check(ctx); err != nil {
			return fmt.Errorf("invariant %s broken: %w", inv.Route(), err)
		}
	}
	return nil
}

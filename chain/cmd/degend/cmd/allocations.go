package cmd

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"

	sdkmath "cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/client"
	"github.com/cosmos/cosmos-sdk/client/flags"
	"github.com/cosmos/cosmos-sdk/codec"
	"github.com/cosmos/cosmos-sdk/server"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/cosmos/cosmos-sdk/x/genutil"
	genutiltypes "github.com/cosmos/cosmos-sdk/x/genutil/types"
	"github.com/spf13/cobra"

	"github.com/slipperyjar/degen-chain/chain/accounts"
	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/app/params"
)

// BpsDenominator is 100% in basis points.
const BpsDenominator = 10_000

// Allocations is the format of chain/scripts/genesis/allocations.json (01 §4).
type Allocations struct {
	Comment string `json:"$comment,omitempty"`
	// TotalSupply is the whole genesis supply of the native coin, in base units.
	TotalSupply string     `json:"totalSupply"`
	Categories  []Category `json:"categories"`
}

// Category is one line of the distribution (validators, faucet, treasury…).
type Category struct {
	ID         string      `json:"id"`
	Bps        uint32      `json:"bps"`
	Note       string      `json:"note,omitempty"`
	Recipients []Recipient `json:"recipients"`
}

// Recipient receives a share of a category. Exactly one of Key, Address, Module, Validators is set.
type Recipient struct {
	// Key is a key name in the keyring (localnet / docker testnet).
	Key string `json:"key,omitempty"`
	// Address is a bech32 account address (devnet / testnet).
	Address string `json:"address,omitempty"`
	// Module is a module account name (treasury).
	Module string `json:"module,omitempty"`
	// Validators splits the share equally between the genesis validators (--validator).
	Validators bool `json:"validators,omitempty"`
	// Bps is the share inside the category; may be omitted when the category has one recipient.
	Bps uint32 `json:"bps,omitempty"`
}

// AllocationEntry is the resolved balance of one genesis account.
type AllocationEntry struct {
	Address    sdk.AccAddress
	Module     string
	Amount     sdkmath.Int
	Categories []string
}

// AllocationPlan is the resolved distribution: entries sum up to Total exactly.
type AllocationPlan struct {
	Total sdkmath.Int
	// PerValidator is the balance each genesis validator gets from the validators category.
	PerValidator sdkmath.Int
	// Dust is the rounding remainder, given to the treasury (rounding in favor of the protocol).
	Dust    sdkmath.Int
	Entries []AllocationEntry
}

// ReadAllocations parses an allocations file.
func ReadAllocations(path string) (Allocations, error) {
	var a Allocations
	bz, err := os.ReadFile(path)
	if err != nil {
		return a, err
	}
	dec := json.NewDecoder(strings.NewReader(string(bz)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&a); err != nil {
		return a, fmt.Errorf("%s: %w", path, err)
	}
	return a, nil
}

// Plan resolves an allocation file. resolveKey maps key names to addresses.
func (a Allocations) Plan(validators []sdk.AccAddress, resolveKey func(string) (sdk.AccAddress, error)) (AllocationPlan, error) {
	total, ok := sdkmath.NewIntFromString(a.TotalSupply)
	if !ok || !total.IsPositive() {
		return AllocationPlan{}, fmt.Errorf("totalSupply %q must be a positive integer (base units)", a.TotalSupply)
	}
	plan := AllocationPlan{Total: total, PerValidator: sdkmath.ZeroInt()}
	byKey := map[string]*AllocationEntry{}
	var order []string
	add := func(addr sdk.AccAddress, module string, amount sdkmath.Int, category string) {
		k := addr.String()
		e, ok := byKey[k]
		if !ok {
			e = &AllocationEntry{Address: addr, Module: module, Amount: sdkmath.ZeroInt()}
			byKey[k] = e
			order = append(order, k)
		}
		e.Amount = e.Amount.Add(amount)
		if len(e.Categories) == 0 || e.Categories[len(e.Categories)-1] != category {
			e.Categories = append(e.Categories, category)
		}
	}

	var sumCat uint32
	seen := map[string]bool{}
	distributed := sdkmath.ZeroInt()
	for _, c := range a.Categories {
		if c.ID == "" || seen[c.ID] {
			return plan, fmt.Errorf("category id %q is empty or duplicate", c.ID)
		}
		seen[c.ID] = true
		if c.Bps == 0 {
			return plan, fmt.Errorf("category %s: bps must be positive", c.ID)
		}
		sumCat += c.Bps
		if len(c.Recipients) == 0 {
			return plan, fmt.Errorf("category %s: no recipients", c.ID)
		}
		catAmount := total.MulRaw(int64(c.Bps)).QuoRaw(BpsDenominator)

		var sumRec uint32
		for i, r := range c.Recipients {
			bps := r.Bps
			if bps == 0 && len(c.Recipients) == 1 {
				bps = BpsDenominator
			}
			if bps == 0 {
				return plan, fmt.Errorf("category %s recipient %d: bps is required when there are several recipients", c.ID, i)
			}
			sumRec += bps
			amount := catAmount.MulRaw(int64(bps)).QuoRaw(BpsDenominator)

			kinds := 0
			for _, set := range []bool{r.Key != "", r.Address != "", r.Module != "", r.Validators} {
				if set {
					kinds++
				}
			}
			if kinds != 1 {
				return plan, fmt.Errorf("category %s recipient %d: set exactly one of key, address, module, validators", c.ID, i)
			}

			switch {
			case r.Validators:
				if len(validators) == 0 {
					return plan, fmt.Errorf("category %s: needs at least one --validator", c.ID)
				}
				each := amount.QuoRaw(int64(len(validators)))
				if !plan.PerValidator.IsZero() {
					return plan, fmt.Errorf("category %s: only one validators recipient is allowed", c.ID)
				}
				plan.PerValidator = each
				for _, v := range validators {
					add(v, "", each, c.ID)
					distributed = distributed.Add(each)
				}
			case r.Module != "":
				if _, ok := app.GetMaccPerms()[r.Module]; !ok {
					return plan, fmt.Errorf("category %s: unknown module account %q", c.ID, r.Module)
				}
				add(authtypes.NewModuleAddress(r.Module), r.Module, amount, c.ID)
				distributed = distributed.Add(amount)
			case r.Address != "":
				addr, err := sdk.AccAddressFromBech32(r.Address)
				if err != nil {
					return plan, fmt.Errorf("category %s: %w", c.ID, err)
				}
				add(addr, "", amount, c.ID)
				distributed = distributed.Add(amount)
			default:
				if resolveKey == nil {
					return plan, fmt.Errorf("category %s: key %q needs a keyring", c.ID, r.Key)
				}
				addr, err := resolveKey(r.Key)
				if err != nil {
					return plan, fmt.Errorf("category %s: key %q: %w", c.ID, r.Key, err)
				}
				add(addr, "", amount, c.ID)
				distributed = distributed.Add(amount)
			}
		}
		if sumRec != BpsDenominator {
			return plan, fmt.Errorf("category %s: recipient bps sum to %d, want %d", c.ID, sumRec, BpsDenominator)
		}
	}
	if sumCat != BpsDenominator {
		return plan, fmt.Errorf("category bps sum to %d, want %d", sumCat, BpsDenominator)
	}

	plan.Dust = total.Sub(distributed)
	if plan.Dust.IsNegative() {
		return plan, errors.New("distributed more than totalSupply")
	}
	if plan.Dust.IsPositive() {
		add(authtypes.NewModuleAddress(accounts.Treasury), accounts.Treasury, plan.Dust, "rounding")
	}
	for _, k := range order {
		plan.Entries = append(plan.Entries, *byKey[k])
	}
	if got := plan.Sum(); !got.Equal(total) {
		return plan, fmt.Errorf("plan sums to %s, want %s", got, total)
	}
	return plan, nil
}

// Sum adds up every entry.
func (p AllocationPlan) Sum() sdkmath.Int {
	s := sdkmath.ZeroInt()
	for _, e := range p.Entries {
		s = s.Add(e.Amount)
	}
	return s
}

// ApplyToGenesis adds the planned accounts and balances to an app state. It refuses to run on
// a genesis that already holds native coins, so the final supply equals plan.Total exactly.
func (p AllocationPlan) ApplyToGenesis(cdc codec.Codec, state app.GenesisState) (app.GenesisState, error) {
	authGen := authtypes.GetGenesisStateFromAppState(cdc, state)
	bankGen := banktypes.GetGenesisStateFromAppState(cdc, state)
	if !bankGen.Supply.AmountOf(params.BaseDenom).IsZero() {
		return nil, fmt.Errorf("genesis already has %s supply: run apply-allocations on a fresh genesis", params.BaseDenom)
	}
	accs, err := authtypes.UnpackAccounts(authGen.Accounts)
	if err != nil {
		return nil, err
	}
	existing := map[string]bool{}
	for _, acc := range accs {
		existing[acc.GetAddress().String()] = true
	}
	perms := app.GetMaccPerms()
	for _, e := range p.Entries {
		addr := e.Address.String()
		if !existing[addr] {
			var acc authtypes.GenesisAccount = authtypes.NewBaseAccount(e.Address, nil, 0, 0)
			if e.Module != "" {
				acc = authtypes.NewEmptyModuleAccount(e.Module, perms[e.Module]...)
			}
			if err := acc.Validate(); err != nil {
				return nil, err
			}
			accs = append(accs, acc)
			existing[addr] = true
		}
		coins := sdk.NewCoins(sdk.NewCoin(params.BaseDenom, e.Amount))
		bankGen.Balances = append(bankGen.Balances, banktypes.Balance{Address: addr, Coins: coins})
		bankGen.Supply = bankGen.Supply.Add(coins...)
	}
	accs = authtypes.SanitizeGenesisAccounts(accs)
	if authGen.Accounts, err = authtypes.PackAccounts(accs); err != nil {
		return nil, err
	}
	bankGen.Balances = banktypes.SanitizeGenesisBalances(bankGen.Balances)
	if err := bankGen.Validate(); err != nil {
		return nil, fmt.Errorf("bank genesis: %w", err)
	}
	if got := bankGen.Supply.AmountOf(params.BaseDenom); !got.Equal(p.Total) {
		return nil, fmt.Errorf("genesis %s supply is %s, want %s", params.BaseDenom, got, p.Total)
	}

	out := make(app.GenesisState, len(state))
	for k, v := range state {
		out[k] = v
	}
	if out[authtypes.ModuleName], err = cdc.MarshalJSON(&authGen); err != nil {
		return nil, err
	}
	if out[banktypes.ModuleName], err = cdc.MarshalJSON(bankGen); err != nil {
		return nil, err
	}
	return out, nil
}

// Table renders the plan for humans.
func (p AllocationPlan) Table() string {
	var b strings.Builder
	entries := append([]AllocationEntry(nil), p.Entries...)
	sort.SliceStable(entries, func(i, j int) bool { return entries[i].Amount.GT(entries[j].Amount) })
	fmt.Fprintf(&b, "%-50s %-12s %28s  %s\n", "address", "module", "amount ("+params.BaseDenom+")", "categories")
	for _, e := range entries {
		fmt.Fprintf(&b, "%-50s %-12s %28s  %s\n", e.Address, e.Module, e.Amount, strings.Join(e.Categories, ","))
	}
	fmt.Fprintf(&b, "total %s %s (rounding dust to %s: %s)\n", p.Sum(), params.BaseDenom, accounts.Treasury, p.Dust)
	return b.String()
}

const flagValidator = "validator"

func validatorFlag(cmd *cobra.Command) ([]sdk.AccAddress, error) {
	raw, err := cmd.Flags().GetStringSlice(flagValidator)
	if err != nil {
		return nil, err
	}
	out := make([]sdk.AccAddress, 0, len(raw))
	for _, s := range raw {
		addr, err := sdk.AccAddressFromBech32(s)
		if err != nil {
			return nil, fmt.Errorf("--%s %s: %w", flagValidator, s, err)
		}
		out = append(out, addr)
	}
	return out, nil
}

func keyResolver(clientCtx client.Context) func(string) (sdk.AccAddress, error) {
	return func(name string) (sdk.AccAddress, error) {
		if clientCtx.Keyring == nil {
			return nil, errors.New("no keyring (set --keyring-backend)")
		}
		rec, err := clientCtx.Keyring.Key(name)
		if err != nil {
			return nil, err
		}
		return rec.GetAddress()
	}
}

// NewApplyAllocationsCmd is `degend genesis apply-allocations [allocations.json]`.
func NewApplyAllocationsCmd(defaultNodeHome string) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "apply-allocations [allocations.json]",
		Short: "Add the genesis balances of allocations.json (01 §4) and check that they sum to totalSupply",
		Long: `Resolves allocations.json (keys from the keyring, addresses, module accounts and the
genesis validators given with --validator), adds accounts and balances to genesis.json and checks
that the native supply equals totalSupply exactly. Rounding dust goes to the treasury.
Run it on a fresh genesis (after init), before gentx and collect-gentxs.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			clientCtx, err := client.GetClientQueryContext(cmd)
			if err != nil {
				return err
			}
			validators, err := validatorFlag(cmd)
			if err != nil {
				return err
			}
			alloc, err := ReadAllocations(args[0])
			if err != nil {
				return err
			}
			plan, err := alloc.Plan(validators, keyResolver(clientCtx))
			if err != nil {
				return err
			}
			genFile := server.GetServerContextFromCmd(cmd).Config.GenesisFile()
			appState, appGenesis, err := genutiltypes.GenesisStateFromGenFile(genFile)
			if err != nil {
				return err
			}
			newState, err := plan.ApplyToGenesis(clientCtx.Codec, appState)
			if err != nil {
				return err
			}
			if appGenesis.AppState, err = json.MarshalIndent(newState, "", " "); err != nil {
				return err
			}
			if err := genutil.ExportGenesisFile(appGenesis, genFile); err != nil {
				return err
			}
			_, err = fmt.Fprint(cmd.ErrOrStderr(), plan.Table())
			return err
		},
	}
	cmd.Flags().StringSlice(flagValidator, nil, "account address of a genesis validator (repeat or comma-separate)")
	cmd.Flags().String(flags.FlagHome, defaultNodeHome, "node home directory")
	cmd.Flags().String(flags.FlagKeyringBackend, flags.DefaultKeyringBackend, "keyring backend (os|file|kwallet|pass|test)")
	return cmd
}

// NewValidatorStakeCmd is `degend genesis validator-stake [allocations.json] --validators N`.
func NewValidatorStakeCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "validator-stake [allocations.json]",
		Short: "Print the genesis balance (base units) of each validator for N genesis validators",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			n, err := cmd.Flags().GetUint("validators")
			if err != nil {
				return err
			}
			if n == 0 {
				return errors.New("--validators must be at least 1")
			}
			alloc, err := ReadAllocations(args[0])
			if err != nil {
				return err
			}
			// Placeholder addresses: only the validators share matters here.
			vals := make([]sdk.AccAddress, n)
			for i := range vals {
				vals[i] = authtypes.NewModuleAddress(fmt.Sprintf("validator-stake-%d", i))
			}
			fake := func(name string) (sdk.AccAddress, error) { return authtypes.NewModuleAddress("key-" + name), nil }
			plan, err := alloc.Plan(vals, fake)
			if err != nil {
				return err
			}
			_, err = fmt.Fprintln(cmd.OutOrStdout(), plan.PerValidator)
			return err
		},
	}
	cmd.Flags().Uint("validators", 1, "number of genesis validators")
	return cmd
}

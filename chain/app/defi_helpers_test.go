package app_test

import (
	"bufio"
	"crypto/sha256"
	"encoding/binary"
	"os"
	"regexp"
	"strings"
	"testing"
	"unicode"

	sdkmath "cosmossdk.io/math"
	abci "github.com/cometbft/cometbft/abci/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	authtypes "github.com/cosmos/cosmos-sdk/x/auth/types"
	"github.com/cosmos/gogoproto/proto"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/testutil/apptesting"
	launchpadtypes "github.com/slipperyjar/degen-chain/chain/x/launchpad/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// ledger tracks the expected balance of every participant to the base unit.
type ledger struct {
	t   *testing.T
	a   *apptesting.TestApp
	bal map[string]map[string]sdkmath.Int
}

func newLedger(t *testing.T, a *apptesting.TestApp) *ledger {
	return &ledger{t: t, a: a, bal: map[string]map[string]sdkmath.Int{}}
}

// track records the current on-chain balance of addr in denom as the starting point.
func (l *ledger) track(addr sdk.AccAddress, denom string) {
	if l.bal[addr.String()] == nil {
		l.bal[addr.String()] = map[string]sdkmath.Int{}
	}
	l.bal[addr.String()][denom] = l.a.Balance(addr, denom)
}

func (l *ledger) get(addr sdk.AccAddress, denom string) sdkmath.Int {
	if v, ok := l.bal[addr.String()][denom]; ok {
		return v
	}
	return sdkmath.ZeroInt()
}

// add changes the expected balance; an untracked (addr, denom) starts at zero, which holds for
// denoms created during the test.
func (l *ledger) add(addr sdk.AccAddress, denom string, delta sdkmath.Int) {
	if l.bal[addr.String()] == nil {
		l.bal[addr.String()] = map[string]sdkmath.Int{}
	}
	l.bal[addr.String()][denom] = l.get(addr, denom).Add(delta)
	require.False(l.t, l.bal[addr.String()][denom].IsNegative(), "expected balance of %s in %s went negative", addr, denom)
}

// check compares every tracked balance with the chain.
func (l *ledger) check() {
	l.t.Helper()
	for addr, denoms := range l.bal {
		acc := sdk.MustAccAddressFromBech32(addr)
		for denom, want := range denoms {
			require.Equal(l.t, want.String(), l.a.Balance(acc, denom).String(), "balance of %s in %s", addr, denom)
		}
	}
}

func modAddr(name string) sdk.AccAddress { return authtypes.NewModuleAddress(name) }

// deliverOK delivers msgs signed by signer and requires success.
func deliverOK(t *testing.T, a *apptesting.TestApp, signer apptesting.Account, gas uint64, msgs ...sdk.Msg) *abci.ExecTxResult {
	t.Helper()
	res := a.DeliverTx(signer, gas, msgs...)
	require.Zero(t, res.Code, "tx failed: %s", res.Log)
	return res
}

// typedEvents decodes the events of type T.
func typedEvents[T proto.Message](t *testing.T, events []abci.Event) []T {
	t.Helper()
	var zero T
	name := proto.MessageName(zero)
	var out []T
	for _, ev := range events {
		if ev.Type != name {
			continue
		}
		msg, err := sdk.ParseTypedEvent(ev)
		require.NoError(t, err)
		out = append(out, msg.(T))
	}
	return out
}

// grindSalt finds a salt whose TA ends with suffix (deterministic per creator and counter).
func grindSalt(t testing.TB, creator sdk.AccAddress, suffix string, n uint64) [tokentypes.SaltLength]byte {
	t.Helper()
	seed := sha256.Sum256(binary.BigEndian.AppendUint64(creator.Bytes(), n))
	salt, _, err := launchpadtypes.GrindSalt(creator, suffix, seedReader(seed[:]), 1<<24)
	require.NoError(t, err)
	return salt
}

type seedReader []byte

func (r seedReader) Read(p []byte) (int, error) { return copy(p, r), nil }

var parenthesized = regexp.MustCompile(`\([^)]*\)`)

// specEventFields parses the table of 01 §13 into "module.EventName" → required attribute keys.
func specEventFields(t *testing.T) map[string][]string {
	t.Helper()
	f, err := os.Open(chainSpec)
	require.NoError(t, err)
	defer f.Close()

	out := map[string][]string{}
	inSection := false
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		switch {
		case strings.HasPrefix(line, "## §13"):
			inSection = true
			continue
		case inSection && (strings.HasPrefix(line, "## ") || line == "---"):
			inSection = false
		}
		if !inSection || !strings.HasPrefix(line, "| `") {
			continue
		}
		cells := strings.Split(strings.Trim(line, "|"), "|")
		name := strings.Trim(strings.TrimSpace(cells[0]), "`")
		if strings.HasSuffix(name, ".*") {
			continue // families described elsewhere (names.*, bridge.*…)
		}
		// Notes in parentheses ("(initial supply — …)", "kind(metadata|mint)") are not fields.
		fieldsCell := parenthesized.ReplaceAllString(strings.TrimSpace(cells[1]), "")
		var fields []string
		for _, fld := range strings.Split(fieldsCell, ",") {
			fld = strings.TrimSpace(fld)
			if i := strings.Index(fld, "/"); i >= 0 {
				fld = fld[:i]
			}
			if fld != "" {
				fields = append(fields, fld)
			}
		}
		// "amm.EventLiquidityAdded/Removed" lists two events: the last word is swapped.
		if i := strings.Index(name, "/"); i >= 0 {
			first := name[:i]
			base := first[:strings.LastIndexFunc(first, unicode.IsUpper)]
			out[first] = fields
			out[base+name[i+1:]] = fields
			continue
		}
		out[name] = fields
	}
	require.NoError(t, sc.Err())
	require.NotEmpty(t, out, "01 §13 table not found")
	return out
}

// requireSpecFields checks that every event of a module listed in 01 §13 carries the required
// attribute keys. It returns how many events were checked.
func requireSpecFields(t *testing.T, spec map[string][]string, events []abci.Event) int {
	t.Helper()
	checked := 0
	for _, ev := range events {
		short := strings.TrimPrefix(ev.Type, "degen.")
		short = strings.Replace(short, ".v1.", ".", 1)
		fields, ok := spec[short]
		if !ok {
			continue
		}
		keys := map[string]bool{}
		for _, attr := range ev.Attributes {
			keys[attr.Key] = true
		}
		for _, f := range fields {
			require.True(t, keys[f], "%s lacks the 01 §13 field %q", ev.Type, f)
		}
		checked++
	}
	return checked
}

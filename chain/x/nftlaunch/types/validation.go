package types

import (
	"regexp"
	"strconv"
	"strings"
	"time"

	sdkmath "cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"

	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Limits of collections (01 §10).
const (
	MaxSymbolLen         = 10
	MaxNameLen           = 64
	MaxDescriptionLen    = 1000
	MaxURILen            = 512
	MaxPhaseNameLen      = 32
	MaxRoyaltyBps        = 1000
	MaxSupplyLimit       = 100_000
	MaxPhases            = 10
	MaxMintPerTx         = 10
	MaxAdminMintPerTx    = 100
	TokenURISuffix       = ".json"
	baseURITrailingSlash = "/"
)

var (
	symbolRe = regexp.MustCompile(`^[A-Z0-9]{1,10}$`)
	// URISchemes are the schemes accepted for image_uri, base_uri and placeholder_uri.
	URISchemes = []string{"https", "ipfs"}
)

// ValidateSymbol checks ^[A-Z0-9]{1,10}$ (same rule as token symbols).
func ValidateSymbol(symbol string) error {
	if !symbolRe.MatchString(symbol) {
		return ErrInvalidCollection.Wrapf("symbol %q must match ^[A-Z0-9]{1,%d}$", symbol, MaxSymbolLen)
	}
	return nil
}

// validateLabel checks a single-line display string: 1..maxLen characters, the character rules
// of token names (no control, bidi, zero-width, non-ASCII spaces), no leading/trailing spaces.
func validateLabel(field, s string, maxLen int) error {
	if reason, ok := tokentypes.CheckText(s, false); !ok {
		return ErrInvalidCollection.Wrapf("%s: %s", field, reason)
	}
	if n := tokentypes.RuneLen(s); n < 1 || n > maxLen {
		return ErrInvalidCollection.Wrapf("%s: length %d, want 1..%d characters", field, n, maxLen)
	}
	if strings.TrimSpace(s) != s {
		return ErrInvalidCollection.Wrapf("%s: leading or trailing space", field)
	}
	return nil
}

// ValidateCollectionName checks a collection name (1..64 characters).
func ValidateCollectionName(name string) error {
	return validateLabel("name", name, MaxNameLen)
}

// ValidateDescription checks a description: up to 1000 characters, newlines allowed.
func ValidateDescription(d string) error {
	if reason, ok := tokentypes.CheckText(d, true); !ok {
		return ErrInvalidCollection.Wrapf("description: %s", reason)
	}
	if n := tokentypes.RuneLen(d); n > MaxDescriptionLen {
		return ErrInvalidCollection.Wrapf("description: %d characters, max %d", n, MaxDescriptionLen)
	}
	return nil
}

// ValidateURI checks an optional https or ipfs URI of at most 512 bytes.
func ValidateURI(field, uri string) error {
	if uri == "" {
		return nil
	}
	if err := tokentypes.ValidateURL(uri, MaxURILen, URISchemes, nil); err != nil {
		return ErrInvalidCollection.Wrapf("%s: %v", field, err)
	}
	return nil
}

// ValidateBaseURI checks a base URI: a valid URI that ends with "/" (token_uri appends the id).
func ValidateBaseURI(uri string) error {
	if uri == "" {
		return ErrInvalidCollection.Wrap("base_uri: empty")
	}
	if err := ValidateURI("base_uri", uri); err != nil {
		return err
	}
	if !strings.HasSuffix(uri, baseURITrailingSlash) {
		return ErrInvalidCollection.Wrap(`base_uri: must end with "/"`)
	}
	return nil
}

// ValidatePrice checks 0 <= price <= the token supply cap (so price × quantity cannot overflow).
func ValidatePrice(field string, price sdkmath.Int) error {
	if price.IsNil() || price.IsNegative() {
		return ErrInvalidPhases.Wrapf("%s: must be a non-negative integer", field)
	}
	if price.GT(tokentypes.MaxSupply) {
		return ErrInvalidPhases.Wrapf("%s: %s exceeds %s", field, price, tokentypes.MaxSupply)
	}
	return nil
}

// ValidatePhases checks the phase list: at most MaxPhases, valid fields, ordered by start time,
// non-overlapping; only the last phase may be open-ended.
func ValidatePhases(phases []Phase) error {
	if len(phases) > MaxPhases {
		return ErrInvalidPhases.Wrapf("%d phases, max %d", len(phases), MaxPhases)
	}
	for i, p := range phases {
		if err := validateLabel("phase name", p.Name, MaxPhaseNameLen); err != nil {
			return ErrInvalidPhases.Wrapf("phases[%d]: %v", i, err)
		}
		if p.StartTime.Unix() <= 0 {
			return ErrInvalidPhases.Wrapf("phases[%d]: start_time is required", i)
		}
		if p.EndTime != nil && !p.EndTime.After(p.StartTime) {
			return ErrInvalidPhases.Wrapf("phases[%d]: end_time must be after start_time", i)
		}
		if err := ValidatePrice("phases["+strconv.Itoa(i)+"].price", p.Price); err != nil {
			return err
		}
		if len(p.MerkleRoot) != 0 && len(p.MerkleRoot) != HashLength {
			return ErrInvalidPhases.Wrapf("phases[%d]: merkle_root has %d bytes, want 0 or %d", i, len(p.MerkleRoot), HashLength)
		}
		if i == 0 {
			continue
		}
		prev := phases[i-1]
		if prev.EndTime == nil {
			return ErrInvalidPhases.Wrapf("phases[%d]: only the last phase may have no end_time", i-1)
		}
		if p.StartTime.Before(*prev.EndTime) {
			return ErrInvalidPhases.Wrapf("phases[%d] starts before phases[%d] ends", i, i-1)
		}
	}
	return nil
}

// IsActive reports whether the phase accepts mints at time now: start <= now < end.
func (p Phase) IsActive(now time.Time) bool {
	return !now.Before(p.StartTime) && (p.EndTime == nil || now.Before(*p.EndTime))
}

// ActivePhase returns the index of the phase active at now, or -1.
func ActivePhase(phases []Phase, now time.Time) int {
	for i, p := range phases {
		if p.IsActive(now) {
			return i
		}
	}
	return -1
}

// IsAllowlist reports whether the phase requires a merkle proof.
func (p Phase) IsAllowlist() bool {
	return len(p.MerkleRoot) != 0
}

// ValidateRoyalty checks royalty_bps <= 1000.
func ValidateRoyalty(bps uint32) error {
	if bps > MaxRoyaltyBps {
		return ErrInvalidCollection.Wrapf("royalty_bps: %d, max %d", bps, MaxRoyaltyBps)
	}
	return nil
}

// ValidateMaxSupply checks 1 <= max_supply <= 100000.
func ValidateMaxSupply(n uint32) error {
	if n < 1 || n > MaxSupplyLimit {
		return ErrInvalidCollection.Wrapf("max_supply: %d, want 1..%d", n, MaxSupplyLimit)
	}
	return nil
}

// Validate checks every stored field of a collection (MsgCreateCollection and genesis).
func (c Collection) Validate() error {
	if _, err := ParseCollectionAddress(c.Address); err != nil {
		return err
	}
	if _, err := sdk.AccAddressFromBech32(c.Creator); err != nil {
		return ErrInvalidAddress.Wrapf("creator: %v", err)
	}
	if err := ValidateSymbol(c.Symbol); err != nil {
		return err
	}
	if err := ValidateCollectionName(c.Name); err != nil {
		return err
	}
	if err := ValidateDescription(c.Description); err != nil {
		return err
	}
	if err := ValidateURI("image_uri", c.ImageUri); err != nil {
		return err
	}
	if c.BaseUri != "" {
		if err := ValidateBaseURI(c.BaseUri); err != nil {
			return err
		}
	}
	if err := ValidateURI("placeholder_uri", c.PlaceholderUri); err != nil {
		return err
	}
	if c.BaseUri == "" && c.PlaceholderUri == "" {
		return ErrInvalidCollection.Wrap("set base_uri or placeholder_uri")
	}
	if err := ValidateMaxSupply(c.MaxSupply); err != nil {
		return err
	}
	if c.Minted > c.MaxSupply {
		return ErrInvalidCollection.Wrapf("minted %d > max_supply %d", c.Minted, c.MaxSupply)
	}
	if err := ValidateRoyalty(c.RoyaltyBps); err != nil {
		return err
	}
	if _, err := sdk.AccAddressFromBech32(c.RoyaltyRecipient); err != nil {
		return ErrInvalidAddress.Wrapf("royalty_recipient: %v", err)
	}
	if err := ValidatePhases(c.Phases); err != nil {
		return err
	}
	if len(c.PhaseMinted) != len(c.Phases) {
		return ErrInvalidCollection.Wrapf("phase_minted has %d entries for %d phases", len(c.PhaseMinted), len(c.Phases))
	}
	var phaseTotal uint64
	for _, n := range c.PhaseMinted {
		phaseTotal += uint64(n)
	}
	if phaseTotal > uint64(c.Minted) {
		return ErrInvalidCollection.Wrapf("phase mints %d exceed minted %d", phaseTotal, c.Minted)
	}
	if c.Proceeds.IsNil() || c.Proceeds.IsNegative() {
		return ErrInvalidCollection.Wrap("proceeds must be a non-negative integer")
	}
	return nil
}

// Revealed reports whether base_uri is set.
func (c Collection) Revealed() bool {
	return c.BaseUri != ""
}

// TokenURI returns the metadata URI of NFT id: placeholder_uri before the reveal,
// base_uri + id + ".json" after (01 §10).
func (c Collection) TokenURI(id string) string {
	if c.Revealed() {
		return c.BaseUri + id + TokenURISuffix
	}
	return c.PlaceholderUri
}

// ParseNftID parses a decimal NFT id "1".."max_supply" (01 §2.4) without leading zeros.
func ParseNftID(id string) (uint32, error) {
	if id == "" || id[0] == '0' || len(id) > 6 {
		return 0, ErrNftNotFound.Wrapf("nft id %q must be a decimal number without leading zeros", id)
	}
	n, err := strconv.ParseUint(id, 10, 32)
	if err != nil {
		return 0, ErrNftNotFound.Wrapf("nft id %q must be a decimal number", id)
	}
	return uint32(n), nil
}

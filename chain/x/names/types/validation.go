package types

import (
	"regexp"
	"strings"
	"time"

	sdk "github.com/cosmos/cosmos-sdk/types"

	nftlaunchtypes "github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
	tokentypes "github.com/slipperyjar/degen-chain/chain/x/token/types"
)

// Limits of names and records (01 §9).
const (
	MinNameLen  = 3
	MaxNameLen  = 20
	MaxTextLen  = 256
	AvatarNFT   = "nft:"
	nftSep      = "/"
	idnaHyphens = "--"
)

// TLD is the implied top-level domain: "<codename>" (".degen"); it is never stored.
var TLD = "." + tldName()

var nameRe = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{1,18})[a-z0-9]$`)

// ValidateName checks ^[a-z0-9](?:[a-z0-9-]{1,18})[a-z0-9]$ (3–20 characters) and refuses
// hyphens at positions 3–4 ("xn--" punycode and every other IDNA ACE prefix), so a name can
// never display as a different Unicode name.
func ValidateName(name string) error {
	if !nameRe.MatchString(name) {
		return ErrInvalidName.Wrapf("%q must be %d–%d characters of a-z, 0-9 and inner hyphens", name, MinNameLen, MaxNameLen)
	}
	if len(name) >= 4 && name[2:4] == idnaHyphens {
		return ErrInvalidName.Wrapf("%q: hyphens at positions 3–4 are reserved (punycode)", name)
	}
	return nil
}

// TrimTLD strips an optional trailing ".degen" (queries accept "anon.degen" and "anon").
func TrimTLD(name string) string {
	return strings.TrimSuffix(strings.ToLower(name), TLD)
}

// ValidateYears checks 1 <= years <= max_years.
func ValidateYears(years uint32, p Params) error {
	if years < 1 || years > p.MaxYears {
		return ErrInvalidYears.Wrapf("%d, want 1..%d", years, p.MaxYears)
	}
	return nil
}

// ParseAvatar splits "nft:{class_id}/{nft_id}" into a Collection Address and a decimal id.
func ParseAvatar(avatar string) (classID, nftID string, err error) {
	rest, ok := strings.CutPrefix(avatar, AvatarNFT)
	if !ok {
		return "", "", ErrInvalidRecords.Wrapf("avatar must look like %s{collection}/{id}", AvatarNFT)
	}
	classID, nftID, ok = strings.Cut(rest, nftSep)
	if !ok {
		return "", "", ErrInvalidRecords.Wrapf("avatar must look like %s{collection}/{id}", AvatarNFT)
	}
	if _, err := nftlaunchtypes.ParseCollectionAddress(classID); err != nil {
		return "", "", ErrInvalidRecords.Wrapf("avatar collection: %v", err)
	}
	if _, err := nftlaunchtypes.ParseNftID(nftID); err != nil {
		return "", "", ErrInvalidRecords.Wrapf("avatar id: %v", err)
	}
	return classID, nftID, nil
}

// Validate checks every record field (all of them are untrusted user text).
func (r Records) Validate() error {
	if r.Avatar != "" {
		if _, _, err := ParseAvatar(r.Avatar); err != nil {
			return err
		}
	}
	if r.X != "" {
		if err := tokentypes.ValidateXURL(r.X); err != nil {
			return ErrInvalidRecords.Wrapf("x: %v", err)
		}
	}
	if r.Telegram != "" {
		if err := tokentypes.ValidateTelegramURL(r.Telegram); err != nil {
			return ErrInvalidRecords.Wrapf("telegram: %v", err)
		}
	}
	if r.Website != "" {
		if err := tokentypes.ValidateWebsiteURL(r.Website); err != nil {
			return ErrInvalidRecords.Wrapf("website: %v", err)
		}
	}
	if reason, ok := tokentypes.CheckText(r.Text, true); !ok {
		return ErrInvalidRecords.Wrapf("text: %s", reason)
	}
	if n := tokentypes.RuneLen(r.Text); n > MaxTextLen {
		return ErrInvalidRecords.Wrapf("text: %d characters, max %d", n, MaxTextLen)
	}
	return nil
}

// Status returns the state of a record at now (01 §9): active before expires_at, then grace
// for grace_period, then available.
func (r NameRecord) Status(now time.Time, grace time.Duration) NameStatus {
	switch {
	case now.Before(r.ExpiresAt):
		return NAME_STATUS_ACTIVE
	case now.Before(r.ExpiresAt.Add(grace)):
		return NAME_STATUS_GRACE
	default:
		return NAME_STATUS_AVAILABLE
	}
}

// Validate checks a stored record (genesis).
func (r NameRecord) Validate() error {
	if err := ValidateName(r.Name); err != nil {
		return err
	}
	if _, err := sdk.AccAddressFromBech32(r.Owner); err != nil {
		return ErrInvalidAddress.Wrapf("owner of %s: %v", r.Name, err)
	}
	if r.PrimaryFor != "" && r.PrimaryFor != r.Owner {
		return ErrInvalidRecords.Wrapf("%s: primary_for %s is not the owner", r.Name, r.PrimaryFor)
	}
	return r.Records.Validate()
}

// DefaultGenesis returns the default genesis state.
func DefaultGenesis() *GenesisState {
	return &GenesisState{Params: DefaultParams(), Names: []NameRecord{}}
}

// Validate performs stateless validation of the genesis state.
func (gs GenesisState) Validate() error {
	if err := gs.Params.Validate(); err != nil {
		return err
	}
	names := make(map[string]bool, len(gs.Names))
	primaries := map[string]string{}
	for _, r := range gs.Names {
		if err := r.Validate(); err != nil {
			return err
		}
		if names[r.Name] {
			return ErrNameTaken.Wrapf("duplicate name %s", r.Name)
		}
		names[r.Name] = true
		if r.PrimaryFor != "" {
			if other, dup := primaries[r.PrimaryFor]; dup {
				return ErrInvalidRecords.Wrapf("%s has two primary names: %s and %s", r.PrimaryFor, other, r.Name)
			}
			primaries[r.PrimaryFor] = r.Name
		}
	}
	return nil
}

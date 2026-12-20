package types

import (
	"errors"
	"fmt"
	"math/big"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	sdkmath "cosmossdk.io/math"
)

// Limits of token fields (01 §6).
const (
	MaxSymbolLen      = 10
	MaxNameLen        = 32
	MaxDecimals       = 18
	MaxImageURILen    = 512
	MaxSocialURLLen   = 256
	ImageSHA256HexLen = 64
)

var (
	symbolRe = regexp.MustCompile(`^[A-Z0-9]{1,10}$`)
	sha256Re = regexp.MustCompile(`^[0-9a-f]{64}$`)

	// MaxSupply caps the total supply of any token: 2^128 - 1 base units. Keeping supplies
	// below 2^128 guarantees that products of two amounts (AMM invariant, isqrt(a*b))
	// fit into the 256-bit sdkmath.Int.
	MaxSupply = sdkmath.NewIntFromBigInt(new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 128), big.NewInt(1)))

	// xHosts and telegramHosts are the allowlisted hosts of social links (01 §6).
	xHosts        = []string{"x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"}
	telegramHosts = []string{"t.me", "www.t.me"}

	// SafeImageSchemes is the hard upper bound for Params.allowed_image_schemes: governance may
	// narrow the list but can never enable javascript:, data: or plain http:.
	SafeImageSchemes = []string{"https", "ipfs", "ar"}
)

// invisibleLetters are code points of letter categories that render as blank space and are a
// common spoofing tool (Hangul fillers, braille blank). They are rejected like zero-width chars.
var invisibleLetters = map[rune]bool{
	0x115F: true, 0x1160: true, 0x3164: true, 0xFFA0: true, 0x2800: true,
}

// IsUnsafeRune reports whether r must never appear in user-visible token text: control
// characters (Cc), format characters (Cf: bidi controls U+202A–U+202E, U+2066–U+2069, LRM/RLM,
// zero-width U+200B–U+200D, U+2060, BOM), line/paragraph separators, private use, surrogates,
// unassigned code points, non-ASCII spaces and invisible fillers. Only U+0020 is allowed as space.
func IsUnsafeRune(r rune) bool {
	if r == ' ' {
		return false
	}
	if r == utf8.RuneError || invisibleLetters[r] {
		return true
	}
	if unicode.Is(unicode.Zs, r) {
		return true // NBSP, en/em spaces, ideographic space…
	}
	// IsGraphic = L, M, N, P, S, Zs. Everything else (Cc, Cf, Co, Cs, Cn, Zl, Zp) is unsafe.
	return !unicode.IsGraphic(r)
}

// checkText validates encoding and characters of untrusted text. allowNewline permits '\n'.
func checkText(s string, allowNewline bool) (string, bool) {
	if !utf8.ValidString(s) {
		return "invalid UTF-8", false
	}
	for _, r := range s {
		if allowNewline && r == '\n' {
			continue
		}
		if IsUnsafeRune(r) {
			return "forbidden character " + quoteRune(r), false
		}
	}
	return "", true
}

func quoteRune(r rune) string {
	return fmt.Sprintf("U+%04X", r)
}

// ValidateSymbol checks ^[A-Z0-9]{1,10}$.
func ValidateSymbol(symbol string) error {
	if !symbolRe.MatchString(symbol) {
		return ErrInvalidSymbol.Wrapf("%q must match ^[A-Z0-9]{1,%d}$", symbol, MaxSymbolLen)
	}
	return nil
}

// ValidateName checks 1–32 printable characters without control, bidi, zero-width or
// non-ASCII space characters, and without leading or trailing spaces.
func ValidateName(name string) error {
	if reason, ok := checkText(name, false); !ok {
		return ErrInvalidName.Wrap(reason)
	}
	n := utf8.RuneCountInString(name)
	if n < 1 || n > MaxNameLen {
		return ErrInvalidName.Wrapf("length %d, want 1..%d characters", n, MaxNameLen)
	}
	if strings.TrimSpace(name) != name {
		return ErrInvalidName.Wrap("leading or trailing space")
	}
	return nil
}

// ValidateDecimals checks 0..18.
func ValidateDecimals(decimals uint32) error {
	if decimals > MaxDecimals {
		return ErrInvalidDecimals.Wrapf("%d, want 0..%d", decimals, MaxDecimals)
	}
	return nil
}

// ValidateMetadata checks every metadata field against the rules of 01 §6 and the params.
func ValidateMetadata(m Metadata, p Params) error {
	if reason, ok := checkText(m.Description, true); !ok {
		return ErrInvalidMetadata.Wrapf("description: %s", reason)
	}
	if n := utf8.RuneCountInString(m.Description); n > int(p.MaxDescriptionLen) {
		return ErrInvalidMetadata.Wrapf("description: %d characters, max %d", n, p.MaxDescriptionLen)
	}
	if m.ImageUri != "" {
		if err := validateURL(m.ImageUri, MaxImageURILen, p.AllowedImageSchemes, nil); err != nil {
			return ErrInvalidMetadata.Wrapf("image_uri: %v", err)
		}
	}
	if m.ImageSha256 != "" && !sha256Re.MatchString(m.ImageSha256) {
		return ErrInvalidMetadata.Wrapf("image_sha256: want %d lowercase hex characters", ImageSHA256HexLen)
	}
	if m.X != "" {
		if err := validateURL(m.X, MaxSocialURLLen, []string{"https"}, xHosts); err != nil {
			return ErrInvalidMetadata.Wrapf("x: %v", err)
		}
	}
	if m.Telegram != "" {
		if err := validateURL(m.Telegram, MaxSocialURLLen, []string{"https"}, telegramHosts); err != nil {
			return ErrInvalidMetadata.Wrapf("telegram: %v", err)
		}
	}
	if m.Website != "" {
		if err := validateURL(m.Website, MaxSocialURLLen, []string{"https"}, nil); err != nil {
			return ErrInvalidMetadata.Wrapf("website: %v", err)
		}
	}
	return nil
}

// validateURL checks length, characters, scheme, host allowlist and the absence of userinfo
// (https://x.com@evil.example is rejected).
func validateURL(raw string, maxLen int, schemes, hosts []string) error {
	if len(raw) > maxLen {
		return fmt.Errorf("longer than %d bytes", maxLen)
	}
	for _, r := range raw {
		if r > unicode.MaxASCII || r <= ' ' || r == 0x7F {
			return errors.New("must be printable ASCII without spaces (percent-encode the rest)")
		}
	}
	u, err := url.Parse(raw)
	if err != nil {
		return errors.New("not a URL")
	}
	if !slices.Contains(schemes, u.Scheme) {
		return fmt.Errorf("scheme %q not allowed, want one of %s", u.Scheme, strings.Join(schemes, ", "))
	}
	if u.Opaque != "" || u.Host == "" {
		return errors.New("missing host")
	}
	if u.User != nil {
		return errors.New("userinfo is not allowed")
	}
	if hosts != nil && !slices.Contains(hosts, strings.ToLower(u.Hostname())) {
		return fmt.Errorf("host %q not allowed, want one of %s", u.Hostname(), strings.Join(hosts, ", "))
	}
	return nil
}

// ValidateSupply checks 0 <= amount <= MaxSupply.
func ValidateSupply(amount sdkmath.Int) error {
	if amount.IsNil() || amount.IsNegative() {
		return ErrInvalidAmount.Wrap("amount must be a non-negative integer")
	}
	if amount.GT(MaxSupply) {
		return ErrSupplyCap.Wrapf("%s > max supply %s", amount, MaxSupply)
	}
	return nil
}

// ValidatePositive checks 0 < amount <= MaxSupply.
func ValidatePositive(amount sdkmath.Int) error {
	if err := ValidateSupply(amount); err != nil {
		return err
	}
	if amount.IsZero() {
		return ErrInvalidAmount.Wrap("amount must be positive")
	}
	return nil
}

package types

import "unicode/utf8"

// Validation helpers shared with the other modules that store untrusted user text and links
// (x/nftlaunch collections, x/names records). They apply exactly the rules of x/token (01 §6),
// so every name, description and link on the chain is filtered the same way.

// CheckText validates untrusted text: valid UTF-8 and no unsafe runes (IsUnsafeRune). With
// allowNewline, '\n' is accepted. It returns a human-readable reason when the text is rejected.
func CheckText(s string, allowNewline bool) (reason string, ok bool) {
	return checkText(s, allowNewline)
}

// RuneLen returns the length of s in Unicode code points (limits count characters, not bytes).
func RuneLen(s string) int {
	return utf8.RuneCountInString(s)
}

// ValidateURL checks a link: at most maxLen bytes of printable ASCII, a scheme from schemes,
// a host, no userinfo and, when hosts is not nil, a host from that allowlist.
func ValidateURL(raw string, maxLen int, schemes, hosts []string) error {
	return validateURL(raw, maxLen, schemes, hosts)
}

// ValidateXURL checks an https link to X (x.com, twitter.com and their www/mobile hosts).
func ValidateXURL(raw string) error {
	return validateURL(raw, MaxSocialURLLen, []string{"https"}, xHosts)
}

// ValidateTelegramURL checks an https link to Telegram (t.me, www.t.me).
func ValidateTelegramURL(raw string) error {
	return validateURL(raw, MaxSocialURLLen, []string{"https"}, telegramHosts)
}

// ValidateWebsiteURL checks an https link to any host.
func ValidateWebsiteURL(raw string) error {
	return validateURL(raw, MaxSocialURLLen, []string{"https"}, nil)
}

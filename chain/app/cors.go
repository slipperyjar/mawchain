package app

import (
	"fmt"
	"net/http"
	"strings"

	servertypes "github.com/cosmos/cosmos-sdk/server/types"
	"github.com/gorilla/mux"
	"github.com/spf13/cast"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

// CORSConfigSection is the custom [cors] section of app.toml.
const CORSConfigSection = "cors"

// FlagCORSAllowedOrigins is the app.toml key (and viper path) of the REST CORS allowlist.
const FlagCORSAllowedOrigins = CORSConfigSection + ".allowed-origins"

// CORSConfig is the [cors] section of app.toml.
type CORSConfig struct {
	// AllowedOrigins are the browser origins allowed to call the REST API (1317).
	// The SDK only offers all-or-nothing CORS (api.enabled-unsafe-cors); this allowlist is
	// applied when unsafe CORS is off. Defaults to the app URLs from chain.json (00 §6).
	AllowedOrigins []string `mapstructure:"allowed-origins"`
}

// DefaultCORSConfig returns the default [cors] section.
func DefaultCORSConfig() CORSConfig {
	return CORSConfig{AllowedOrigins: append([]string(nil), params.AppOrigins...)}
}

// CORSAllowedOriginsFromAppOpts reads the allowlist from app.toml; a missing key means the default.
func CORSAllowedOriginsFromAppOpts(appOpts servertypes.AppOptions) ([]string, error) {
	if appOpts == nil {
		return DefaultCORSConfig().AllowedOrigins, nil
	}
	raw := appOpts.Get(FlagCORSAllowedOrigins)
	if raw == nil {
		return DefaultCORSConfig().AllowedOrigins, nil
	}
	origins, err := cast.ToStringSliceE(raw)
	if err != nil {
		return nil, fmt.Errorf("allowed-origins: %w", err)
	}
	for _, o := range origins {
		if o != "*" && !strings.HasPrefix(o, "http://") && !strings.HasPrefix(o, "https://") {
			return nil, fmt.Errorf("allowed-origins: %q is not an http(s) origin", o)
		}
		if strings.HasSuffix(o, "/") {
			return nil, fmt.Errorf("allowed-origins: %q must not end with a slash", o)
		}
	}
	return origins, nil
}

// CORSMiddleware answers CORS for allowlisted origins only. "*" allows any origin.
// Preflight requests (OPTIONS + Access-Control-Request-Method) from allowed origins get 204;
// everything else passes through untouched, so browsers block disallowed origins.
func CORSMiddleware(allowed []string) mux.MiddlewareFunc {
	set := make(map[string]bool, len(allowed))
	for _, o := range allowed {
		set[o] = true
	}
	allowAny := set["*"]
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			origin := r.Header.Get("Origin")
			if origin == "" || (!allowAny && !set[origin]) {
				next.ServeHTTP(w, r)
				return
			}
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Add("Vary", "Origin")
			if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
				h.Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
				h.Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With")
				h.Set("Access-Control-Max-Age", "600")
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

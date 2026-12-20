package app_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app"
	"github.com/slipperyjar/degen-chain/chain/app/params"
)

type mapOpts map[string]any

func (m mapOpts) Get(key string) any { return m[key] }

func serve(t *testing.T, allowed []string, method, origin string, preflight bool) (*httptest.ResponseRecorder, bool) {
	t.Helper()
	called := false
	h := app.CORSMiddleware(allowed)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		called = true
		w.WriteHeader(http.StatusOK)
	}))
	req := httptest.NewRequest(method, "/degen/token/v1/tokens", nil)
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	if preflight {
		req.Header.Set("Access-Control-Request-Method", http.MethodGet)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec, called
}

func TestCORSMiddleware(t *testing.T) {
	allowed := []string{"https://swap.degen.example", "http://localhost:5173"}

	rec, called := serve(t, allowed, http.MethodGet, "https://swap.degen.example", false)
	require.True(t, called)
	require.Equal(t, "https://swap.degen.example", rec.Header().Get("Access-Control-Allow-Origin"))
	require.Contains(t, rec.Header().Values("Vary"), "Origin")

	rec, called = serve(t, allowed, http.MethodOptions, "http://localhost:5173", true)
	require.False(t, called, "preflight is answered by the middleware")
	require.Equal(t, http.StatusNoContent, rec.Code)
	require.Equal(t, "GET, POST, OPTIONS", rec.Header().Get("Access-Control-Allow-Methods"))
	require.NotEmpty(t, rec.Header().Get("Access-Control-Allow-Headers"))

	rec, called = serve(t, allowed, http.MethodGet, "https://evil.example", false)
	require.True(t, called)
	require.Empty(t, rec.Header().Get("Access-Control-Allow-Origin"), "unknown origins get no CORS headers")

	rec, called = serve(t, allowed, http.MethodOptions, "https://evil.example", true)
	require.True(t, called, "disallowed preflight passes through and fails in the browser")
	require.Empty(t, rec.Header().Get("Access-Control-Allow-Origin"))

	rec, _ = serve(t, allowed, http.MethodGet, "", false)
	require.Empty(t, rec.Header().Get("Access-Control-Allow-Origin"), "same-origin and curl requests are untouched")

	rec, _ = serve(t, []string{"*"}, http.MethodGet, "https://anything.example", false)
	require.Equal(t, "https://anything.example", rec.Header().Get("Access-Control-Allow-Origin"))
}

func TestCORSAllowedOriginsFromAppOpts(t *testing.T) {
	def, err := app.CORSAllowedOriginsFromAppOpts(nil)
	require.NoError(t, err)
	require.Equal(t, params.AppOrigins, def)
	require.NotEmpty(t, def)

	def, err = app.CORSAllowedOriginsFromAppOpts(mapOpts{})
	require.NoError(t, err)
	require.Equal(t, params.AppOrigins, def, "missing key means the default")

	got, err := app.CORSAllowedOriginsFromAppOpts(mapOpts{app.FlagCORSAllowedOrigins: []any{"https://a.example", "http://localhost:1"}})
	require.NoError(t, err)
	require.Equal(t, []string{"https://a.example", "http://localhost:1"}, got)

	empty, err := app.CORSAllowedOriginsFromAppOpts(mapOpts{app.FlagCORSAllowedOrigins: []any{}})
	require.NoError(t, err)
	require.Empty(t, empty, "an empty list disables browser access")

	for _, bad := range [][]any{{"a.example"}, {"https://a.example/"}, {"ftp://a.example"}} {
		_, err := app.CORSAllowedOriginsFromAppOpts(mapOpts{app.FlagCORSAllowedOrigins: bad})
		require.Error(t, err, bad)
	}
}

func TestDefaultOriginsCoverApps(t *testing.T) {
	origins := app.DefaultCORSConfig().AllowedOrigins
	for _, o := range origins {
		require.Regexp(t, `^https?://[a-z0-9.:-]+$`, o)
	}
	require.Contains(t, origins, "https://"+params.Domain)
}

package rpcguard

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/require"
)

// fakeNode answers every call like a CometBFT RPC would and records what reached it.
type fakeNode struct {
	mu    sync.Mutex
	calls []string
}

func (n *fakeNode) record(s string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.calls = append(n.calls, s)
}

func (n *fakeNode) seen() []string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return append([]string{}, n.calls...)
}

func (n *fakeNode) handler(t *testing.T) http.Handler {
	up := websocket.Upgrader{}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/websocket" {
			c, err := up.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer c.Close()
			for {
				_, data, err := c.ReadMessage()
				if err != nil {
					return
				}
				var req rpcRequest
				require.NoError(t, json.Unmarshal(data, &req))
				n.record("ws " + req.Method)
				_ = c.WriteMessage(websocket.TextMessage, []byte(`{"jsonrpc":"2.0","id":`+string(req.ID)+`,"result":{"method":"`+req.Method+`"}}`))
			}
		}
		body, _ := io.ReadAll(r.Body)
		n.record(r.Method + " " + r.URL.Path + " " + r.URL.RawQuery + " " + string(body))
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":-1,"result":{}}`))
	})
}

func setup(t *testing.T) (*fakeNode, *httptest.Server) {
	t.Helper()
	node := &fakeNode{}
	upstream := httptest.NewServer(node.handler(t))
	t.Cleanup(upstream.Close)
	g, err := New(upstream.URL)
	require.NoError(t, err)
	front := httptest.NewServer(g)
	t.Cleanup(front.Close)
	return node, front
}

func do(t *testing.T, method, url, body string) (int, string) {
	t.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	require.NoError(t, err)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	require.NoError(t, err)
	return res.StatusCode, string(b)
}

func TestNewRejectsBadUpstreams(t *testing.T) {
	for _, u := range []string{"", "127.0.0.1:26657", "tcp://127.0.0.1:26657", "http://127.0.0.1:26657/rpc"} {
		_, err := New(u)
		require.Error(t, err, u)
	}
	_, err := New("http://127.0.0.1:26657/")
	require.NoError(t, err)
}

func TestURICalls(t *testing.T) {
	node, front := setup(t)
	code, _ := do(t, http.MethodGet, front.URL+"/status", "")
	require.Equal(t, http.StatusOK, code)
	code, _ = do(t, http.MethodGet, front.URL+"/abci_query?path=%22/store%22&data=0x01", "")
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, []string{"GET /status  ", `GET /abci_query path=%22/store%22&data=0x01 `}, node.seen())

	for _, path := range []string{
		"/dump_consensus_state", "/consensus_state", "/net_info", "/unconfirmed_txs", "/broadcast_tx_commit",
		"/unsafe_flush_mempool", "/dial_peers", "/broadcast_evidence", "/dump_consensus_state/", "//net_info",
		"/%64ump_consensus_state", "/Status",
	} {
		code, body := do(t, http.MethodGet, front.URL+path, "")
		require.Equal(t, http.StatusForbidden, code, path)
		require.Contains(t, body, `"code":-32601`, path)
	}
	// A POST to a method path is a URI call too (CometBFT ignores the body there).
	code, _ = do(t, http.MethodPost, front.URL+"/net_info", `{"method":"status"}`)
	require.Equal(t, http.StatusForbidden, code)
	// The route index lists unsafe routes.
	code, _ = do(t, http.MethodGet, front.URL+"/", "")
	require.Equal(t, http.StatusNotFound, code)
	require.Len(t, node.seen(), 2)
}

func TestJSONRPCBodies(t *testing.T) {
	node, front := setup(t)
	ok := []string{
		`{"jsonrpc":"2.0","id":1,"method":"abci_query","params":{"path":"/x"}}`,
		`  [{"jsonrpc":"2.0","id":1,"method":"status"},{"jsonrpc":"2.0","id":"b","method":"block","params":{"height":"5"}}]`,
		`{"jsonrpc":"2.0","id":2,"method":"broadcast_tx_sync","params":{"tx":"AQID"}}`,
	}
	for _, body := range ok {
		code, _ := do(t, http.MethodPost, front.URL+"/", body)
		require.Equal(t, http.StatusOK, code, body)
	}
	seen := node.seen()
	require.Len(t, seen, 3)
	for i, body := range ok {
		require.Equal(t, "POST /  "+body, seen[i], "the body reaches the node byte for byte")
	}

	refused := map[string]int{
		`{"jsonrpc":"2.0","id":1,"method":"dump_consensus_state"}`:                                  http.StatusForbidden,
		`{"jsonrpc":"2.0","id":1,"method":"net_info"}`:                                              http.StatusForbidden,
		`{"jsonrpc":"2.0","id":1,"method":"subscribe","params":{"query":"tm.event='Tx'"}}`:          http.StatusForbidden,
		`[{"jsonrpc":"2.0","id":1,"method":"status"},{"jsonrpc":"2.0","id":2,"method":"net_info"}]`: http.StatusForbidden,
		// encoding/json: the last of duplicate keys wins, and keys match case-insensitively, for the
		// node as for the guard.
		`{"jsonrpc":"2.0","id":1,"method":"status","method":"consensus_state"}`: http.StatusForbidden,
		`{"jsonrpc":"2.0","id":1,"method":"status","METHOD":"consensus_state"}`: http.StatusForbidden,
		`{"jsonrpc":"2.0","id":1}`:            http.StatusForbidden,
		`{"jsonrpc":"2.0","id":1,"method":7}`: http.StatusBadRequest,
		`not json`:                            http.StatusBadRequest,
		`[]`:                                  http.StatusBadRequest,
		`[` + strings.Repeat(`{"method":"status"},`, MaxBatch) + `{"method":"status"}]`: http.StatusBadRequest,
	}
	for body, want := range refused {
		code, out := do(t, http.MethodPost, front.URL+"/", body)
		require.Equal(t, want, code, body)
		require.Contains(t, out, `"jsonrpc":"2.0"`, body)
	}
	big := `{"jsonrpc":"2.0","id":1,"method":"broadcast_tx_sync","params":{"tx":"` + strings.Repeat("A", MaxBodyBytes) + `"}}`
	code, _ := do(t, http.MethodPost, front.URL+"/", big)
	require.Equal(t, http.StatusRequestEntityTooLarge, code)
	require.Len(t, node.seen(), 3, "no refused call reached the node")

	// The refusal carries the caller's id.
	_, out := do(t, http.MethodPost, front.URL+"/", `{"jsonrpc":"2.0","id":"abc","method":"net_info"}`)
	var res rpcResponse
	require.NoError(t, json.Unmarshal([]byte(out), &res))
	require.Equal(t, `"abc"`, string(res.ID))
	require.Equal(t, codeMethodNotFound, res.Error.Code)
}

func TestWebSocket(t *testing.T) {
	node, front := setup(t)
	wsURL := "ws" + strings.TrimPrefix(front.URL, "http") + "/websocket"
	c, res, err := websocket.DefaultDialer.Dial(wsURL, nil)
	require.NoError(t, err)
	if res != nil && res.Body != nil {
		_ = res.Body.Close()
	}
	defer c.Close()
	read := func() rpcResponse {
		t.Helper()
		require.NoError(t, c.SetReadDeadline(time.Now().Add(5*time.Second)))
		_, data, err := c.ReadMessage()
		require.NoError(t, err)
		var r rpcResponse
		require.NoError(t, json.Unmarshal(data, &r))
		return r
	}

	require.NoError(t, c.WriteMessage(websocket.TextMessage, []byte(`{"jsonrpc":"2.0","id":1,"method":"subscribe","params":{"query":"tm.event='NewBlock'"}}`)))
	require.Equal(t, `1`, string(read().ID))
	require.NoError(t, c.WriteMessage(websocket.TextMessage, []byte(`{"jsonrpc":"2.0","id":2,"method":"dump_consensus_state"}`)))
	r := read()
	require.Equal(t, `2`, string(r.ID))
	require.Equal(t, codeMethodNotFound, r.Error.Code)
	require.NoError(t, c.WriteMessage(websocket.TextMessage, []byte(`{"jsonrpc":"2.0","id":3,"method":"status","Method":"net_info"}`)))
	require.Equal(t, codeMethodNotFound, read().Error.Code)
	require.NoError(t, c.WriteMessage(websocket.BinaryMessage, []byte(`{"jsonrpc":"2.0","id":4,"method":"status"}`)))
	require.Equal(t, codeInvalidRequest, read().Error.Code)
	require.NoError(t, c.WriteMessage(websocket.TextMessage, []byte(`{"jsonrpc":"2.0","id":5,"method":"status"}`)))
	require.Equal(t, `5`, string(read().ID))

	require.Equal(t, []string{"ws subscribe", "ws status"}, node.seen())

	code, _ := do(t, http.MethodGet, front.URL+"/websocket", "")
	require.Equal(t, http.StatusBadRequest, code, "plain GET of /websocket")
}

func TestMethodLists(t *testing.T) {
	g, err := New("http://127.0.0.1:26657")
	require.NoError(t, err)
	for _, m := range Methods {
		require.True(t, g.Allowed(m, false), m)
		require.True(t, g.Allowed(m, true), m)
	}
	for _, m := range []string{"subscribe", "unsubscribe", "unsubscribe_all"} {
		require.False(t, g.Allowed(m, false), m)
		require.True(t, g.Allowed(m, true), m)
	}
	for _, m := range []string{
		"dump_consensus_state", "consensus_state", "net_info", "unconfirmed_txs", "broadcast_tx_commit",
		"broadcast_evidence", "dial_seeds", "dial_peers", "unsafe_flush_mempool", "",
	} {
		require.False(t, g.Allowed(m, false), m)
		require.False(t, g.Allowed(m, true), m)
	}
}

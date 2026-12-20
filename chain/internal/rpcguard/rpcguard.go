// Package rpcguard is the reverse proxy in front of the CometBFT RPC of a public node. It lets
// through only the JSON-RPC methods that apps, wallets, indexers, explorers and state sync use, in
// every form CometBFT accepts a call: `GET /<method>?…`, a JSON-RPC body or batch on `POST /`, and
// messages on the `/websocket` connection. Everything else (consensus dumps, peer lists, mempool
// listings, unsafe routes, the route index) never reaches the node.
//
// The guard listens on localhost behind nginx (infra/ansible/roles/proxy), which keeps TLS, the
// browser origin allowlist, rate limits and connection caps. Run it with `degend rpc-guard`.
package rpcguard

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httputil"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// Methods are the JSON-RPC methods served over HTTP (GET and POST): reads, broadcasting
// (sync and async) and the light-client routes state sync needs.
var Methods = []string{
	"abci_info",
	"abci_query",
	"block",
	"block_by_hash",
	"block_results",
	"block_search",
	"blockchain",
	"broadcast_tx_async",
	"broadcast_tx_sync",
	"check_tx",
	"commit",
	"consensus_params",
	"genesis",
	"genesis_chunked",
	"header",
	"header_by_hash",
	"health",
	"num_unconfirmed_txs",
	"status",
	"tx",
	"tx_search",
	"validators",
}

// WebSocketMethods are served on /websocket: the HTTP methods plus event subscriptions.
var WebSocketMethods = append(append([]string{}, Methods...), "subscribe", "unsubscribe", "unsubscribe_all")

const (
	// MaxBodyBytes matches CometBFT's default rpc.max_body_bytes.
	MaxBodyBytes = 1_000_000
	// MaxBatch bounds a JSON-RPC batch (CosmJS batches at most 20 calls).
	MaxBatch = 50
	// MaxMessageBytes bounds one WebSocket message from a client.
	MaxMessageBytes = MaxBodyBytes
	pingEvery       = 30 * time.Second
	pongWait        = 75 * time.Second
	writeWait       = 10 * time.Second
)

// JSON-RPC 2.0 error codes.
const (
	codeParse          = -32700
	codeInvalidRequest = -32600
	codeMethodNotFound = -32601
	codeInternal       = -32603
)

// Guard is an http.Handler that proxies allowed calls to the CometBFT RPC at Upstream.
type Guard struct {
	upstream *url.URL
	http     map[string]bool
	ws       map[string]bool
	proxy    *httputil.ReverseProxy
	dialer   *websocket.Dialer
	upgrader websocket.Upgrader
}

// New returns a guard for the CometBFT RPC at upstream (for example http://127.0.0.1:26657).
func New(upstream string) (*Guard, error) {
	u, err := url.Parse(upstream)
	if err != nil {
		return nil, fmt.Errorf("upstream: %w", err)
	}
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || (u.Path != "" && u.Path != "/") {
		return nil, fmt.Errorf("upstream %q: want http(s)://host:port", upstream)
	}
	u.Path = ""
	g := &Guard{
		upstream: u,
		http:     set(Methods),
		ws:       set(WebSocketMethods),
		dialer:   &websocket.Dialer{HandshakeTimeout: 10 * time.Second},
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 4096,
			// nginx in front checks the browser origin against the app allowlist; the guard itself
			// listens on localhost only.
			CheckOrigin: func(*http.Request) bool { return true },
		},
	}
	g.proxy = &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) { r.SetURL(u) },
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			writeError(w, http.StatusBadGateway, nil, codeInternal, "Internal error", "the node did not answer")
		},
	}
	return g, nil
}

func set(methods []string) map[string]bool {
	m := make(map[string]bool, len(methods))
	for _, x := range methods {
		m[x] = true
	}
	return m
}

// Allowed reports whether method is served over HTTP (ws=false) or on /websocket (ws=true).
func (g *Guard) Allowed(method string, ws bool) bool {
	if ws {
		return g.ws[method]
	}
	return g.http[method]
}

func (g *Guard) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path
	switch {
	case path == "/websocket":
		g.serveWebSocket(w, r)
	case path == "/" || path == "":
		if r.Method != http.MethodPost {
			// GET / is CometBFT's route index, unsafe routes included.
			writeError(w, http.StatusNotFound, nil, codeMethodNotFound, "Method not found", "POST a JSON-RPC request")
			return
		}
		g.servePost(w, r)
	default:
		method := strings.Trim(path, "/")
		if !g.Allowed(method, false) {
			writeError(w, http.StatusForbidden, nil, codeMethodNotFound, "Method not found", notServed(method))
			return
		}
		// URI calls take their arguments from the query; a body is not read by CometBFT.
		r.URL.Path = "/" + method
		r.URL.RawPath = ""
		r.Body = http.NoBody
		r.ContentLength = 0
		g.proxy.ServeHTTP(w, r)
	}
}

// rpcRequest mirrors CometBFT's RPCRequest decoding (encoding/json, the same field tags), so the
// guard sees the method the node will run, duplicate or differently cased keys included.
type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

func (g *Guard) servePost(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxBodyBytes))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, nil, codeInvalidRequest, "Invalid Request", "body too large")
			return
		}
		writeError(w, http.StatusBadRequest, nil, codeInvalidRequest, "Invalid Request", "could not read the body")
		return
	}
	// CometBFT tries a batch first, then a single request: the guard decodes the same way.
	var batch []rpcRequest
	if err := json.Unmarshal(body, &batch); err == nil {
		if len(batch) == 0 || len(batch) > MaxBatch {
			writeError(w, http.StatusBadRequest, nil, codeInvalidRequest, "Invalid Request",
				fmt.Sprintf("a batch holds 1..%d calls", MaxBatch))
			return
		}
		for _, req := range batch {
			if !g.Allowed(req.Method, false) {
				writeError(w, http.StatusForbidden, req.ID, codeMethodNotFound, "Method not found", notServed(req.Method))
				return
			}
		}
	} else {
		var req rpcRequest
		if err := json.Unmarshal(body, &req); err != nil {
			writeError(w, http.StatusBadRequest, nil, codeParse, "Parse error", "the body is not JSON-RPC")
			return
		}
		if !g.Allowed(req.Method, false) {
			writeError(w, http.StatusForbidden, req.ID, codeMethodNotFound, "Method not found", notServed(req.Method))
			return
		}
	}
	r.URL.Path = "/"
	r.URL.RawPath = ""
	r.Body = io.NopCloser(bytes.NewReader(body))
	r.ContentLength = int64(len(body))
	r.Header.Del("Transfer-Encoding")
	g.proxy.ServeHTTP(w, r)
}

func (g *Guard) serveWebSocket(w http.ResponseWriter, r *http.Request) {
	if !websocket.IsWebSocketUpgrade(r) {
		writeError(w, http.StatusBadRequest, nil, codeInvalidRequest, "Invalid Request", "WebSocket upgrade required")
		return
	}
	up := *g.upstream
	up.Scheme = map[string]string{"http": "ws", "https": "wss"}[up.Scheme]
	up.Path = "/websocket"
	node, resp, err := g.dialer.DialContext(r.Context(), up.String(), nil)
	if resp != nil && resp.Body != nil {
		_ = resp.Body.Close()
	}
	if err != nil {
		writeError(w, http.StatusBadGateway, nil, codeInternal, "Internal error", "the node did not answer")
		return
	}
	client, err := g.upgrader.Upgrade(w, r, nil)
	if err != nil {
		_ = node.Close()
		return // Upgrade has answered the client
	}
	g.pipe(client, node)
}

// pipe relays node → client as is and client → node only for allowed methods; a refused call gets
// a JSON-RPC error on the same connection and never reaches the node.
func (g *Guard) pipe(client, node *websocket.Conn) {
	var clientMu sync.Mutex // the node relay, refusals and pings all write to the client
	writeClient := func(kind int, data []byte) error {
		clientMu.Lock()
		defer clientMu.Unlock()
		_ = client.SetWriteDeadline(time.Now().Add(writeWait))
		return client.WriteMessage(kind, data)
	}
	done := make(chan struct{})
	var once sync.Once
	closeAll := func() {
		once.Do(func() {
			close(done)
			_ = client.Close()
			_ = node.Close()
		})
	}
	defer closeAll()

	go func() { // node → client
		defer closeAll()
		for {
			kind, data, err := node.ReadMessage()
			if err != nil {
				return
			}
			if err := writeClient(kind, data); err != nil {
				return
			}
		}
	}()

	go func() { // keep-alive: a client that stops answering pings is dropped
		t := time.NewTicker(pingEvery)
		defer t.Stop()
		for {
			select {
			case <-done:
				return
			case <-t.C:
				clientMu.Lock()
				err := client.WriteControl(websocket.PingMessage, nil, time.Now().Add(writeWait))
				clientMu.Unlock()
				if err != nil {
					closeAll()
					return
				}
			}
		}
	}()

	client.SetReadLimit(MaxMessageBytes)
	_ = client.SetReadDeadline(time.Now().Add(pongWait))
	client.SetPongHandler(func(string) error { return client.SetReadDeadline(time.Now().Add(pongWait)) })
	for { // client → node
		kind, data, err := client.ReadMessage()
		if err != nil {
			return
		}
		_ = client.SetReadDeadline(time.Now().Add(pongWait))
		if kind != websocket.TextMessage {
			_ = writeClient(websocket.TextMessage, errorBody(nil, codeInvalidRequest, "Invalid Request", "send JSON-RPC as text"))
			continue
		}
		// CometBFT decodes one request per message (no batches on the WebSocket).
		var req rpcRequest
		if err := json.Unmarshal(data, &req); err != nil {
			_ = writeClient(websocket.TextMessage, errorBody(nil, codeParse, "Parse error", "the message is not JSON-RPC"))
			continue
		}
		if !g.Allowed(req.Method, true) {
			if err := writeClient(websocket.TextMessage, errorBody(req.ID, codeMethodNotFound, "Method not found", notServed(req.Method))); err != nil {
				return
			}
			continue
		}
		_ = node.SetWriteDeadline(time.Now().Add(writeWait))
		if err := node.WriteMessage(websocket.TextMessage, data); err != nil {
			return
		}
	}
}

func notServed(method string) string {
	if len(method) > 64 {
		method = method[:64] + "…"
	}
	return fmt.Sprintf("%q is not served by this public endpoint; allowed: %s", method, strings.Join(sorted(Methods), ", "))
}

func sorted(in []string) []string {
	out := append([]string{}, in...)
	sort.Strings(out)
	return out
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    string `json:"data,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Error   rpcError        `json:"error"`
}

func errorBody(id json.RawMessage, code int, msg, data string) []byte {
	if len(id) == 0 {
		id = json.RawMessage("-1")
	}
	b, err := json.Marshal(rpcResponse{JSONRPC: "2.0", ID: id, Error: rpcError{Code: code, Message: msg, Data: data}})
	if err != nil { // only an invalid raw id can fail: answer without it
		b, _ = json.Marshal(rpcResponse{JSONRPC: "2.0", ID: json.RawMessage("-1"), Error: rpcError{Code: code, Message: msg, Data: data}})
	}
	return b
}

func writeError(w http.ResponseWriter, status int, id json.RawMessage, code int, msg, data string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(errorBody(id, code, msg, data))
}

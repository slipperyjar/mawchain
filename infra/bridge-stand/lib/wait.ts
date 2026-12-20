/** Polls an HTTP endpoint (JSON-RPC when `rpc` is given) until it answers and `ok` accepts the body. */
export async function waitFor(
  name: string,
  url: string,
  rpc: { method: string } | null,
  ok: (body: unknown) => boolean = () => true,
  timeoutMs = 120_000,
): Promise<void> {
  const until = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < until) {
    try {
      const res = await fetch(url, {
        method: rpc ? 'POST' : 'GET',
        headers: rpc ? { 'content-type': 'application/json' } : {},
        body: rpc
          ? JSON.stringify({ jsonrpc: '2.0', id: 1, method: rpc.method, params: [] })
          : null,
        signal: AbortSignal.timeout(3_000),
      });
      const text = await res.text();
      if (res.ok) {
        let body: unknown = text;
        try {
          body = JSON.parse(text);
        } catch {
          // metrics and other plain-text endpoints
        }
        if (ok(body)) {
          console.log(`[stand] ${name} is up`);
          return;
        }
      }
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error(`${name} did not come up at ${url} (${last})`);
}

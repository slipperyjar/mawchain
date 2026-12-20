/**
 * Minimal client for the chain REST (gRPC-gateway) used by the validators poller, reconcile and
 * the internal API. Timeouts and retries on network errors and 5xx; 4xx come back as `RestError`.
 */
export class RestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function restGet<T>(
  baseUrl: string,
  path: string,
  opts: { timeoutMs?: number; retries?: number; height?: number } = {},
): Promise<T> {
  const retries = opts.retries ?? 2;
  let last: unknown;
  for (let i = 0; i <= retries; i++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10_000);
    try {
      const headers: Record<string, string> = { accept: 'application/json' };
      // gRPC-gateway reads state at this height (reconcile compares against the indexer height).
      if (opts.height) headers['x-cosmos-block-height'] = String(opts.height);
      const res = await fetch(`${baseUrl}${path}`, { signal: ctrl.signal, headers });
      if (res.status >= 400 && res.status < 500) {
        const body = await res.text();
        throw new RestError(`GET ${path}: HTTP ${res.status} ${body.slice(0, 200)}`, res.status);
      }
      if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
      return (await res.json()) as T;
    } catch (e) {
      if (e instanceof RestError) throw e;
      last = e;
      if (i < retries) await sleep(300 * 2 ** i);
    } finally {
      clearTimeout(t);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** Follows `pagination.next_key` and concatenates `field` of every page. */
export async function restGetAll<T>(
  baseUrl: string,
  path: string,
  field: string,
  opts: { pageSize?: number; height?: number } = {},
): Promise<T[]> {
  const pageSize = opts.pageSize ?? 500;
  const out: T[] = [];
  let key: string | null = null;
  for (let guard = 0; guard < 10_000; guard++) {
    const sep = path.includes('?') ? '&' : '?';
    const q: string = `${sep}pagination.limit=${pageSize}${key ? `&pagination.key=${encodeURIComponent(key)}` : ''}`;
    type PageBody = Record<string, unknown> & { pagination?: { next_key?: string | null } };
    const page: PageBody = await restGet<PageBody>(baseUrl, `${path}${q}`, { height: opts.height });
    out.push(...((page[field] as T[] | undefined) ?? []));
    key = page.pagination?.next_key ?? null;
    if (!key) break;
  }
  return out;
}

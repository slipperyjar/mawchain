/**
 * `/api` — public API docs (P12 §1): the read-only Indexer API endpoints from 02 §3, WebSocket
 * channels from 02 §4, limits, `curl` examples on live sample data and the OpenAPI link.
 */
import { useMemo } from 'react';
import { DENOM } from '@degen/config';
import { useDegen, useTrending } from '@degen/react';
import { CopyButton, NotchedCard, StencilLabel } from '@degen/ui';
import { API_GROUPS, API_LIMITS, WS_CHANNELS, curlFor } from '../lib/api-docs';
import { usePageTitle } from '../lib/title';

/** Shown when no token exists yet (fresh localnet). */
const SAMPLE_TA = 'maw1…';
const SAMPLE_ADDR = 'maw1…';

function Code({ text, label }: { text: string; label: string }) {
  return (
    <div className="relative">
      <pre className="code-block m-0 pr-10" aria-label={label}>
        {text}
      </pre>
      <span className="absolute right-1 top-1">
        <CopyButton value={text} label={`Copy ${label}`} />
      </span>
    </div>
  );
}

export default function ApiDocs() {
  usePageTitle('Public API');
  const { network } = useDegen();
  const trending = useTrending('h1', 1);
  const sample = useMemo(() => {
    const t = trending.data?.[0];
    return { ta: t?.ta ?? SAMPLE_TA, addr: t?.creator ?? SAMPLE_ADDR };
  }, [trending.data]);
  const wsExample = `{ "op": "sub", "ch": "token:${sample.ta}" }`;

  return (
    <div className="page grid max-w-[1100px] gap-gap-lg">
      <header className="grid gap-2">
        <StencilLabel>Public API</StencilLabel>
        <h1 className="m-0 text-28 font-semibold text-bone">Build on the screener data</h1>
        <p className="m-0 max-w-[70ch] text-14 text-bone-dim">
          Every number on this site comes from the public Indexer API. The endpoints below are
          read-only and need no sign-in or key. Amounts are integer base units as strings; prices
          and values are decimal strings in {DENOM.display}. Testnet: data can reset and tokens have
          no value.
        </p>
      </header>

      <NotchedCard title="Base URLs">
        <dl className="m-0 grid gap-2 text-14">
          <div className="grid gap-1 md:grid-cols-[140px_1fr] md:items-center">
            <dt className="mark">REST</dt>
            <dd className="m-0">
              <Code text={network.api} label="REST base URL" />
            </dd>
          </div>
          <div className="grid gap-1 md:grid-cols-[140px_1fr] md:items-center">
            <dt className="mark">WebSocket</dt>
            <dd className="m-0">
              <Code text={network.apiWs} label="WebSocket URL" />
            </dd>
          </div>
          <div className="grid gap-1 md:grid-cols-[140px_1fr] md:items-center">
            <dt className="mark">OpenAPI 3.1</dt>
            <dd className="m-0">
              <a
                className="font-mono text-13 text-chem underline-offset-4 hover:underline"
                href={`${network.api}/openapi.json`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {network.api}/openapi.json
              </a>
            </dd>
          </div>
        </dl>
      </NotchedCard>

      <NotchedCard title="Limits">
        <ul className="m-0 grid list-disc gap-1 pl-5 text-14 text-bone-dim">
          <li>
            {API_LIMITS.burstPerSecond} requests per second per IP in a burst,{' '}
            {API_LIMITS.perMinute} per minute. Over the limit: HTTP 429 with a{' '}
            <code className="font-mono text-bone">retry-after</code> header.
          </li>
          <li>
            Lists are cursor pages of up to {API_LIMITS.pageMax} items: pass{' '}
            <code className="font-mono text-bone">next</code> back as{' '}
            <code className="font-mono text-bone">cursor</code>. Candles: up to{' '}
            {API_LIMITS.candlesMax} per request.
          </li>
          <li>
            WebSocket: up to {API_LIMITS.wsSubscriptions} subscriptions per connection and{' '}
            {API_LIMITS.wsConnectionsPerIp} connections per IP. The server pings every{' '}
            {API_LIMITS.wsPingS} s and closes a connection after {API_LIMITS.wsIdleCloseS} s of
            silence.
          </li>
          <li>Errors are JSON: {'{ "error": { "code": "…", "message": "…" } }'}.</li>
        </ul>
      </NotchedCard>

      {API_GROUPS.map((g) => (
        <section key={g.id} className="grid gap-2" aria-labelledby={`api-${g.id}`}>
          <h2 id={`api-${g.id}`} className="m-0 text-22 font-semibold text-bone">
            {g.title}
          </h2>
          {g.endpoints.map((e) => (
            <NotchedCard
              key={e.path}
              title={
                <span className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono text-12 text-chem">GET</span>
                  <span className="font-mono text-14 text-bone">{e.path}</span>
                </span>
              }
              actions={<span className="font-mono text-12 text-bone-dim">{e.returns}</span>}
            >
              <div className="grid gap-2">
                <p className="m-0 text-14 text-bone-dim">{e.note}</p>
                {e.params && (
                  <dl className="m-0 grid gap-1 text-13">
                    {e.params.map((p) => (
                      <div key={p.name} className="grid gap-1 md:grid-cols-[140px_1fr]">
                        <dt className="font-mono text-bone">{p.name}</dt>
                        <dd className="m-0 text-bone-dim">{p.values}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <Code text={curlFor(network.api, e.example, sample)} label={`curl for ${e.path}`} />
              </div>
            </NotchedCard>
          ))}
        </section>
      ))}

      <section className="grid gap-2" aria-labelledby="api-ws">
        <h2 id="api-ws" className="m-0 text-22 font-semibold text-bone">
          WebSocket channels
        </h2>
        <NotchedCard>
          <div className="grid gap-3">
            <p className="m-0 text-14 text-bone-dim">
              Connect to the WebSocket URL and send a subscribe message. Every update carries a
              monotonic <code className="font-mono text-bone">seq</code> per channel: on a gap,
              refetch over REST.
            </p>
            <Code text={wsExample} label="subscribe message" />
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-13">
                <thead>
                  <tr className="text-left">
                    <th className="mark border-b border-line py-1.5 pr-3 font-normal">Channel</th>
                    <th className="mark border-b border-line py-1.5 pr-3 font-normal">Data</th>
                    <th className="mark border-b border-line py-1.5 font-normal">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {WS_CHANNELS.map((c) => (
                    <tr key={c.channel}>
                      <td className="border-b border-line py-1.5 pr-3 font-mono text-bone">
                        {c.channel}
                      </td>
                      <td className="border-b border-line py-1.5 pr-3 font-mono text-bone-dim">
                        {c.data}
                      </td>
                      <td className="border-b border-line py-1.5 text-bone-dim">{c.rate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </NotchedCard>
      </section>
    </div>
  );
}

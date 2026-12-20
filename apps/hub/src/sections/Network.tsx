/**
 * Network (P16 §1.6): validators and bonded share, the bridge, public endpoints with copy, the
 * chain-info and peers manifests, and the way into "Run a validator".
 */
import { useQuery } from '@tanstack/react-query';
import { getEnv } from '@degen/config';
import { formatCount, formatPct, formatHeight } from '@degen/sdk/core';
import { fetchPeersManifest, serviceUrls } from '@degen/sdk/health';
import { CopyButton, NotchedCard, Skeleton, links } from '@degen/ui';
import type { NetworkStatus } from '@degen/types';
import { BRIDGE_TEXT, bridgeState, useBridgeModule } from '../data/bridge.ts';

function Endpoint({ label, value }: { label: string; value: string }) {
  return (
    <div className="hub-endpoint">
      <dt className="dg-mark">{label}</dt>
      <dd className="hub-endpoint__value">
        <span className="dg-mono hub-endpoint__url">{value}</span>
        <CopyButton value={value} label={`Copy ${label} endpoint`} />
      </dd>
    </div>
  );
}

export function usePeersManifest() {
  const urls = serviceUrls();
  return useQuery({
    queryKey: ['hub', 'peers', urls.peersJson],
    enabled: urls.peersJson !== null,
    queryFn: ({ signal }) =>
      fetchPeersManifest([urls.peersJson as string, '/peers.json'], { signal }),
    staleTime: 5 * 60_000,
    retry: 0,
  });
}

export function Network({ status }: { status: NetworkStatus | null }) {
  const urls = serviceUrls();
  const local = getEnv() === 'local';
  const bridge = bridgeState(useBridgeModule(), status);
  const manifest = usePeersManifest();
  const m = manifest.data?.manifest ?? null;
  const latest = m?.binaries.at(-1) ?? null;

  return (
    <section id="network" className="hub-section hub-network" aria-labelledby="network-title">
      <header className="hub-section__head">
        <span className="dg-mark">UNIT-04</span>
        <h2 id="network-title" className="hub-section__title">
          Network
        </h2>
        <p className="hub-section__lede">Public endpoints, validator set and node manifests.</p>
      </header>
      <div className="hub-network__grid">
        <NotchedCard title="Validators" marking="VAL-SET" className="hub-network__vals">
          <div className="hub-bignum">
            <span className="hub-bignum__value dg-mono">
              {status ? formatCount(status.validators) : <Skeleton width={48} height={32} />}
            </span>
            <span className="dg-mark">active</span>
          </div>
          <div className="hub-bignum">
            <span className="hub-bignum__value dg-mono">
              {status ? formatPct(status.bondedPct) : <Skeleton width={64} height={32} />}
            </span>
            <span className="dg-mark">bonded</span>
          </div>
          <a
            className="dg-btn dg-btn--secondary dg-btn--sm"
            href={links().docs('validators/run-a-validator/')}
          >
            <span className="dg-btn__content">
              <span className="dg-btn__label">Run a validator</span>
            </span>
          </a>
        </NotchedCard>

        <NotchedCard title="Bridge" marking="BRG" className="hub-network__bridge">
          <p className={`hub-state hub-state--${bridge}`}>
            <span className="dg-mark">[ {BRIDGE_TEXT[bridge].label.toUpperCase()} ]</span>
          </p>
          <p className="hub-muted">{BRIDGE_TEXT[bridge].note}</p>
          <a className="hub-link" href="/status/">
            Full status
          </a>
        </NotchedCard>

        <NotchedCard
          title="Public endpoints"
          marking="COMMS"
          strong
          className="hub-network__endpoints"
        >
          <dl className="hub-endpoints">
            <Endpoint label="RPC" value={urls.rpc} />
            <Endpoint label="REST" value={urls.rest} />
            <Endpoint label="gRPC" value={urls.grpc} />
            <Endpoint label="API" value={`${urls.api}/v1`} />
            <Endpoint label="WS" value={urls.apiWs} />
          </dl>
          <p className="hub-manifests">
            <a href="/chain-info.json">chain-info.json</a>
            {!local && (
              <>
                <span aria-hidden> · </span>
                <a href="/peers.json">peers.json</a>
              </>
            )}
          </p>
        </NotchedCard>

        <NotchedCard title="Node manifest" marking="PEERS" className="hub-network__peers">
          {local ? (
            <p className="hub-muted">
              Localnet has no public manifest: run `make -C chain localnet`.
            </p>
          ) : manifest.isLoading ? (
            <Skeleton height={64} />
          ) : m ? (
            <dl className="hub-kv">
              <div>
                <dt className="dg-mark">Chain ID</dt>
                <dd className="dg-mono">{m.chainId}</dd>
              </div>
              <div>
                <dt className="dg-mark">Binary</dt>
                <dd className="dg-mono">
                  {latest ? `${latest.version} @ ${formatHeight(latest.height)}` : '—'}
                </dd>
              </div>
              <div>
                <dt className="dg-mark">Seeds / peers</dt>
                <dd className="dg-mono">
                  {m.seeds.length} / {m.persistentPeers.length}
                </dd>
              </div>
              <div>
                <dt className="dg-mark">State sync</dt>
                <dd className="dg-mono">
                  {m.stateSync?.enabled
                    ? m.stateSync.trustHeight > 0
                      ? `trust @ ${formatHeight(m.stateSync.trustHeight)}`
                      : 'on, no trust point yet'
                    : 'off'}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="hub-muted">
              Manifest not published yet. Operators: see the validator guide.
            </p>
          )}
        </NotchedCard>
      </div>
    </section>
  );
}

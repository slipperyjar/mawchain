/**
 * Network (P16 §1.6): validators and bonded share, the bridge, public endpoints with copy, the
 * chain-info and peers manifests, and the way into "Run a validator".
 */
import { useQuery } from '@tanstack/react-query';
import { getEnv } from '@degen/config';
import { formatCount, formatPct, formatHeight } from '@degen/sdk/core';
import { fetchPeersManifest, serviceUrls } from '@degen/sdk/health';
import {
  Badge,
  CopyButton,
  GlassCard,
  SectionHead,
  Skeleton,
  links,
  type BadgeTone,
} from '@degen/ui';
import type { NetworkStatus } from '@degen/types';
import { BRIDGE_TEXT, bridgeState, useBridgeModule, type BridgeState } from '../data/bridge.ts';

const BRIDGE_TONE: Record<BridgeState, BadgeTone> = {
  checking: 'khaki',
  operational: 'up',
  paused: 'wait',
  unknown: 'khaki',
  'not-launched': 'khaki',
};

function Endpoint({ label, value }: { label: string; value: string }) {
  return (
    <div className="hub-endpoint">
      <dt className="hub-endpoint__label">{label}</dt>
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
      <SectionHead
        id="network-title"
        index="04"
        mark="Network"
        title="Run on it, build on it"
        sub="Public endpoints, the validator set and node manifests."
      />
      <div className="hub-network__grid">
        <GlassCard title="Validators" className="hub-network__vals">
          <div className="hub-bignum">
            <span className="hub-bignum__value dg-mono">
              {status ? formatCount(status.validators) : <Skeleton width={48} height={32} />}
            </span>
            <span className="hub-bignum__unit">active</span>
          </div>
          <div className="hub-bignum">
            <span className="hub-bignum__value dg-mono">
              {status ? formatPct(status.bondedPct) : <Skeleton width={64} height={32} />}
            </span>
            <span className="hub-bignum__unit">bonded</span>
          </div>
          <a
            className="dg-btn dg-btn--secondary dg-btn--sm"
            href={links().docs('validators/run-a-validator/')}
          >
            <span className="dg-btn__content">
              <span className="dg-btn__label">Run a validator</span>
            </span>
          </a>
        </GlassCard>

        <GlassCard title="Bridge" className="hub-network__bridge">
          <p className={`hub-state hub-state--${bridge}`}>
            <Badge tone={BRIDGE_TONE[bridge]}>{BRIDGE_TEXT[bridge].label}</Badge>
          </p>
          <p className="hub-muted">{BRIDGE_TEXT[bridge].note}</p>
          <a className="hub-link" href="/status/">
            Full status
          </a>
        </GlassCard>

        <GlassCard title="Public endpoints" strong className="hub-network__endpoints">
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
        </GlassCard>

        <GlassCard title="Node manifest" className="hub-network__peers">
          {local ? (
            <p className="hub-muted">
              Localnet has no public manifest: run `make -C chain localnet`.
            </p>
          ) : manifest.isLoading ? (
            <Skeleton height={64} />
          ) : m ? (
            <dl className="hub-kv">
              <div>
                <dt>Chain ID</dt>
                <dd className="dg-mono">{m.chainId}</dd>
              </div>
              <div>
                <dt>Binary</dt>
                <dd className="dg-mono">
                  {latest ? `${latest.version} @ ${formatHeight(latest.height)}` : '—'}
                </dd>
              </div>
              <div>
                <dt>Seeds / peers</dt>
                <dd className="dg-mono">
                  {m.seeds.length} / {m.persistentPeers.length}
                </dd>
              </div>
              <div>
                <dt>State sync</dt>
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
        </GlassCard>
      </div>
    </section>
  );
}

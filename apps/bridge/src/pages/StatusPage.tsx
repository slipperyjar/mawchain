/**
 * `/status`: bridge status (P14 §6): pause flags on Degen and on each external network, backlog,
 * the attester set, and per asset the limits and the reconciliation numbers (locked outside vs
 * supply on Degen). Anyone can check that every wrapped token is backed.
 */
import { useQuery } from '@tanstack/react-query';
import type { BridgeChain } from '@degen/config';
import { useDegen } from '@degen/react';
import { Amount, ErrorState, NotchedCard, SkeletonText } from '@degen/ui';
import { HonestyNote } from '../components/Notices.tsx';
import { PageHead, StateTag } from '../components/PageHead.tsx';
import { useBridgeParams, useBridgeStatus, useExternalPaused, useLocked } from '../hooks/bridge.ts';
import { errorStateProps } from '../lib/errors.ts';
import { DEGEN_NAME, assetsOf, externalChains, type AssetInfo } from '../lib/networks.ts';

function Flag({ on }: { on: boolean | null | undefined }) {
  if (on === null || on === undefined) return <StateTag tone="faint">Unknown</StateTag>;
  return on ? <StateTag tone="wait">Paused</StateTag> : <StateTag tone="ok">Open</StateTag>;
}

function ChainFlag({ chain }: { chain: BridgeChain }) {
  const q = useExternalPaused(chain);
  return (
    <div className="bridge-row">
      <dt>{chain.name}</dt>
      <dd>
        {chain.bridgeAddress ? (
          <Flag on={q.data} />
        ) : (
          <StateTag tone="faint">Not deployed</StateTag>
        )}
      </dd>
    </div>
  );
}

function AssetRow({ a }: { a: AssetInfo }) {
  const { client } = useDegen();
  const limits = useQuery({
    queryKey: ['bridge', 'limits-full', a.ta],
    queryFn: () => client.getBridgeLimits(a.ta),
    refetchInterval: 30_000,
  });
  const locked = useLocked(a);
  const l = limits.data;
  const supply = l ? BigInt(l.supply || '0') : null;
  const backed = supply !== null && locked.data !== undefined ? locked.data >= supply : null;
  return (
    <tr>
      <th scope="row">
        {a.symbol}
        <span className="bridge-dim">
          {' '}
          · {externalChains().find((c) => c.id === a.chain)?.name}
        </span>
      </th>
      <td>{l ? <Amount value={l.supply} decimals={a.decimals} symbol={null} /> : '—'}</td>
      <td>
        {locked.data !== undefined ? (
          <Amount value={locked.data} decimals={a.decimals} symbol={null} />
        ) : (
          '—'
        )}
      </td>
      <td>
        {backed === null ? (
          <span className="bridge-dim">—</span>
        ) : backed ? (
          <StateTag tone="ok">Backed</StateTag>
        ) : (
          <StateTag tone="down">Short</StateTag>
        )}
      </td>
      <td>
        {l ? (
          <span>
            <Amount value={l.remaining} decimals={a.decimals} symbol={null} /> /{' '}
            <Amount value={l.asset?.dailyLimit ?? '0'} decimals={a.decimals} symbol={null} />
          </span>
        ) : (
          '—'
        )}
      </td>
      <td>{l?.asset ? (l.asset.enabled ? 'On' : 'Off') : 'Not listed'}</td>
    </tr>
  );
}

export function StatusPage() {
  const status = useBridgeStatus();
  const params = useBridgeParams();
  const chains = externalChains();
  const assets = chains.flatMap((c) => assetsOf(c.id));
  return (
    <div className="bridge-page">
      <PageHead
        eyebrow={`${DEGEN_NAME} Bridge · status`}
        title="Bridge status"
        lead="Pause switches, the attester set and whether every wrapped coin is backed."
      />
      <div className="bridge-grid">
        <NotchedCard title="Circuit breakers" className="bridge-card">
          {status.isError ? (
            <ErrorState
              compact
              {...errorStateProps(status.error)}
              onRetry={() => void status.refetch()}
              retrying={status.isFetching}
            />
          ) : (
            <dl className="bridge-preview">
              <div className="bridge-row">
                <dt>{DEGEN_NAME}</dt>
                <dd>{status.isLoading ? '…' : <Flag on={status.data?.paused} />}</dd>
              </div>
              {chains.map((c) => (
                <ChainFlag key={c.id} chain={c} />
              ))}
              <div className="bridge-row">
                <dt>Withdrawals waiting for signatures</dt>
                <dd className="bridge-mono">{status.data?.requestedOutbound ?? '—'}</dd>
              </div>
              <div className="bridge-row">
                <dt>Deposits queued by limits</dt>
                <dd className="bridge-mono">{status.data?.queuedInbound ?? '—'}</dd>
              </div>
            </dl>
          )}
        </NotchedCard>
        <NotchedCard title="Attesters" className="bridge-card">
          {params.isLoading ? (
            <SkeletonText lines={2} />
          ) : params.data ? (
            <dl className="bridge-preview">
              <div className="bridge-row">
                <dt>Threshold</dt>
                <dd className="bridge-mono">
                  {params.data.threshold} of {params.data.attesters.length}
                </dd>
              </div>
              <div className="bridge-row">
                <dt>Guardian</dt>
                <dd className="bridge-mono">{params.data.guardian ? 'Set' : 'None'}</dd>
              </div>
            </dl>
          ) : (
            <ErrorState
              compact
              title="Attesters unavailable"
              message="The chain did not answer."
              onRetry={() => void params.refetch()}
              retrying={params.isFetching}
            />
          )}
          <HonestyNote threshold={null} attesters={null} />
        </NotchedCard>
      </div>
      <NotchedCard title="Reserves by asset" flush className="bridge-card">
        <div className="overflow-x-auto">
          <table className="bridge-table">
            <thead>
              <tr>
                <th scope="col">Asset</th>
                <th scope="col">Supply on {DEGEN_NAME}</th>
                <th scope="col">Locked</th>
                <th scope="col">Reserve</th>
                <th scope="col">Left today</th>
                <th scope="col">Deposits</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <AssetRow key={a.key} a={a} />
              ))}
            </tbody>
          </table>
        </div>
      </NotchedCard>
    </div>
  );
}

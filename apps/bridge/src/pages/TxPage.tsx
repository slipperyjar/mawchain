/**
 * `/tx/:id`: the transfer tracker (P14 §6). Deposits: `Deposit sent → Confirmations (n/N) →
 * Attested (k/M) → Minted`; withdrawals: `Burned → Signed (k/M) → Released`. Links go to Scan for
 * Degen and to the public explorer of the external network (templates from config).
 */
import { useEffect, useMemo } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import { bridgeExplorerAddress, bridgeExplorerTx, type BridgeChain } from '@degen/config';
import { shortHash, toEmojiAddress } from '@degen/sdk/core';
import {
  AddressLabel,
  Amount,
  EmojiAddress,
  EmptyState,
  ErrorState,
  NotchedCard,
  SkeletonText,
  links,
} from '@degen/ui';
import { RouteButton } from '../components/LinkButton.tsx';
import { HonestyNote } from '../components/Notices.tsx';
import { PageHead, StateTag } from '../components/PageHead.tsx';
import { TrackerSteps } from '../components/TrackerSteps.tsx';
import {
  useBridgeParams,
  useBurnLookup,
  useInboundTrack,
  useOutboundTrack,
} from '../hooks/bridge.ts';
import { markTransfer, useTransfers } from '../hooks/transfers.ts';
import { errorStateProps } from '../lib/errors.ts';
import { DEGEN_NAME, assetByTA, chainById, findAsset } from '../lib/networks.ts';
import { outboundSteps, parseTrackId, trackPath, type TrackId } from '../lib/track.ts';

function ExtLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return <span className="bridge-mono">{children}</span>;
  return (
    <a className="bridge-link bridge-mono" href={href} target="_blank" rel="noopener noreferrer">
      {children} <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
    </a>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bridge-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** An account on this chain in both spellings: name or `maw1…`, then the short emoji form. */
function ChainAccount({ address }: { address: string }) {
  const emoji = useMemo(() => {
    try {
      return toEmojiAddress(address);
    } catch {
      return null;
    }
  }, [address]);
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      <AddressLabel address={address} copy />
      {emoji && <EmojiAddress emoji={emoji} display="short" />}
    </span>
  );
}

function Arrived() {
  return (
    <p className="m-0 mt-4">
      <StateTag tone="ok" data-testid="arrived">
        Arrived
      </StateTag>
    </p>
  );
}

function externalAddress(chain: BridgeChain | null, addr: string) {
  return (
    <ExtLink href={chain ? bridgeExplorerAddress(chain, addr) : null}>
      {shortHash(addr, 8, 6)}
    </ExtLink>
  );
}

export function TxPage() {
  const { id } = useParams({ from: '/tx/$id' });
  const t = parseTrackId(id);
  if (!t)
    return (
      <div className="bridge-page bridge-page--narrow">
        <PageHead eyebrow={`${DEGEN_NAME} Bridge · tracker`} title="Transfer" />
        <NotchedCard>
          <EmptyState phrase="Transfer not found." hint="That transfer id is malformed." />
        </NotchedCard>
      </div>
    );
  return (
    <div className="bridge-page bridge-page--narrow">
      <PageHead
        eyebrow={`${DEGEN_NAME} Bridge · tracker`}
        title={t.dir === 'in' ? 'Deposit' : 'Withdrawal'}
        lead="This page follows the transfer live. You can close it: the transfer goes on."
      />
      {t.dir === 'in' ? (
        <Inbound t={t} />
      ) : t.dir === 'out' ? (
        <Outbound id={t.id} />
      ) : (
        <Burn hash={t.hash} />
      )}
      <HonestyNote threshold={null} attesters={null} />
      <div className="flex flex-wrap gap-2">
        <RouteButton to="/" size="sm">
          New transfer
        </RouteButton>
        <RouteButton to="/history" size="sm" variant="ghost">
          History
        </RouteButton>
      </div>
    </div>
  );
}

function useMarkDone(id: string, finished: boolean, failed = false) {
  const known = useTransfers((s) => s.list.some((x) => x.id === id));
  useEffect(() => {
    if (!known) return;
    if (failed) markTransfer(id, { failed: true });
    else if (finished) markTransfer(id, { done: true });
  }, [finished, failed, known, id]);
}

function Inbound({ t }: { t: Extract<TrackId, { dir: 'in' }> }) {
  const q = useInboundTrack(t);
  const chain = chainById(t.chain);
  const local = useTransfers((s) => s.list.find((x) => x.id === trackPath(t)));
  useMarkDone(trackPath(t), !!q.data?.finished, !!q.data?.failed);
  if (!chain)
    return (
      <NotchedCard title="Deposit" className="bridge-card">
        <EmptyState phrase="Unknown network." hint={`${t.chain} is not a bridge network here.`} />
      </NotchedCard>
    );
  const inbound = q.data?.inbound ?? null;
  const payload = inbound?.payload;
  const asset =
    (payload && findAsset(chain.id, payload.originAsset)) ??
    (local ? findAsset(chain.id, local.symbol) : null);
  const amount = payload?.amount ?? local?.amount ?? null;
  const recipient = payload?.recipient ?? local?.recipient ?? null;
  return (
    <NotchedCard title={`From ${chain.name} to ${DEGEN_NAME}`} strong className="bridge-card">
      {q.isLoading ? (
        <SkeletonText lines={4} />
      ) : q.isError ? (
        <ErrorState {...errorStateProps(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <TrackerSteps steps={q.data?.steps ?? []} />
      )}
      <dl className="bridge-preview mt-4">
        {amount && asset && (
          <Fact label="Amount">
            <Amount value={amount} decimals={asset.decimals} symbol={asset.symbol} />
          </Fact>
        )}
        <Fact label={`${chain.name} tx`}>
          <ExtLink href={bridgeExplorerTx(chain, t.tx)}>{shortHash(t.tx, 10, 6)}</ExtLink>
        </Fact>
        {recipient && (
          <Fact label="Recipient">
            <ChainAccount address={recipient} />
          </Fact>
        )}
        {inbound && Number(inbound.finalizedHeight) > 0 && (
          <Fact label={`Minted on ${DEGEN_NAME}`}>
            <a className="bridge-link" href={links().scan.block(Number(inbound.finalizedHeight))}>
              block {inbound.finalizedHeight}
            </a>
          </Fact>
        )}
      </dl>
      {q.data?.finished && <Arrived />}
    </NotchedCard>
  );
}

function Outbound({ id }: { id: bigint }) {
  const q = useOutboundTrack(id);
  const params = useBridgeParams();
  useMarkDone(trackPath({ dir: 'out', id }), !!q.data?.finished);
  const o = q.data?.outbound ?? null;
  const chain = q.data?.chain ?? null;
  const asset = o ? assetByTA(o.ta) : null;
  return (
    <NotchedCard
      title={chain ? `From ${DEGEN_NAME} to ${chain.name}` : 'Withdrawal'}
      actions={<span className="bridge-mono bridge-dim text-12">#{id.toString()}</span>}
      strong
      className="bridge-card"
    >
      {q.isLoading ? (
        <SkeletonText lines={3} />
      ) : q.isError ? (
        <ErrorState {...errorStateProps(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data === null ? (
        <>
          <TrackerSteps
            steps={outboundSteps({
              burn: 'pending',
              signatures: 0,
              threshold: params.data?.threshold ?? 0,
              signed: false,
              released: null,
            })}
          />
          <p className="bridge-dim mt-2">
            Waiting for the chain to show withdrawal #{id.toString()}.
          </p>
        </>
      ) : (
        <TrackerSteps steps={q.data?.steps ?? []} />
      )}
      {o && (
        <dl className="bridge-preview mt-4">
          <Fact label="Amount">
            <Amount
              value={o.amount}
              decimals={asset?.decimals ?? 0}
              symbol={asset?.symbol ?? null}
            />
          </Fact>
          <Fact label="From">
            <ChainAccount address={o.sender} />
          </Fact>
          <Fact label="To">{externalAddress(chain, o.destAddress)}</Fact>
          <Fact label="Requested">
            {o.createdHeight !== '0' ? `block ${o.createdHeight}` : '—'}
          </Fact>
        </dl>
      )}
      {q.data?.finished && <Arrived />}
    </NotchedCard>
  );
}

/** `burn.{hash}`: waits for the Degen tx, then moves to `out.{id}` (and renames the local entry). */
function Burn({ hash }: { hash: string }) {
  const q = useBurnLookup(hash);
  const navigate = useNavigate();
  const params = useBridgeParams();
  const resolved = q.data?.state === 'done' && q.data.id !== null ? q.data.id : null;
  useEffect(() => {
    if (resolved === null) return;
    const next = trackPath({ dir: 'out', id: resolved });
    markTransfer(trackPath({ dir: 'burn', hash }), { replaceId: next });
    void navigate({ to: '/tx/$id', params: { id: next }, replace: true });
  }, [resolved, hash, navigate]);
  const failed = q.data?.state === 'failed';
  useMarkDone(trackPath({ dir: 'burn', hash }), false, failed);
  return (
    <NotchedCard title={`From ${DEGEN_NAME}`} strong className="bridge-card">
      <TrackerSteps
        steps={outboundSteps({
          burn: failed ? 'failed' : 'pending',
          signatures: 0,
          threshold: params.data?.threshold ?? 0,
          signed: false,
          released: null,
        })}
      />
      <dl className="bridge-preview mt-4">
        <Fact label={`${DEGEN_NAME} tx`}>
          <a className="bridge-link bridge-mono" href={links().scan.tx(hash)}>
            {shortHash(hash, 10, 6)}
          </a>
        </Fact>
      </dl>
    </NotchedCard>
  );
}

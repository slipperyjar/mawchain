/**
 * Mint (P15 §3): the phase live by the chain clock, its price and wallet limit, the allowlist
 * check with a proof, Mint × N within the per-tx cap, the wallet limit and the supply, and the
 * received ids from the tx events. The allowlist comes from the API by the phase's on-chain root
 * (or from a file the creator shared); the tree is rebuilt and its root compared with the chain
 * before any proof is used.
 */
import { DENOM } from '@degen/config';
import { useDegen, useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import type { NftCollection } from '@degen/types';
import {
  Badge,
  Button,
  Eyebrow,
  LiveDot,
  MonoValue,
  Skeleton,
  cleanText,
  formatBps,
  toast,
} from '@degen/ui';
import { useQuery } from '@tanstack/react-query';
import { Check, Minus, Plus, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { nftKeys } from '../hooks/keys';
import { useChainClock } from '../hooks/useChainClock';
import { useChainCollection, useMintedBy, type ChainPhase } from '../hooks/useChainCollection';
import { useMintFeeBps } from '../hooks/useChainParams';
import { useTxAction } from '../hooks/useTxAction';
import { checkAllowlist, type AllowlistCheck } from '../lib/allowlist';
import { errorLine } from '../lib/errors';
import { mintedIds } from '../lib/events';
import { mintCost } from '../lib/fees';
import { fmtDegen } from '../lib/money';
import { activePhaseIndex, maxMintable, mintOpening, phaseStatus } from '../lib/phases';
import { useUi } from '../state/ui';
import { MintProgress } from './MintProgress';
import { itemLabel } from './NftImage';
import { Timer } from './Timer';

/** `{root, addresses}` (the published file) or a bare array of addresses. */
function parseAllowlistJson(text: string): string[] | null {
  try {
    const v = JSON.parse(text) as unknown;
    const list = Array.isArray(v) ? v : (v as { addresses?: unknown })?.addresses;
    if (!Array.isArray(list) || list.length > 10_000) return null;
    return list.filter((a): a is string => typeof a === 'string');
  } catch {
    return null;
  }
}

function PhaseRow({
  p,
  now,
  live,
  minted,
}: {
  p: ChainPhase;
  now: number;
  live: boolean;
  minted: number;
}) {
  const status = phaseStatus(p, now);
  return (
    <li className="nft-phase" data-live={live}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-14 font-semibold text-bone">
          {cleanText(p.name, 32)}
          {p.merkleRoot ? <Badge tone="khaki">Allowlist</Badge> : <Badge tone="bone">Public</Badge>}
        </span>
        {status === 'live' ? (
          <span className="nft-pill nft-pill--live">
            <LiveDot status="live" size="sm" />
            Live
            {p.end !== null && (
              <>
                {' '}
                · ends <Timer to={p.end} />
              </>
            )}
          </span>
        ) : status === 'upcoming' ? (
          <span className="nft-pill">
            Starts in <Timer to={p.start} className="text-bone" />
          </span>
        ) : (
          <span className="nft-pill">Ended</span>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 text-13 text-bone-dim">
        <span>
          {BigInt(p.price) === 0n ? (
            'Free'
          ) : (
            <MonoValue>
              {fmtDegen(p.price)} {DENOM.display}
            </MonoValue>
          )}
        </span>
        <span>{p.perWalletLimit > 0 ? `${p.perWalletLimit} per wallet` : 'No wallet limit'}</span>
        <span>{minted} minted</span>
        <span title={new Date(p.start).toLocaleString()}>{new Date(p.start).toLocaleString()}</span>
      </div>
    </li>
  );
}

export function MintPanel({ c }: { c: NftCollection }) {
  const { api, client } = useDegen();
  const wallet = useWallet();
  const me = wallet.address;
  const openConnect = useUi((s) => s.openConnect);
  const { now, synced, blockTime } = useChainClock();
  const { chain, isLoading } = useChainCollection(c.address);
  const feeBps = useMintFeeBps();
  const { run, busy } = useTxAction();
  const [qty, setQty] = useState(1);
  const [fileList, setFileList] = useState<{ root: string; addresses: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [received, setReceived] = useState<string[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const phases = chain?.phases ?? [];
  const activeIdx = activePhaseIndex(
    phases.map((p) => ({ ...p, allowlist: !!p.merkleRoot, minted: 0 })),
    now,
  );
  const phase = activeIdx !== null ? (phases[activeIdx] ?? null) : null;
  const minted = chain?.minted ?? c.minted;
  const maxSupply = chain?.maxSupply ?? c.maxSupply;
  const soldOut = minted >= maxSupply;

  const mintedBy = useMintedBy(c.address, activeIdx, me);
  const root = phase?.merkleRoot ?? '';
  const published = useQuery({
    queryKey: nftKeys.allowlist(root),
    enabled: !!root,
    queryFn: ({ signal }) => api.nftAllowlist(root, signal),
    staleTime: Infinity,
  });
  const addresses =
    fileList && fileList.root === root ? fileList.addresses : (published.data?.addresses ?? null);
  const check: AllowlistCheck | null = useMemo(
    () => (root && addresses && me ? checkAllowlist(addresses, root, me) : null),
    [root, addresses, me],
  );

  const max = phase
    ? maxMintable({
        perWalletLimit: phase.perWalletLimit,
        mintedByMe: mintedBy.data ?? 0,
        remainingSupply: Math.max(0, maxSupply - minted),
      })
    : 0;
  useEffect(() => {
    setQty((q) => Math.max(1, Math.min(q, Math.max(1, max))));
  }, [max]);

  const cost = phase && feeBps !== null ? mintCost(BigInt(phase.price), qty, feeBps) : null;
  const balance = wallet.balance !== null ? BigInt(wallet.balance) : null;
  const short = cost !== null && balance !== null && cost.paid > balance;

  // The timer runs on the estimated chain clock, but a mint is simulated against the latest block:
  // until a block inside the phase exists the chain still answers "mint not live".
  const opening = !!phase && mintOpening(phase.start, blockTime, now);
  const blocked: string | null = soldOut
    ? 'Sold out'
    : !phase
      ? 'Mint not live'
      : opening
        ? 'Opening…'
        : !me
          ? null
          : root && published.isLoading && !fileList
            ? 'Checking allowlist…'
            : root && !addresses
              ? 'Allowlist not published'
              : check?.status === 'root-mismatch'
                ? 'Allowlist does not match the chain'
                : check?.status === 'not-listed'
                  ? `Not on allowlist for ${cleanText(phase.name, 32)}`
                  : max === 0
                    ? 'Mint limit reached'
                    : short
                      ? `Not enough ${DENOM.display}`
                      : null;

  const mint = async () => {
    if (!me) {
      openConnect();
      return;
    }
    if (!phase || activeIdx === null || blocked) return;
    setError(null);
    setReceived(null);
    try {
      const r = await run(
        [
          msgs.nftlaunch.mint({
            minter: me,
            collection: c.address,
            phaseIndex: activeIdx,
            quantity: qty,
            merkleProof: check?.status === 'listed' ? check.proof : undefined,
          }),
        ],
        {
          description: `Minting ${qty} × ${cleanText(c.name, 40)}`,
          collection: c.address,
          invalidate: [nftKeys.mintedBy(c.address, activeIdx, me)],
        },
      );
      const tx = await client.getTx(r.txHash).catch(() => null);
      const ids = tx ? mintedIds(tx.events, c.address) : [];
      setReceived(ids);
      if (ids.length)
        toast.success(`Minted ${ids.map((id) => itemLabel(id)).join(', ')}`, {
          action: { label: 'Open item', href: `/c/${c.address}/${ids[0]}` },
        });
    } catch (e) {
      setError(errorLine(e));
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const list = parseAllowlistJson(await f.text());
    if (!list) {
      setError('That file is not an allowlist (JSON with an "addresses" array)');
      return;
    }
    setError(null);
    setFileList({ root, addresses: list });
  };

  if (isLoading && !chain) return <Skeleton height={320} />;

  return (
    <div className="grid gap-4">
      <MintProgress minted={minted} max={maxSupply} />
      {!synced && (
        <p className="m-0 flex items-center gap-2 text-13 text-bone-dim">
          <LiveDot status="reconnecting" size="sm" />
          Syncing the chain clock…
        </p>
      )}

      {phase && !soldOut && (
        <div className="nft-glass grid gap-3 p-card">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-16 font-semibold text-bone">{cleanText(phase.name, 32)}</span>
            <MonoValue className="text-22 text-bone">
              {BigInt(phase.price) === 0n ? 'Free' : `${fmtDegen(phase.price)} ${DENOM.display}`}
            </MonoValue>
          </div>
          {me && phase.perWalletLimit > 0 && (
            <p className="m-0 text-13 text-bone-dim">
              You minted {mintedBy.data ?? 0} of {phase.perWalletLimit} in this phase.
            </p>
          )}
          {root && me && check?.status === 'listed' && (
            <p className="m-0 text-13 text-up">
              On the allowlist: proof checked against the chain root.
            </p>
          )}
          {root && (
            <div className="flex flex-wrap items-center gap-2 text-12 text-bone-faint">
              <span className="font-mono">
                root {root.slice(0, 10)}…{root.slice(-6)}
              </span>
              <Button
                size="sm"
                variant="ghost"
                icon={<Upload size={14} />}
                onClick={() => fileRef.current?.click()}
              >
                Load allowlist file
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="dg-sr-only"
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
            </div>
          )}
          <div className="flex items-center gap-3">
            <div className="nft-stepper" role="group" aria-label="Quantity">
              <button
                type="button"
                className="grid h-11 w-11 place-items-center text-bone disabled:text-bone-faint"
                aria-label="Fewer"
                disabled={qty <= 1}
                onClick={() => setQty((q) => Math.max(1, q - 1))}
              >
                <Minus size={16} />
              </button>
              <span className="w-10 text-center font-mono text-18 text-bone" aria-live="polite">
                {qty}
              </span>
              <button
                type="button"
                className="grid h-11 w-11 place-items-center text-bone disabled:text-bone-faint"
                aria-label="More"
                disabled={qty >= max}
                onClick={() => setQty((q) => Math.min(max, q + 1))}
              >
                <Plus size={16} />
              </button>
            </div>
            <Button
              variant="primary"
              size="lg"
              className="flex-1"
              loading={busy}
              disabled={!!blocked && !!me}
              onClick={() => void mint()}
            >
              {!me ? 'Connect to mint' : (blocked ?? `Mint × ${qty}`)}
            </Button>
          </div>
          {cost && (
            <p className="m-0 text-13 text-bone-faint">
              Total <span className="font-mono text-bone">{fmtDegen(cost.paid)}</span>{' '}
              {DENOM.display}
              {cost.fee > 0n && (
                <>
                  {' '}
                  · platform fee {formatBps(feeBps ?? 0, 2)} (
                  <span className="font-mono">{fmtDegen(cost.fee)}</span>) from it
                </>
              )}
              . Network fee is extra.
            </p>
          )}
        </div>
      )}

      {received && (
        <div className="nft-glass grid justify-items-start gap-2 p-card">
          <span className="nft-stamp">
            <Check size={14} strokeWidth={2.25} aria-hidden />
            Minted
          </span>
          {received.length ? (
            <ul className="m-0 flex flex-wrap gap-2 p-0">
              {received.map((id) => (
                <li key={id} className="list-none">
                  <a
                    href={`/c/${c.address}/${id}`}
                    className="nft-pill no-underline hover:text-bone"
                  >
                    {itemLabel(id)}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-13 text-bone-dim">
              The ids show in your profile in a few seconds.
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 text-13 text-down">
          {error}
        </p>
      )}

      <section aria-label="Mint phases" className="grid gap-2">
        <Eyebrow as="p">Phases</Eyebrow>
        <ol className="m-0 grid list-none gap-2 p-0">
          {phases.map((p) => (
            <PhaseRow
              key={p.index}
              p={p}
              now={now}
              live={p.index === activeIdx}
              minted={chain?.phaseMinted[p.index] ?? 0}
            />
          ))}
        </ol>
      </section>
    </div>
  );
}

/**
 * List one or several NFTs (P15 §2): price hints (floor, last sale, best offer), a duration,
 * and "You receive" net of royalty and market fee for each line. Several lines go out as several
 * MsgList in one tx; a listed item gets a new price by MsgCancelListing + MsgList in the same tx.
 */
import { DENOM } from '@degen/config';
import { useWallet } from '@degen/react';
import { msgs, type EncodeObject } from '@degen/sdk';
import {
  amountToInput,
  Button,
  Input,
  Modal,
  MonoValue,
  Select,
  cleanText,
  formatBps,
  sanitizeAmountTyping,
} from '@degen/ui';
import { useEffect, useMemo, useState } from 'react';
import { useMarketFeeBps } from '../../hooks/useChainParams';
import { chainNow } from '../../hooks/useChainClock';
import { useTxAction } from '../../hooks/useTxAction';
import { DURATIONS, expiryFrom, type DurationValue } from '../../lib/durations';
import { errorLine } from '../../lib/errors';
import { youReceive } from '../../lib/fees';
import { fmtDegen, parseDegen } from '../../lib/money';
import { lotLabel, NftImage } from '../NftImage';

export interface ListTarget {
  collection: string;
  id: string;
  name: string;
  image: string | null;
  royaltyBps: number;
  /** active listing to replace (new price) */
  listingId: number | null;
  hints: { floor: string | null; lastSale: string | null; bestOffer: string | null };
}

export function ListDialog({
  open,
  onClose,
  targets,
}: {
  open: boolean;
  onClose: () => void;
  targets: ListTarget[];
}) {
  const wallet = useWallet();
  const feeBps = useMarketFeeBps();
  const { run, busy } = useTxAction();
  const [common, setCommon] = useState('');
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [duration, setDuration] = useState<DurationValue>('7d');
  const [error, setError] = useState<string | null>(null);
  const key = (t: ListTarget) => `${t.collection}/${t.id}`;

  useEffect(() => {
    if (!open) return;
    setPrices({});
    setCommon('');
    setError(null);
  }, [open]);

  const lines = useMemo(
    () =>
      targets.map((t) => {
        const typed = prices[key(t)] ?? common;
        const price = parseDegen(typed);
        return { t, typed, price: price !== null && price > 0n ? price : null };
      }),
    [targets, prices, common],
  );
  const ready = lines.length > 0 && lines.every((l) => l.price !== null);
  const total = lines.reduce(
    (s, l) =>
      s + (l.price !== null && feeBps !== null ? youReceive(l.price, l.t.royaltyBps, feeBps) : 0n),
    0n,
  );
  const single = targets.length === 1 ? targets[0] : null;
  const floor = single?.hints.floor ?? targets.find((t) => t.hints.floor)?.hints.floor ?? null;
  const under = lines.filter(
    (l) => l.price !== null && floor && l.price < (BigInt(floor) * 7n) / 10n,
  );

  const submit = async () => {
    const seller = wallet.address;
    if (!seller || !ready) return;
    setError(null);
    const expiresAt = expiryFrom(duration, chainNow());
    const out: EncodeObject[] = [];
    for (const l of lines) {
      if (l.t.listingId !== null)
        out.push(msgs.nftmarket.cancelListing({ seller, listingId: String(l.t.listingId) }));
      out.push(
        msgs.nftmarket.list({
          seller,
          collection: l.t.collection,
          nftId: l.t.id,
          price: l.price as bigint,
          expiresAt,
        }),
      );
    }
    const collections = [...new Set(targets.map((t) => t.collection))];
    try {
      await run(out, {
        description:
          targets.length === 1
            ? `Listing ${cleanText(single?.name ?? '', 40) || lotLabel(single?.id ?? '')}`
            : `Listing ${targets.length} NFTs`,
        collection: collections.length === 1 ? collections[0] : undefined,
      });
      onClose();
    } catch (e) {
      setError(errorLine(e));
    }
  };

  const hint = (label: string, v: string | null) =>
    v ? (
      <button
        type="button"
        className="border border-line px-2 py-0.5 text-12 text-bone-dim hover:border-chem hover:text-bone"
        onClick={() => {
          setPrices({});
          setCommon(amountToInput(v, DENOM.exponent));
        }}
      >
        {label} <span className="font-mono">{fmtDegen(v)}</span>
      </button>
    ) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title={targets.length === 1 ? 'List for sale' : `List ${targets.length} NFTs`}
      eyebrow="[ LIST ]"
      size="md"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <span className="text-13 text-bone-dim">
            You receive{' '}
            <MonoValue className="text-16 text-bone">
              {feeBps === null ? '—' : fmtDegen(total)}
            </MonoValue>{' '}
            {DENOM.display}
          </span>
          <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void submit()}>
            {targets.length === 1 ? 'List' : `List ${targets.length}`}
          </Button>
        </div>
      }
    >
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          {hint('Floor', floor)}
          {single && hint('Last sale', single.hints.lastSale)}
          {single && hint('Best offer', single.hints.bestOffer)}
        </div>
        <Input
          label={targets.length === 1 ? 'Price' : 'Price for each'}
          mono
          inputMode="decimal"
          placeholder="0.0"
          value={common}
          onChange={(e) => {
            setPrices({});
            setCommon(sanitizeAmountTyping(e.target.value, DENOM.exponent));
          }}
          suffix={DENOM.display}
          autoFocus
        />
        {targets.length > 1 && (
          <ul className="grid max-h-64 gap-2 overflow-y-auto">
            {lines.map((l) => (
              <li key={key(l.t)} className="grid grid-cols-[40px_1fr_120px] items-center gap-2">
                <NftImage src={l.t.image} id={l.t.id} alt="" />
                <span className="min-w-0 truncate text-13 text-bone">
                  {cleanText(l.t.name, 48) || lotLabel(l.t.id)}
                </span>
                <Input
                  label={`Price of ${lotLabel(l.t.id)}`}
                  hideLabel
                  mono
                  inputMode="decimal"
                  value={l.typed}
                  onChange={(e) =>
                    setPrices((p) => ({
                      ...p,
                      [key(l.t)]: sanitizeAmountTyping(e.target.value, DENOM.exponent),
                    }))
                  }
                />
              </li>
            ))}
          </ul>
        )}
        <Select
          label="Duration"
          options={DURATIONS.map((d) => ({ value: d.value, label: d.label }))}
          value={duration}
          onChange={(e) => setDuration(e.target.value as DurationValue)}
        />
        {feeBps !== null && (
          <p className="m-0 text-13 text-bone-faint">
            From each price: royalty {formatBps(targets[0]?.royaltyBps ?? 0, 2)} to the creator,
            market fee {formatBps(feeBps, 2)}. The NFT stays in escrow until it sells or you cancel.
          </p>
        )}
        {under.length > 0 && (
          <p role="alert" className="m-0 border border-wait bg-wait-soft p-2 text-13 text-bone">
            {under.length === 1 ? 'This price is' : `${under.length} prices are`} more than 30%
            below the floor.
          </p>
        )}
        {error && (
          <p role="alert" className="m-0 text-13 text-down">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

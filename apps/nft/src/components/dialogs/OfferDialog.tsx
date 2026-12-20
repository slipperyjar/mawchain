/**
 * Make an offer (P15 §2): on one item (MsgMakeOffer) or on any item of a collection
 * (MsgMakeCollectionOffer, price per item × quantity). The full amount moves to escrow when the
 * offer is made and comes back on cancel or expiry; the dialog says so before the signature.
 */
import { DENOM } from '@degen/config';
import { useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import {
  Button,
  Input,
  Modal,
  MonoValue,
  Select,
  cleanText,
  sanitizeAmountTyping,
} from '@degen/ui';
import { useEffect, useState } from 'react';
import { chainNow } from '../../hooks/useChainClock';
import { useTxAction } from '../../hooks/useTxAction';
import { DURATIONS, expiryFrom, type DurationValue } from '../../lib/durations';
import { errorLine } from '../../lib/errors';
import { offerEscrow } from '../../lib/fees';
import { fmtDegen, parseDegen } from '../../lib/money';
import { useUi } from '../../state/ui';
import { lotLabel } from '../NftImage';

export type OfferTarget =
  | { kind: 'item'; collection: string; collectionName: string; id: string; name: string }
  | { kind: 'collection'; collection: string; collectionName: string };

export function OfferDialog({
  open,
  onClose,
  target,
  hints,
}: {
  open: boolean;
  onClose: () => void;
  target: OfferTarget;
  hints: { floor: string | null; bestOffer: string | null };
}) {
  const wallet = useWallet();
  const openConnect = useUi((s) => s.openConnect);
  const { run, busy } = useTxAction();
  const [price, setPrice] = useState('');
  const [qty, setQty] = useState('1');
  const [duration, setDuration] = useState<DurationValue>('7d');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPrice('');
      setQty('1');
      setError(null);
    }
  }, [open]);

  const per = parseDegen(price);
  const quantity = target.kind === 'collection' ? Number(qty) : 1;
  const qtyOk = Number.isInteger(quantity) && quantity >= 1 && quantity <= 100_000;
  const escrow = per !== null && per > 0n && qtyOk ? offerEscrow(per, quantity) : null;
  const balance = wallet.balance !== null ? BigInt(wallet.balance) : null;
  const short = escrow !== null && balance !== null && escrow > balance;
  const label =
    target.kind === 'item'
      ? cleanText(target.name, 48) || lotLabel(target.id)
      : cleanText(target.collectionName, 48);

  const submit = async () => {
    const bidder = wallet.address;
    if (!bidder) {
      openConnect();
      return;
    }
    if (escrow === null || per === null) return;
    setError(null);
    const expiresAt = expiryFrom(duration, chainNow());
    try {
      await run(
        [
          target.kind === 'item'
            ? msgs.nftmarket.makeOffer({
                bidder,
                collection: target.collection,
                nftId: target.id,
                price: per,
                expiresAt,
              })
            : msgs.nftmarket.makeCollectionOffer({
                bidder,
                collection: target.collection,
                pricePerItem: per,
                quantity,
                expiresAt,
              }),
        ],
        {
          description: `Offer on ${label}`,
          collection: target.collection,
        },
      );
      onClose();
    } catch (e) {
      setError(errorLine(e));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title={target.kind === 'item' ? 'Make offer' : 'Make collection offer'}
      eyebrow={`[ OFFER · ${label.toUpperCase()} ]`}
      size="sm"
      footer={
        <Button
          variant="primary"
          block
          loading={busy}
          disabled={escrow === null || short}
          onClick={() => void submit()}
        >
          {short ? `Not enough ${DENOM.display}` : 'Make offer'}
        </Button>
      }
    >
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-3 text-13 text-bone-faint">
          {hints.floor && (
            <span>
              Floor <span className="font-mono text-bone-dim">{fmtDegen(hints.floor)}</span>
            </span>
          )}
          {hints.bestOffer && (
            <span>
              Best offer{' '}
              <span className="font-mono text-bone-dim">{fmtDegen(hints.bestOffer)}</span>
            </span>
          )}
        </div>
        <Input
          label={target.kind === 'item' ? 'Price' : 'Price per item'}
          mono
          inputMode="decimal"
          placeholder="0.0"
          value={price}
          onChange={(e) => setPrice(sanitizeAmountTyping(e.target.value, DENOM.exponent))}
          suffix={DENOM.display}
          autoFocus
        />
        {target.kind === 'collection' && (
          <Input
            label="Quantity"
            mono
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value.replace(/\D/g, '').slice(0, 6))}
            error={qtyOk ? undefined : '1 to 100,000'}
            hint="Any item of the collection fills it, one at a time."
          />
        )}
        <Select
          label="Expires"
          options={DURATIONS.map((d) => ({ value: d.value, label: d.label }))}
          value={duration}
          onChange={(e) => setDuration(e.target.value as DurationValue)}
        />
        <p className="m-0 border border-line bg-mud-900 p-3 text-13 text-bone-dim">
          <MonoValue className="text-16 text-bone">
            {escrow !== null ? fmtDegen(escrow) : '—'}
          </MonoValue>{' '}
          {DENOM.display} goes into escrow now. It comes back if you cancel or the offer expires.
        </p>
        {error && (
          <p role="alert" className="m-0 text-13 text-down">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

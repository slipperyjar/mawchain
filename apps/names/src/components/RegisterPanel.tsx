/**
 * Register a free name (P16 §3): term 1–5 years priced by the chain (`Price`), optional "set as
 * primary" in the same tx (two msgs), and a "Set as primary?" follow-up when it was left off.
 */
import { DENOM } from '@degen/config';
import { useBalance, useName, useWallet } from '@degen/react';
import { msgs, type EncodeObject } from '@degen/sdk';
import { formatName } from '@degen/sdk/core';
import { Badge, Button, Checkbox, GlassCard, Skeleton, links } from '@degen/ui';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useInvalidateNames, useNameRecord, usePrice } from '../lib/queries.ts';
import { dateText } from '../lib/time.ts';
import { useNamesTx } from '../lib/tx.ts';
import { Degen, YearsPicker } from './bits.tsx';
import { useConnect } from './NamesShell.tsx';

/** After a successful claim: expiry, "Set as primary?" when it was left off, link to the name. */
export function ClaimedPanel({ name, primary: initial }: { name: string; primary: boolean }) {
  const wallet = useWallet();
  const record = useNameRecord(name);
  const tx = useNamesTx();
  const invalidate = useInvalidateNames();
  const [primary, setPrimary] = useState(initial);

  const makePrimary = async () => {
    const owner = wallet.address;
    if (!owner) return;
    const r = await tx.run(
      [msgs.names.setPrimary({ owner, name })],
      `Set ${formatName(name)} as primary`,
    );
    if (r) {
      invalidate({ names: [name], addresses: [owner] });
      setPrimary(true);
    }
  };

  return (
    <GlassCard as="div" strong className="nm-register nm-register--done" role="status">
      <Badge tone="up">Claimed</Badge>
      <p className="nm-register__title">{formatName(name)} is yours.</p>
      {record.data && (
        <p className="nm-muted">
          Expires {dateText(record.data.expiresAt)}. Renew any time before that.
        </p>
      )}
      {!primary && (
        <div className="nm-register__followup">
          <p>Set as primary? Apps will show {formatName(name)} instead of your address.</p>
          <Button variant="primary" onClick={() => void makePrimary()} loading={tx.isBusy}>
            Set as primary
          </Button>
        </div>
      )}
      <Link to="/$name" params={{ name }} className="nm-link">
        Open {formatName(name)} → records and avatar
      </Link>
    </GlassCard>
  );
}

export function RegisterPanel({
  name,
  maxYears,
  onClaimed,
}: {
  name: string;
  maxYears: number | undefined;
  onClaimed: (primary: boolean) => void;
}) {
  const wallet = useWallet();
  const { openConnect } = useConnect();
  const owner = wallet.address;
  const primary = useName(owner);
  const balance = useBalance();
  const [years, setYears] = useState(1);
  const [asPrimary, setAsPrimary] = useState(true);
  const [touchedPrimary, setTouchedPrimary] = useState(false);
  const price = usePrice(name, years);
  const tx = useNamesTx();
  const invalidate = useInvalidateNames();

  // Default: make it primary only when the wallet has none yet.
  useEffect(() => {
    if (!touchedPrimary && primary.isFetched) setAsPrimary(primary.name === null);
  }, [primary.isFetched, primary.name, touchedPrimary]);

  const cost = price.data?.price?.amount ?? null;
  const short =
    cost !== null &&
    balance.balance !== null &&
    /^\d+$/.test(cost) &&
    BigInt(balance.balance) < BigInt(cost);

  const register = async () => {
    if (!owner) return;
    const list: EncodeObject[] = [msgs.names.register({ owner, name, years })];
    if (asPrimary) list.push(msgs.names.setPrimary({ owner, name }));
    const r = await tx.run(list, `Register ${formatName(name)}`);
    if (r) {
      onClaimed(asPrimary);
      invalidate({ names: [name], addresses: [owner] });
    }
  };

  return (
    <div className="nm-register">
      <YearsPicker value={years} onChange={setYears} maxYears={maxYears} />
      <dl className="nm-register__price">
        <div>
          <dt>Price</dt>
          <dd>{price.isLoading ? <Skeleton width={120} /> : <Degen value={cost} />}</dd>
        </div>
        <div>
          <dt>Per year</dt>
          <dd>
            {price.isLoading ? (
              <Skeleton width={90} />
            ) : (
              <Degen value={price.data?.pricePerYear?.amount ?? null} />
            )}
          </dd>
        </div>
      </dl>
      {owner ? (
        <>
          <Checkbox
            checked={asPrimary}
            onChange={(v) => {
              setTouchedPrimary(true);
              setAsPrimary(v);
            }}
            label="Set as my primary name (shown instead of my address)"
          />
          {short && (
            <p className="nm-notice nm-notice--down" role="alert">
              Not enough {DENOM.display} for this term.{' '}
              <a href={links().faucet(owner)} className="nm-link">
                Get test {DENOM.display}
              </a>
            </p>
          )}
          <Button
            variant="primary"
            size="lg"
            block
            onClick={() => void register()}
            loading={tx.isBusy}
            disabled={!price.data?.available || short || cost === null}
          >
            Claim name
          </Button>
          <p className="nm-fine">
            Plus a small network fee. The chain charges the exact price at inclusion.
          </p>
        </>
      ) : (
        <Button variant="primary" size="lg" block onClick={openConnect}>
          Connect wallet to claim
        </Button>
      )}
    </div>
  );
}

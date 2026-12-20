/**
 * The bridge form (P14 §6): From / To networks with their wallets, asset, amount with balance and
 * MAX, recipient (defaults to the connected wallet on the target side; a name, a `maw1…` address
 * or its emoji spelling for deposits, 02 §8.1), preview and the CTA. Address checks stop a
 * transfer to an address of the wrong network. A deposit always shows the account it lands on in
 * both spellings, so a typo in either one is visible before signing.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDownUp } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { BECH32, CHAIN, type BridgeChainKind } from '@degen/config';
import { amountToInput, sanitizeAmountTyping, toEmojiAddress } from '@degen/sdk/core';
import { Amount, Button, EmojiAddress, Input, NotchedCard, Select, toast } from '@degen/ui';
import { STAGE_TEXT, type BridgeForm } from '../hooks/useBridgeForm.ts';
import { humanizeError } from '../lib/errors.ts';
import { DEGEN_ID, DEGEN_NAME, externalChains } from '../lib/networks.ts';
import { openConnect } from '../shell/connect.ts';
import { ExternalWalletModal } from './ExternalWalletModal.tsx';
import { HonestyNote } from './Notices.tsx';
import { Preview } from './Preview.tsx';
import { SideWallet } from './SideWallet.tsx';

const SIDES = [
  { value: DEGEN_ID, label: DEGEN_NAME },
  ...externalChains().map((c) => ({ value: c.id, label: c.name })),
];

export function BridgeCard({ f }: { f: BridgeForm }) {
  const navigate = useNavigate();
  const [walletKind, setWalletKind] = useState<BridgeChainKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chain = f.chain;
  const asset = f.asset;
  if (!chain || !asset)
    return (
      <NotchedCard title="Transfer" strong className="bridge-card">
        <p className="bridge-dim">No bridge networks are configured for this environment.</p>
      </NotchedCard>
    );

  const fromValue = f.dir === 'in' ? chain.id : DEGEN_ID;
  const toValue = f.dir === 'in' ? DEGEN_ID : chain.id;
  const onFrom = (v: string) => {
    if (v === DEGEN_ID) f.setDir('out');
    else {
      f.pickChain(v);
      f.setDir('in');
    }
  };
  const onTo = (v: string) => {
    if (v === DEGEN_ID) f.setDir('in');
    else {
      f.pickChain(v);
      f.setDir('out');
    }
  };

  const connectSource = () => (f.dir === 'in' ? setWalletKind(chain.kind) : openConnect());

  const submit = async () => {
    setError(null);
    try {
      const id = await f.submit();
      toast.success(f.dir === 'in' ? 'Deposit sent' : 'Withdrawal requested', {
        description: 'Follow it on the tracker.',
      });
      void navigate({ to: '/tx/$id', params: { id } });
    } catch (e) {
      const h = humanizeError(e);
      setError(h.hint ? `${h.title}. ${h.hint}` : h.title);
    }
  };

  const cta = f.cta;
  const ctaButton = (() => {
    switch (cta.kind) {
      case 'connect-source':
        return (
          <Button block size="lg" variant="primary" onClick={connectSource}>
            {f.dir === 'in' ? `Connect ${chain.name} wallet` : `Connect ${DEGEN_NAME} wallet`}
          </Button>
        );
      case 'not-deployed':
        return (
          <Button block size="lg" disabled>
            Not deployed on {chain.name} yet
          </Button>
        );
      case 'paused':
        return (
          <Button block size="lg" disabled>
            Bridge paused
          </Button>
        );
      case 'asset-off':
        return (
          <Button block size="lg" disabled>
            {asset.symbol} deposits are off
          </Button>
        );
      case 'enter-amount':
        return (
          <Button block size="lg" disabled>
            Enter an amount
          </Button>
        );
      case 'invalid':
        return (
          <Button block size="lg" disabled>
            {cta.reason}
          </Button>
        );
      case 'need-gas':
        return (
          <Button block size="lg" disabled>
            Need {DEGEN_NAME} for the fee
          </Button>
        );
      case 'busy':
        return (
          <Button block size="lg" variant="primary" loading>
            {cta.stage ? STAGE_TEXT[cta.stage] : 'Preparing…'}
          </Button>
        );
      case 'ready':
        return (
          <Button
            block
            size="lg"
            variant="primary"
            onClick={() => void submit()}
            data-testid="bridge-submit"
          >
            Bridge
          </Button>
        );
    }
  })();

  const balanceAside =
    f.sourceAddress && f.balance !== null ? (
      <span className="bridge-dim">
        Balance <Amount value={f.balance} decimals={asset.decimals} symbol={null} />
      </span>
    ) : null;

  const recipientHint = (() => {
    if (f.dir === 'in' && f.recipient.ok)
      return f.recipientTyped ? undefined : 'Your connected wallet';
    if (f.recipient.ok && f.recipient.note) return f.recipient.note;
    if (!f.recipientTyped && f.targetAddress) return 'Your connected wallet on the target side';
    return f.dir === 'in'
      ? `A ${DEGEN_NAME} wallet (${BECH32.accAddr}1…), its emoji address or a name`
      : `An address on ${chain.name}`;
  })();
  const recipientError =
    f.recipientRaw.trim() && !f.recipient.ok && f.recipient.error !== 'Resolving the name…'
      ? f.recipient.error
      : undefined;

  return (
    <NotchedCard title="Transfer" strong className="bridge-card">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="bridge-route">
          <RouteSide label="From">
            <Select
              label="From"
              hideLabel
              value={fromValue}
              options={SIDES}
              onChange={(e) => onFrom(e.target.value)}
              data-testid="from"
            />
            <SideWallet chain={f.dir === 'in' ? chain : null} onConnectExternal={setWalletKind} />
          </RouteSide>
          <div className="bridge-flip">
            <button
              type="button"
              className="bridge-flip__btn"
              aria-label="Swap direction"
              title="Swap direction"
              onClick={f.flip}
            >
              <ArrowDownUp size={18} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
          <RouteSide label="To">
            <Select
              label="To"
              hideLabel
              value={toValue}
              options={SIDES}
              onChange={(e) => onTo(e.target.value)}
              data-testid="to"
            />
            <SideWallet chain={f.dir === 'out' ? chain : null} onConnectExternal={setWalletKind} />
          </RouteSide>
        </div>
        <Select
          label="Asset"
          value={asset.key}
          options={f.assets.map((a) => ({ value: a.key, label: `${a.symbol} · ${a.name}` }))}
          onChange={(e) => f.pickAsset(e.target.value)}
          data-testid="asset"
        />
        <Input
          label="Amount"
          mono
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.0"
          value={f.amountText}
          aside={balanceAside}
          onChange={(e) => f.setAmountText(sanitizeAmountTyping(e.target.value, asset.decimals))}
          error={f.amount.ok ? undefined : (f.amount.error ?? undefined)}
          suffix={
            <span className="inline-flex items-center gap-2">
              <span className="bridge-dim">{asset.symbol}</span>
              {f.max !== null && f.max > 0n && (
                <button
                  type="button"
                  className="bridge-max"
                  onClick={() => f.setAmountText(amountToInput(f.max as bigint, asset.decimals))}
                >
                  MAX
                </button>
              )}
            </span>
          }
          data-testid="amount"
        />
        <Input
          label="Recipient"
          mono
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          placeholder={
            f.dir === 'in'
              ? `${BECH32.accAddr}1…, emoji or name.${CHAIN.codename}`
              : chain.kind === 'evm'
                ? '0x…'
                : 'Base58 address'
          }
          value={f.recipientRaw}
          onChange={(e) => f.setRecipient(e.target.value)}
          hint={recipientError ? undefined : recipientHint}
          error={recipientError}
          aside={
            f.recipientTyped && f.targetAddress ? (
              <button type="button" className="bridge-max" onClick={f.resetRecipient}>
                Use my wallet
              </button>
            ) : null
          }
          data-testid="recipient"
        />
        {f.dir === 'in' && f.recipient.ok && (
          <Destination
            address={f.recipient.address}
            name={f.resolvedName}
            typedEmoji={f.recipientTyped && f.recipientRaw.trim() !== f.recipient.address}
          />
        )}
        <Preview f={f} />
        {ctaButton}
        {error && (
          <p role="alert" className="bridge-warn bridge-warn--down">
            {error}
          </p>
        )}
        <HonestyNote threshold={f.threshold} attesters={f.attesters} />
      </div>
      <ExternalWalletModal kind={walletKind} onClose={() => setWalletKind(null)} />
    </NotchedCard>
  );
}

/** One end of the route: its label and wallet on top, the network select below. */
function RouteSide({ label, children }: { label: string; children: [ReactNode, ReactNode] }) {
  const [select, wallet] = children;
  return (
    <div className="bridge-side">
      <div className="bridge-side__top">
        <span className="bridge-side__label" aria-hidden>
          {label}
        </span>
        <div className="bridge-side__wallet">{wallet}</div>
      </div>
      {select}
    </div>
  );
}

/**
 * Where a deposit lands: the account in both spellings (02 §8.1). A typed name shows what it
 * resolved to; a typed emoji address shows its `maw1…`; a typed `maw1…` shows its emoji form.
 */
function Destination({
  address,
  name,
  typedEmoji,
}: {
  address: string;
  name: string | null;
  typedEmoji: boolean;
}) {
  const emoji = useMemo(() => {
    try {
      return toEmojiAddress(address);
    } catch {
      return null;
    }
  }, [address]);
  return (
    <div className="bridge-dest" data-testid="destination" aria-label="Deposit lands on">
      <span className="bridge-dim">
        {name ? `${name} resolves to` : typedEmoji ? 'Emoji address resolves to' : 'Lands on'}
      </span>
      <span className="bridge-dest__addr" data-testid="destination-address">
        {address}
      </span>
      {emoji && (
        <span className="bridge-dest__row">
          <EmojiAddress emoji={emoji} display="short" />
        </span>
      )}
    </div>
  );
}

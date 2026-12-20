/**
 * The bridge form (P14 §6): From / To networks with their wallets, asset, amount with balance and
 * MAX, recipient (defaults to the connected wallet on the target side; `name.degen` resolves),
 * preview and the CTA. Address checks stop a transfer to an address of the wrong network.
 */
import { useState } from 'react';
import { ArrowDownUp } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { BECH32, type BridgeChainKind } from '@degen/config';
import { amountToInput, sanitizeAmountTyping } from '@degen/sdk/core';
import { Amount, Button, IconButton, Input, NotchedCard, Select, toast } from '@degen/ui';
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
      <NotchedCard title="Bridge" strong>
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
    if (f.resolvedName && f.recipient.ok) return `${f.resolvedName} → ${f.recipient.address}`;
    if (f.recipient.ok && f.recipient.note) return f.recipient.note;
    if (!f.recipientTyped && f.targetAddress) return 'Your connected wallet on the target side';
    return f.dir === 'in'
      ? `A Degen wallet (${BECH32.accAddr}1…), its emoji address or a name`
      : `An address on ${chain.name}`;
  })();
  const recipientError =
    f.recipientRaw.trim() && !f.recipient.ok && f.recipient.error !== 'Resolving the name…'
      ? f.recipient.error
      : undefined;

  return (
    <NotchedCard title="Bridge" marking="PONTOON" strong>
      <div className="grid gap-3">
        <div className="bridge-side">
          <Select
            label="From"
            value={fromValue}
            options={SIDES}
            onChange={(e) => onFrom(e.target.value)}
            wrapperClassName="flex-1"
            data-testid="from"
          />
          <div className="bridge-side__wallet">
            <SideWallet chain={f.dir === 'in' ? chain : null} onConnectExternal={setWalletKind} />
          </div>
        </div>
        <div className="bridge-flip">
          <IconButton label="Swap direction" variant="secondary" onClick={f.flip}>
            <ArrowDownUp size={18} strokeWidth={1.5} />
          </IconButton>
        </div>
        <div className="bridge-side">
          <Select
            label="To"
            value={toValue}
            options={SIDES}
            onChange={(e) => onTo(e.target.value)}
            wrapperClassName="flex-1"
            data-testid="to"
          />
          <div className="bridge-side__wallet">
            <SideWallet chain={f.dir === 'out' ? chain : null} onConnectExternal={setWalletKind} />
          </div>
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
            f.dir === 'in' ? 'maw1… or name.degen' : chain.kind === 'evm' ? '0x…' : 'Base58 address'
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

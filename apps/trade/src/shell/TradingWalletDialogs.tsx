/**
 * Trading wallets UI (P13 §1): create / import / unlock / lock, the wallet list (active wallet,
 * multi-wallet selection, rename), deposit from the main wallet, withdraw to it, export a key after
 * the password again, remove, auto-lock time. Keys never leave this tab: nothing here talks to the
 * API, only to the chain through the wallet's own TxManager.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Download, KeyRound, Lock, Plus, Trash2, Upload } from 'lucide-react';
import { DENOM } from '@degen/config';
import { useBalance, usePortfolio, useSendTx, useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import { toEmojiAddress } from '@degen/sdk/core';
import type { Address } from '@degen/types';
import {
  AddressLabel,
  Amount,
  AmountInput,
  Button,
  Checkbox,
  CopyButton,
  EmojiAddress,
  ErrorState,
  Input,
  Select,
  Skeleton,
  Switch,
  parseAmountInput,
  toast,
  txToast,
} from '@degen/ui';
import { Dialog } from '../components/Dialog';
import { HotWalletNote } from '../components/HotWalletNote';
import { errorLine, humanizeError } from '../lib/errors';
import { useUi } from '../state/ui';
import { useTerminal, useTrading } from '../terminal/context';
import { FEE_RESERVE } from '../trade/engine';
import { AUTOLOCK_CHOICES_MIN } from '../vault/autolock';
import { MAX_TRADING_WALLETS, MIN_PASSWORD_LENGTH, type WalletMeta } from '../vault/vault';
import { useBalancesOf } from '../data/balances';

/** Seconds an exported key stays on screen. */
export const EXPORT_VISIBLE_S = 60;

function FormError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p className="dg-field__error" role="alert">
      {children}
    </p>
  );
}

function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorLine(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

// ---------------------------------------------------------------- create / import

function AddWalletForm({ first, onDone }: { first: boolean; onDone?: () => void }) {
  const { wallets } = useTerminal();
  const [mode, setMode] = useState<'create' | 'import'>('create');
  const [label, setLabel] = useState('');
  const [key, setKey] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const { busy, error, setError, run } = useBusy();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (first && password !== confirm) {
      setError('Passwords do not match');
      return;
    }
    void run(async () => {
      const meta =
        mode === 'create'
          ? await wallets.create(label, password)
          : await wallets.importKey(key, label, password);
      setKey('');
      setPassword('');
      setConfirm('');
      setLabel('');
      toast.success(`${meta.label} ready`, {
        description: 'Deposit ${DENOM.display} to start trading',
      });
      onDone?.();
    });
  };

  return (
    <form className="grid gap-gap" onSubmit={submit} autoComplete="off">
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant={mode === 'create' ? 'primary' : 'secondary'}
          icon={<Plus size={14} strokeWidth={1.5} />}
          onClick={() => setMode('create')}
        >
          New key
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === 'import' ? 'primary' : 'secondary'}
          icon={<KeyRound size={14} strokeWidth={1.5} />}
          onClick={() => setMode('import')}
        >
          Import key
        </Button>
      </div>
      <Input
        label="Label"
        value={label}
        maxLength={20}
        placeholder="Sniper 1"
        onChange={(e) => setLabel(e.target.value)}
      />
      {mode === 'import' && (
        <Input
          label="Private key"
          hint="64 hex characters. It is encrypted in this browser and never sent anywhere."
          mono
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          required
        />
      )}
      <Input
        label={first ? 'Terminal password' : 'Terminal password (the one you unlock with)'}
        hint={
          first
            ? `At least ${MIN_PASSWORD_LENGTH} characters. It encrypts every trading wallet; it cannot be recovered.`
            : undefined
        }
        type="password"
        autoComplete={first ? 'new-password' : 'current-password'}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        minLength={MIN_PASSWORD_LENGTH}
      />
      {first && (
        <Input
          label="Repeat password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      )}
      <FormError>{error}</FormError>
      <Button type="submit" variant="primary" loading={busy} block>
        {mode === 'create' ? 'Create trading wallet' : 'Import trading wallet'}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------- unlock / erase

function UnlockForm() {
  const { wallets } = useTerminal();
  const [password, setPassword] = useState('');
  const { busy, error, run } = useBusy();
  return (
    <form
      className="grid gap-gap"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await wallets.unlock(password);
          setPassword('');
        });
      }}
    >
      <Input
        label="Terminal password"
        type="password"
        autoComplete="current-password"
        autoFocus
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
      />
      <FormError>{error}</FormError>
      <Button type="submit" variant="primary" loading={busy} block>
        Unlock
      </Button>
    </form>
  );
}

function EraseVault() {
  const { wallets } = useTerminal();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const { busy, error, run } = useBusy();
  if (!open)
    return (
      <button
        type="button"
        className="text-13 text-bone-dim underline"
        onClick={() => setOpen(true)}
      >
        Forgot the password?
      </button>
    );
  return (
    <div className="grid gap-gap border border-down p-3">
      <p className="text-13 text-bone">
        The password cannot be recovered. You can erase the trading wallets from this browser and
        start over: keys you never exported are lost with everything they hold.
      </p>
      <Input
        label='Type "ERASE" to confirm'
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
      />
      <FormError>{error}</FormError>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          variant="danger"
          size="sm"
          disabled={typed !== 'ERASE'}
          loading={busy}
          onClick={() => void run(() => wallets.erase())}
        >
          Erase trading wallets
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- list

function WalletRow({ meta, balance }: { meta: WalletMeta; balance: bigint | null }) {
  const { wallets } = useTerminal();
  const state = useTrading();
  const openWallet = useUi((s) => s.openWallet);
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(meta.label);
  const active = state.activeId === meta.id;
  const unlocked = state.status === 'unlocked';
  return (
    <li className="tile grid gap-2 p-3" data-testid="trading-wallet-row">
      <div className="flex items-center gap-2">
        {state.multi ? (
          <Checkbox
            checked={state.multiIds.includes(meta.id)}
            onChange={() => wallets.toggleMultiId(meta.id)}
            label={<span className="sr-only">Use {meta.label} in multi-wallet trades</span>}
          />
        ) : (
          <input
            type="radio"
            name="active-trading-wallet"
            className="accent-chem"
            aria-label={`Make ${meta.label} the active wallet`}
            checked={active}
            onChange={() => wallets.setActive(meta.id)}
          />
        )}
        {editing ? (
          <form
            className="flex flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void wallets
                .rename(meta.id, label)
                .then(() => setEditing(false))
                .catch((err: unknown) => toast.error(errorLine(err)));
            }}
          >
            <Input
              label="Label"
              hideLabel
              value={label}
              maxLength={20}
              onChange={(e) => setLabel(e.target.value)}
              wrapperClassName="flex-1"
            />
            <Button type="submit" size="sm">
              Save
            </Button>
          </form>
        ) : (
          <button
            type="button"
            className="flex-1 text-left font-ui text-14 text-bone"
            onClick={() => setEditing(true)}
            title="Rename"
          >
            {meta.label}
            {active && !state.multi && <span className="mark ml-2">active</span>}
          </button>
        )}
        <Amount value={balance} decimals={DENOM.exponent} symbol={DENOM.display} />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <AddressLabel address={meta.address} copy />
        <EmojiAddress emoji={toEmojiAddress(meta.address)} display="short" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          icon={<Download size={14} strokeWidth={1.5} />}
          onClick={() => openWallet({ kind: 'deposit', walletId: meta.id })}
        >
          Deposit
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={!unlocked}
          icon={<Upload size={14} strokeWidth={1.5} />}
          onClick={() => openWallet({ kind: 'withdraw', walletId: meta.id })}
        >
          Withdraw
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<KeyRound size={14} strokeWidth={1.5} />}
          onClick={() => openWallet({ kind: 'export', walletId: meta.id })}
        >
          Export key
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<Trash2 size={14} strokeWidth={1.5} />}
          onClick={() => openWallet({ kind: 'remove', walletId: meta.id })}
        >
          Remove
        </Button>
      </div>
    </li>
  );
}

function ManageWallets() {
  const { wallets } = useTerminal();
  const state = useTrading();
  const [adding, setAdding] = useState(false);
  const balances = useBalancesOf(state.wallets.map((w) => w.address));

  if (state.status === 'loading') return <Skeleton height={160} />;
  if (state.status === 'unavailable')
    return (
      <ErrorState
        title="Storage blocked"
        message="This browser does not allow IndexedDB, where trading wallets are kept. Open the terminal in a regular browser tab."
      />
    );
  if (state.status === 'empty')
    return (
      <div className="grid gap-gap-lg">
        <HotWalletNote />
        <p className="text-14 text-bone-dim">
          A trading wallet is a key made in this browser and encrypted with your terminal password.
          Trades sign here with one click: no wallet pop-up. Deposit only what you trade.
        </p>
        <AddWalletForm first />
      </div>
    );

  const list = (
    <ul className="grid gap-2">
      {state.wallets.map((w) => (
        <WalletRow key={w.id} meta={w} balance={balances.get(w.address)?.of(DENOM.base) ?? null} />
      ))}
    </ul>
  );

  if (state.status === 'locked')
    return (
      <div className="grid gap-gap-lg">
        <HotWalletNote />
        <UnlockForm />
        {list}
        <EraseVault />
      </div>
    );

  return (
    <div className="grid gap-gap-lg">
      <HotWalletNote />
      <div className="flex flex-wrap items-center gap-gap">
        <Switch
          checked={state.multi}
          onChange={(v) => wallets.setMulti(v)}
          label="Multi-wallet trades"
        />
        <Select
          label="Auto-lock"
          value={String(state.autolockMin)}
          onChange={(e) => wallets.setAutolockMin(Number(e.target.value))}
          options={AUTOLOCK_CHOICES_MIN.map((m) => ({
            value: String(m),
            label: m < 60 ? `${m} min idle` : `${m / 60} h idle`,
          }))}
        />
        <Button
          size="sm"
          variant="secondary"
          icon={<Lock size={14} strokeWidth={1.5} />}
          onClick={() => wallets.lock()}
        >
          Lock now
        </Button>
      </div>
      {state.multi && (
        <p className="text-13 text-bone-dim">
          Buys split the amount across the checked wallets; sells run on each of them. Every wallet
          signs its own transaction, in parallel.
        </p>
      )}
      {list}
      {state.wallets.length < MAX_TRADING_WALLETS &&
        (adding ? (
          <AddWalletForm first={false} onDone={() => setAdding(false)} />
        ) : (
          <Button
            variant="secondary"
            icon={<Plus size={14} strokeWidth={1.5} />}
            onClick={() => setAdding(true)}
          >
            Add wallet ({state.wallets.length}/{MAX_TRADING_WALLETS})
          </Button>
        ))}
    </div>
  );
}

// ---------------------------------------------------------------- deposit / withdraw

function useMeta(walletId: string): WalletMeta | undefined {
  return useTrading().wallets.find((w) => w.id === walletId);
}

function DepositForm({ meta, onDone }: { meta: WalletMeta; onDone: () => void }) {
  const main = useWallet();
  const { refreshBalances } = useTerminal();
  const { balance } = useBalance();
  const { send } = useSendTx();
  const connectFrom = useUi((s) => s.connectFrom);
  const [input, setInput] = useState('');
  const { busy, error, run } = useBusy();
  if (!main.address)
    return (
      <div className="grid gap-gap">
        <p className="text-14 text-bone-dim">
          Deposits come from your main wallet. Connect it first.
        </p>
        <Button
          variant="primary"
          onClick={() => connectFrom({ kind: 'deposit', walletId: meta.id })}
        >
          Connect main wallet
        </Button>
      </div>
    );
  const amount = parseAmountInput(input, DENOM.exponent);
  const max = balance !== null ? BigInt(balance) - FEE_RESERVE : null;
  const from = main.address;
  return (
    <form
      className="grid gap-gap"
      onSubmit={(e) => {
        e.preventDefault();
        if (!amount || amount <= 0n) return;
        void run(async () => {
          const t = txToast.pending({ description: `Deposit to ${meta.label}` });
          try {
            const r = await send([
              msgs.bank.send({
                from,
                to: meta.address,
                amount: { denom: DENOM.base, amount: amount.toString() },
              }),
            ]);
            t.confirmed({ height: r.height ?? 0, hash: r.txHash });
            refreshBalances(meta.address);
            onDone();
          } catch (err) {
            t.failed(humanizeError(err));
            throw err;
          }
        });
      }}
    >
      <p className="text-13 text-bone-dim">
        From <AddressLabel address={from} /> to {meta.label}. Your main wallet asks to approve.
      </p>
      <AmountInput
        label="Amount"
        value={input}
        onChange={setInput}
        decimals={DENOM.exponent}
        symbol={DENOM.display}
        balance={balance}
        max={max !== null && max > 0n ? max.toString() : '0'}
      />
      <FormError>{error}</FormError>
      <Button
        type="submit"
        variant="primary"
        loading={busy}
        disabled={!amount || amount <= 0n}
        block
      >
        Deposit
      </Button>
    </form>
  );
}

function WithdrawForm({ meta, onDone }: { meta: WalletMeta; onDone: () => void }) {
  const t = useTerminal();
  const main = useWallet();
  const connectFrom = useUi((s) => s.connectFrom);
  const { portfolio } = usePortfolio(meta.address);
  const bal = useBalancesOf([meta.address]).get(meta.address);
  const [denom, setDenom] = useState<string>(DENOM.base);
  const [input, setInput] = useState('');
  const { busy, error, run } = useBusy();
  const tw = t.wallets.wallet(meta.id);
  if (!tw) return <p className="text-14 text-bone-dim">Unlock the trading wallets first.</p>;
  if (!main.address)
    return (
      <div className="grid gap-gap">
        <p className="text-14 text-bone-dim">
          Withdrawals go to your main wallet. Connect it first.
        </p>
        <Button
          variant="primary"
          onClick={() => connectFrom({ kind: 'withdraw', walletId: meta.id })}
        >
          Connect main wallet
        </Button>
      </div>
    );
  const to: Address = main.address;
  const tokens = (portfolio?.positions ?? []).filter((p) => BigInt(p.balance) > 0n);
  const pos = tokens.find((p) => `t/${p.ta}` === denom);
  const decimals = denom === DENOM.base ? DENOM.exponent : (pos?.decimals ?? 0);
  const symbol = denom === DENOM.base ? DENOM.display : (pos?.symbol ?? '');
  const held = bal?.of(denom) ?? null;
  const max = held === null ? null : denom === DENOM.base ? held - FEE_RESERVE : held;
  const amount = parseAmountInput(input, decimals);
  return (
    <form
      className="grid gap-gap"
      onSubmit={(e) => {
        e.preventDefault();
        if (!amount || amount <= 0n) return;
        void run(async () => {
          const toastH = txToast.pending({ description: `Withdraw from ${meta.label}` });
          try {
            const r = await tw.tx.send([
              msgs.bank.send({
                from: tw.address,
                to,
                amount: { denom, amount: amount.toString() },
              }),
            ]);
            toastH.confirmed({ height: r.height ?? 0, hash: r.txHash });
            t.refreshBalances(tw.address);
            onDone();
          } catch (err) {
            toastH.failed(humanizeError(err));
            throw err;
          }
        });
      }}
    >
      <p className="text-13 text-bone-dim">
        From {meta.label} to your main wallet <AddressLabel address={to} />.
      </p>
      <Select
        label="Asset"
        value={denom}
        onChange={(e) => {
          setDenom(e.target.value);
          setInput('');
        }}
        options={[
          { value: DENOM.base, label: DENOM.display },
          ...tokens.map((p) => ({ value: `t/${p.ta}`, label: p.symbol })),
        ]}
      />
      <AmountInput
        label="Amount"
        value={input}
        onChange={setInput}
        decimals={decimals}
        symbol={symbol}
        balance={held === null ? null : held.toString()}
        max={max === null ? null : (max > 0n ? max : 0n).toString()}
      />
      <FormError>{error}</FormError>
      <Button
        type="submit"
        variant="primary"
        loading={busy}
        disabled={!amount || amount <= 0n}
        block
      >
        Withdraw
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------- export / remove

function ExportForm({ meta }: { meta: WalletMeta }) {
  const { wallets } = useTerminal();
  const [password, setPassword] = useState('');
  const [ack, setAck] = useState(false);
  const [hex, setHex] = useState<string | null>(null);
  const [left, setLeft] = useState(EXPORT_VISIBLE_S);
  const { busy, error, run } = useBusy();

  useEffect(() => {
    if (!hex) return;
    setLeft(EXPORT_VISIBLE_S);
    const id = setInterval(() => {
      setLeft((s) => {
        if (s <= 1) {
          setHex(null);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [hex]);

  if (hex)
    return (
      <div className="grid gap-gap">
        <p className="text-13 text-down">
          Anyone with this key controls the wallet. Never paste it into a site, a chat or a support
          request. Hidden in {left} s.
        </p>
        <code
          className="tile block break-all p-3 font-mono text-13 text-bone"
          data-testid="exported-key"
        >
          {hex}
        </code>
        <div className="flex gap-2">
          <CopyButton value={hex} label="Copy key" toastText="Key copied" />
          <Button size="sm" variant="secondary" onClick={() => setHex(null)}>
            Hide
          </Button>
        </div>
      </div>
    );

  return (
    <form
      className="grid gap-gap"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const k = await wallets.exportKey(meta.id, password);
          setPassword('');
          setHex(k);
        });
      }}
    >
      <p className="text-13 text-bone-dim">
        Export the private key of {meta.label} to keep a backup or move it to another wallet.
      </p>
      <Input
        label="Terminal password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
      />
      <Checkbox
        checked={ack}
        onChange={setAck}
        label="I understand that anyone with this key can take its funds"
      />
      <FormError>{error}</FormError>
      <Button type="submit" variant="primary" disabled={!ack} loading={busy} block>
        Show private key
      </Button>
    </form>
  );
}

function RemoveForm({ meta, onDone }: { meta: WalletMeta; onDone: () => void }) {
  const { wallets } = useTerminal();
  const bal = useBalancesOf([meta.address]).get(meta.address);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useBusy();
  const native = bal?.of(DENOM.base) ?? null;
  return (
    <form
      className="grid gap-gap"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await wallets.remove(meta.id, password);
          toast.success(`${meta.label} removed`);
          onDone();
        });
      }}
    >
      <p className="text-13 text-bone">
        This deletes the key of {meta.label} from this browser. Without an export, whatever it holds
        is lost.
      </p>
      {native !== null && native > 0n && (
        <p className="text-13 text-wait">
          It still holds <Amount value={native} decimals={DENOM.exponent} symbol={DENOM.display} />.
          Withdraw or export first.
        </p>
      )}
      <Input
        label="Terminal password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
      />
      <FormError>{error}</FormError>
      <Button type="submit" variant="danger" loading={busy} block>
        Remove wallet
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------- dialogs

export function TradingWalletDialogs() {
  const d = useUi((s) => s.wallet);
  const openWallet = useUi((s) => s.openWallet);
  const close = useUi((s) => s.closeWallet);
  const walletId = d && d.kind !== 'manage' ? d.walletId : '';
  const meta = useMeta(walletId);
  const back = () => openWallet({ kind: 'manage' });
  // A deposit, withdrawal or removal can finish after its dialog was closed: only step back to
  // the list when that dialog is still the one on screen, never reopen a dialog the user closed.
  const doneFrom = (kind: 'deposit' | 'withdraw' | 'remove', id: string) => () => {
    const open = useUi.getState().wallet;
    if (open && open.kind === kind && open.walletId === id) back();
  };
  return (
    <>
      <Dialog
        open={d?.kind === 'manage'}
        onClose={close}
        eyebrow="Trading wallets"
        title="Trading wallets"
        size="md"
      >
        <ManageWallets />
      </Dialog>
      <Dialog
        open={d?.kind === 'deposit' && !!meta}
        onClose={back}
        title={`Deposit to ${meta?.label ?? ''}`}
        size="sm"
      >
        {meta && <DepositForm meta={meta} onDone={doneFrom('deposit', meta.id)} />}
      </Dialog>
      <Dialog
        open={d?.kind === 'withdraw' && !!meta}
        onClose={back}
        title={`Withdraw from ${meta?.label ?? ''}`}
        size="sm"
      >
        {meta && <WithdrawForm meta={meta} onDone={doneFrom('withdraw', meta.id)} />}
      </Dialog>
      <Dialog
        open={d?.kind === 'export' && !!meta}
        onClose={back}
        title={`Export ${meta?.label ?? ''}`}
        size="sm"
      >
        {meta && <ExportForm meta={meta} />}
      </Dialog>
      <Dialog
        open={d?.kind === 'remove' && !!meta}
        onClose={back}
        title={`Remove ${meta?.label ?? ''}`}
        size="sm"
      >
        {meta && <RemoveForm meta={meta} onDone={doneFrom('remove', meta.id)} />}
      </Dialog>
    </>
  );
}

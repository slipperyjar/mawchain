/**
 * Send (P08 §2.3) and Receive (§2.4). A transfer to a token address is blocked before any tx is
 * built; names and emoji addresses (02 §8.1) resolve and the final address is always shown next
 * to them.
 */
import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { ScanLine } from 'lucide-react';
import { BECH32, DENOM } from '@degen/config';
import { useBalances, useDebounced, useDegen, useName } from '@degen/react';
import {
  TLD,
  addressKind,
  feeForGas,
  formatName,
  msgs,
  parseRecipient,
  toEmojiAddress,
  withMultiplier,
} from '@degen/sdk';
import {
  Button,
  CopyButton,
  EmojiAddress,
  IconButton,
  Input,
  NotchedCard,
  Select,
  amountToInput,
  createLinks,
  parseAmountInput,
  sanitizeAmountTyping,
} from '@degen/ui';
import { TA_RECIPIENT_TEXT } from '../../risk.ts';
import { Notice, QrCode, ScreenHeader } from '../components.tsx';
import { errorText, useAccount, usePlatform, useView } from '../context.tsx';
import { FlowSteps, useTxFlow } from '../flow.tsx';
import { Num, useDenomMetas } from '../format.tsx';
import { QrScanner, parseScanned } from '../scanner.tsx';

/** Gas kept aside when sending MAX of the fee denom (a send uses ~80k; ×1.3 margin on 200k). */
export const MAX_SEND_FEE_RESERVE = BigInt(
  feeForGas(withMultiplier(200_000)).amount[0]?.amount ?? '0',
);
const MEMO_MAX = 256;

export interface SendSearch {
  to?: string;
  denom?: string;
  amount?: string;
}

type RecipientState =
  | { status: 'empty' }
  | { status: 'checking' }
  | { status: 'ta' }
  | { status: 'error'; message: string }
  | { status: 'ok'; address: string; name: string | null; emoji: boolean };

/**
 * Resolves what the user typed into a recipient (address, emoji address or name), refusing token
 * addresses.
 */
export function useRecipient(input: string): RecipientState {
  const { names } = useDegen();
  const trimmed = input.trim();
  const [debounced, pending] = useDebounced(trimmed, 300);
  const isTa = addressKind(trimmed) === 'ta';
  const query = useQuery({
    queryKey: ['wallet', 'recipient', debounced],
    queryFn: () => parseRecipient(debounced, names),
    enabled: !!debounced && addressKind(debounced) !== 'ta',
    retry: false,
    staleTime: 30_000,
  });
  if (!trimmed) return { status: 'empty' };
  if (isTa) return { status: 'ta' };
  if (pending || query.isLoading) return { status: 'checking' };
  if (query.isError) return { status: 'error', message: errorText(query.error) };
  if (!query.data) return { status: 'checking' };
  return {
    status: 'ok',
    address: query.data.address,
    name: query.data.kind === 'name' ? query.data.name : null,
    emoji: query.data.kind === 'emoji',
  };
}

export function Send() {
  const account = useAccount();
  const platform = usePlatform();
  const search = useSearch({ strict: false }) as SendSearch;
  const flow = useTxFlow();
  const [to, setTo] = useState(search.to ?? '');
  const [denom, setDenom] = useState(search.denom ?? DENOM.base);
  const [amount, setAmount] = useState(
    search.amount ? sanitizeAmountTyping(search.amount, 18) : '',
  );
  const [memo, setMemo] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const address = account?.address ?? null;
  const { balances } = useBalances(address);

  const denoms = useMemo(() => {
    const list = [DENOM.base, ...balances.map((b) => b.denom).filter((d) => d !== DENOM.base)];
    if (denom && !list.includes(denom)) list.push(denom);
    return list;
  }, [balances, denom]);
  const metas = useDenomMetas(denoms);
  const meta = metas[denoms.indexOf(denom)] ?? null;
  const balance = BigInt(balances.find((b) => b.denom === denom)?.amount ?? '0');
  const reserve = denom === DENOM.base ? MAX_SEND_FEE_RESERVE : 0n;
  const available = balance > reserve ? balance - reserve : 0n;
  const recipient = useRecipient(to);
  const parsed = meta && !meta.pending ? parseAmountInput(amount, meta.decimals) : null;

  let amountError: string | null = null;
  if (amount && meta && !meta.pending && parsed === null)
    amountError = `Use up to ${meta.decimals} decimals`;
  else if (parsed !== null && parsed <= 0n) amountError = 'Enter an amount above zero';
  else if (parsed !== null && parsed > available) {
    amountError =
      denom === DENOM.base ? 'Not enough DEGEN (some is kept for the fee)' : 'Not enough balance';
  }
  const memoError = memo.length > MEMO_MAX ? `Memo is limited to ${MEMO_MAX} characters` : null;
  const canReview =
    !!address &&
    recipient.status === 'ok' &&
    parsed !== null &&
    parsed > 0n &&
    !amountError &&
    !memoError;

  const onScan = useCallback((text: string) => {
    setScanOpen(false);
    const r = parseScanned(text);
    setTo(r.to);
    if (r.denom) setDenom(r.denom);
    if (r.amount) setAmount(sanitizeAmountTyping(r.amount, 18));
  }, []);

  if (!account) return null;

  const review = () => {
    if (!canReview || recipient.status !== 'ok' || parsed === null) return;
    void flow.prepare(
      [
        msgs.bank.send({
          from: account.address,
          to: recipient.address,
          amount: [{ denom, amount: parsed.toString() }],
        }),
      ],
      memo.trim() || undefined,
    );
  };

  return (
    <div className="wl-stack" data-testid="send">
      <ScreenHeader mark="UNIT-02" title="Send" />
      <FlowSteps flow={flow} confirmLabel="Send">
        <form
          className="wl-stack"
          onSubmit={(e) => {
            e.preventDefault();
            review();
          }}
        >
          <Input
            label="Recipient"
            placeholder={`${BECH32.accAddr}1…, anon${TLD} or an emoji address`}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            mono
            error={
              recipient.status === 'ta'
                ? TA_RECIPIENT_TEXT
                : recipient.status === 'error'
                  ? recipient.message
                  : undefined
            }
            data-testid="send-to"
            suffix={
              platform.canScanQr ? (
                <IconButton label="Scan QR code" size="sm" onClick={() => setScanOpen(true)}>
                  <ScanLine size={16} strokeWidth={1.5} />
                </IconButton>
              ) : undefined
            }
          />
          {recipient.status === 'ok' && (
            <p className="wl-resolved" data-testid="send-resolved">
              {recipient.name && (
                <span className="wl-resolved__name">{formatName(recipient.name)} → </span>
              )}
              {recipient.emoji && <span className="wl-resolved__name">Emoji address → </span>}
              <span className="dg-mono wl-break">{recipient.address}</span>
            </p>
          )}
          {recipient.status === 'ta' && (
            <Notice tone="danger" title={TA_RECIPIENT_TEXT}>
              Sending coins to a token address locks them. Ask for a wallet address that starts like
              yours.
            </Notice>
          )}
          <Select
            label="Token"
            value={denom}
            onChange={(e) => {
              setDenom(e.target.value);
              setAmount('');
            }}
            options={metas.map((m) => ({ value: m.denom, label: m.symbol }))}
            data-testid="send-denom"
          />
          <Input
            label="Amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(sanitizeAmountTyping(e.target.value, meta?.decimals ?? 18))}
            placeholder="0"
            mono
            error={amountError ?? undefined}
            aside={
              <span className="wl-muted">
                Available{' '}
                <Num
                  value={available}
                  decimals={meta?.decimals ?? 0}
                  symbol={meta?.symbol ?? null}
                />
              </span>
            }
            suffix={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!meta || meta.pending || available === 0n}
                onClick={() => meta && setAmount(amountToInput(available, meta.decimals))}
              >
                MAX
              </Button>
            }
            data-testid="send-amount"
          />
          <Input
            label="Memo (optional)"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            autoComplete="off"
            maxLength={MEMO_MAX + 1}
            error={memoError ?? undefined}
            hint="Public on chain. Never put a phrase or key here."
          />
          <Button
            type="submit"
            variant="primary"
            block
            disabled={!canReview}
            loading={flow.state.step === 'preparing'}
            data-testid="send-review"
          >
            Review
          </Button>
        </form>
      </FlowSteps>
      {platform.canScanQr && (
        <QrScanner open={scanOpen} onClose={() => setScanOpen(false)} onResult={onScan} />
      )}
    </div>
  );
}

export function Receive() {
  const account = useAccount();
  const view = useView();
  const { name } = useName(account?.address ?? null);
  const links = createLinks(view.network.env);
  if (!account) return null;
  const payLink = links.wallet.send({ to: account.address });
  return (
    <div className="wl-stack" data-testid="receive">
      <ScreenHeader mark="UNIT-03" title="Receive" />
      <NotchedCard strong>
        <div className="wl-receive">
          {name && <p className="wl-receive__name">{formatName(name)}</p>}
          <QrCode text={account.address} size={200} label="QR code of your address" />
          <p className="wl-address dg-mono" data-testid="receive-address">
            {account.address}
          </p>
          <CopyButton value={account.address} label="Copy address" size="md" />
        </div>
      </NotchedCard>
      <NotchedCard title="Emoji address">
        <p className="wl-muted">
          The same address written in emoji. Paste it into any address field of this network and it
          turns back into the address above.
        </p>
        <p className="wl-receive__emoji" data-testid="receive-emoji">
          <EmojiAddress emoji={toEmojiAddress(account.address)} />
        </p>
      </NotchedCard>
      <p className="wl-muted">
        Send only coins of this network to this address. Tokens show up in Home.
      </p>
      <NotchedCard title="Payment link">
        <p className="dg-mono wl-break wl-muted">{payLink}</p>
        <CopyButton value={payLink} label="Copy payment link" />
      </NotchedCard>
    </div>
  );
}

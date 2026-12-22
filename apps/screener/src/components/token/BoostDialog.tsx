/**
 * Boost (P12 §4, testnet mechanic): `MsgFundCommunityPool` with memo
 * `degen:app=screener;v=1;boost=<ta>` (02 §1.6). The indexer credits `boostScore` (whole DEGEN,
 * decaying to 0 over 24 h). Boosts are display only: they never touch trending, sorting or Pulse.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DENOM } from '@degen/config';
import { useSendTx, useWallet } from '@degen/react';
import { msgs } from '@degen/sdk';
import { parseAmountInput, sanitizeAmountTyping } from '@degen/sdk/amount';
import { TxError } from '@degen/sdk/errors';
import type { TokenWithStats } from '@degen/types';
import { Amount, Button, Input, Modal, SegmentedControl, cleanText, txToast } from '@degen/ui';
import { errorText } from '../../lib/errors';
import { screenerKeys } from '../../data/keys';
import { useConnectModal } from '../../shell/connect';

const PRESETS = ['10', '100', '1000'] as const;

/** Base units of the typed amount, or an error for the field. */
export function boostAmount(
  input: string,
  balance: string | null,
): { amount: string | null; error: string | null } {
  if (!input.trim()) return { amount: null, error: null };
  const v = parseAmountInput(input, DENOM.exponent);
  if (v === null || v <= 0n) return { amount: null, error: 'Enter an amount above zero' };
  if (balance !== null && v > BigInt(balance))
    return { amount: null, error: `Not enough ${DENOM.display}` };
  return { amount: v.toString(), error: null };
}

export function BoostDialog({
  token,
  open,
  onClose,
}: {
  token: TokenWithStats;
  open: boolean;
  onClose: () => void;
}) {
  const w = useWallet();
  const tx = useSendTx();
  const qc = useQueryClient();
  const showConnect = useConnectModal((m) => m.show);
  const [input, setInput] = useState<string>('100');
  const symbol = cleanText(token.symbol, 12) || '???';
  const balance = w.balance ?? null;
  const { amount, error } = boostAmount(input, balance);
  const ta = token.ta as string;

  const submit = async () => {
    if (!amount || !w.account) return;
    const t = txToast.pending({ title: `Boosting ${symbol}…` });
    try {
      const r = await tx.send(
        [
          msgs.distribution.fundCommunityPool({
            depositor: w.account.address,
            amount: [{ denom: DENOM.base, amount }],
          }),
        ],
        { memoExtras: { boost: ta } },
      );
      t.confirmed({ height: r.height ?? 0, hash: r.txHash });
      void qc.invalidateQueries({ queryKey: screenerKeys.profile(ta) });
      void qc.invalidateQueries({ queryKey: ['screener', 'boosts'] });
      onClose();
    } catch (e) {
      t.failed({ title: errorText(e), hash: e instanceof TxError ? e.txHash : null });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="Boost"
      title={`Boost ${symbol}`}
      description="Put the token in the Top boosted strip. Testnet mechanic, tokens have no value."
      dismissible={!tx.isBusy}
      footer={
        w.account ? (
          <Button
            variant="primary"
            block
            disabled={!amount}
            loading={tx.isBusy}
            onClick={() => void submit()}
          >
            Boost
          </Button>
        ) : (
          <Button variant="primary" block onClick={showConnect}>
            Connect wallet
          </Button>
        )
      }
    >
      <div className="grid gap-3">
        <SegmentedControl<string>
          label="Amount preset"
          size="sm"
          value={PRESETS.includes(input as (typeof PRESETS)[number]) ? input : ''}
          onChange={setInput}
          options={PRESETS.map((p) => ({ value: p, label: `${p} ${DENOM.display}` }))}
        />
        <Input
          label={`Amount, ${DENOM.display}`}
          inputMode="decimal"
          mono
          value={input}
          onChange={(e) => setInput(sanitizeAmountTyping(e.target.value, DENOM.exponent))}
          error={error ?? undefined}
          aside={
            balance !== null ? (
              <span className="text-12 text-bone-dim">
                Balance{' '}
                <Amount value={balance} decimals={DENOM.exponent} format={{ compact: true }} />
              </span>
            ) : undefined
          }
        />
        <ul className="m-0 grid list-none gap-1.5 p-0 text-13 text-bone-dim">
          <li>Boost score = {DENOM.display} paid, each payment fading to zero over 24 hours.</li>
          <li className="text-bone">Boosts never affect trending, sorting or Pulse.</li>
          <li>
            The {DENOM.display} goes to the community pool and cannot be refunded. The network fee
            is extra.
          </li>
        </ul>
      </div>
    </Modal>
  );
}

/**
 * P14 E2E scenarios against a running stand (`pnpm --filter @degen/bridge-stand stand:up`). They share one
 * stand and run in order: later scenarios depend on the 24 h window the earlier ones filled.
 *
 * ETH window on the stand: 0.3 ETH (lib/params.ts STAND_ETH_DAILY).
 *   1 deposit 0.1          → minted                       window 0.10
 *   2 replayed vote        → refused, supply unchanged
 *   3 withdraw 0.05        → released on anvil            window 0.15
 *   4 deposit 0.1          → minted                       window 0.25
 *     withdraw 0.1         → refused (over the window)
 *     deposit 0.2          → QUEUED (over the window)
 *     deposit 1.5          → reverted by the contract (max per tx)
 *   5 guardian pause/unpause on Degen, EVM and Solana
 *   6 attester 3 offline   → SOL deposit minted and SOL withdrawal released by attesters 1 and 2
 *   7 vault drained        → reconcile auto-pauses every side; restore and unpause
 */
import { describe, expect, it } from 'vitest';
import { msgs } from '@degen/sdk';
import { bridgeV1 } from '@degen/proto-ts';
import { USER } from '../lib/keys.ts';
import { startAttester, stopAttester } from '../lib/procs.ts';
import {
  BRIDGE_EVM,
  ETH,
  ETH_TA,
  EVM,
  SOL,
  SOL_TA,
  SOL_UNITS,
  alice,
  aliceTx,
  anvilSetBalance,
  attesterUp,
  degen,
  evmBalance,
  evmDepositNative,
  evmPause,
  evmPaused,
  evmReleased,
  evmUnpause,
  expectTxError,
  guardian,
  guardianTx,
  metric,
  operatorTx,
  poll,
  revertName,
  simulateDepositNative,
  solBalance,
  solanaDepositNative,
  solanaGuardian,
  solanaPaused,
  solanaReleased,
  waitInbound,
  withdraw,
  wrappedBalance,
  wrappedSupply,
} from './helpers.ts';

const { INBOUND_STATUS_MINTED, INBOUND_STATUS_QUEUED } = bridgeV1.InboundStatus;
const BRIDGE_CODESPACE = 'bridge';
const ERR_BRIDGE_PAUSED = 2;
const ERR_LIMIT_EXCEEDED = 3;
const ERR_NOT_ATTESTER = 6;
const ALREADY_HANDLED = [14, 15]; // ErrAlreadyProcessed, ErrDuplicateVote

let firstDeposit: { txId: string; index: number };

describe('bridge stand', () => {
  it('1. an ETH deposit on the EVM side mints wrapped ETH to the Degen recipient', async () => {
    const before = await wrappedBalance(ETH_TA);
    firstDeposit = await evmDepositNative(ETH(100));
    const r = await waitInbound(
      EVM.id,
      firstDeposit.txId,
      firstDeposit.index,
      INBOUND_STATUS_MINTED,
    );
    expect(r?.votes).toBeGreaterThanOrEqual(r?.threshold ?? 2);
    expect(await wrappedBalance(ETH_TA)).toBe(before + ETH(100));
  });

  it('2. a repeated deposit vote is ignored: no second mint', async () => {
    const supply = await wrappedSupply(ETH_TA);
    const vote = (attester: string) =>
      msgs.bridge.submitInbound({
        attester,
        chain: EVM.id,
        originTxId: firstDeposit.txId,
        eventIndex: firstDeposit.index,
        originAsset: '0x0000000000000000000000000000000000000000',
        amount: ETH(100).toString(),
        recipient: alice.address,
        depositNonce: '1',
      });
    // An attester re-submitting the minted deposit (for example after a cursor reset) is refused.
    const op = operatorTx(1);
    const replay = await expectTxError(() => op.tx.send([vote(op.address)]));
    expect(replay.codespace).toBe(BRIDGE_CODESPACE);
    expect(ALREADY_HANDLED).toContain(replay.txCode);
    // A non-attester cannot vote at all.
    const forged = await expectTxError(() => aliceTx.send([vote(alice.address)]));
    expect(forged.codespace).toBe(BRIDGE_CODESPACE);
    expect(forged.txCode).toBe(ERR_NOT_ATTESTER);
    expect(await wrappedSupply(ETH_TA)).toBe(supply);
  });

  it('3. a withdrawal burns on Degen and is released on anvil', async () => {
    const before = await evmBalance(USER.evm);
    const wrapped = await wrappedBalance(ETH_TA);
    const id = await withdraw(ETH_TA, ETH(50), EVM.id, USER.evm);
    expect(await wrappedBalance(ETH_TA)).toBe(wrapped - ETH(50));
    await poll(
      `release ${id} on ${EVM.id}`,
      () => evmReleased(id),
      (v) => v,
    );
    expect(await evmBalance(USER.evm)).toBe(before + ETH(50));
  });

  it('4. limits: the rolling window refuses withdrawals and queues deposits; the contract caps one deposit', async () => {
    const d = await evmDepositNative(ETH(100));
    await waitInbound(EVM.id, d.txId, d.index, INBOUND_STATUS_MINTED);
    const limits = await degen.getBridgeLimits(ETH_TA);
    expect(limits?.used).toBe(ETH(250).toString());

    const wrapped = await wrappedBalance(ETH_TA);
    const over = await expectTxError(() => withdraw(ETH_TA, ETH(100), EVM.id, USER.evm));
    expect(over.codespace).toBe(BRIDGE_CODESPACE);
    expect(over.txCode).toBe(ERR_LIMIT_EXCEEDED);
    expect(await wrappedBalance(ETH_TA)).toBe(wrapped);

    const queued = await evmDepositNative(ETH(200));
    await waitInbound(EVM.id, queued.txId, queued.index, INBOUND_STATUS_QUEUED);
    expect(await wrappedBalance(ETH_TA)).toBe(wrapped);
    expect(Number((await degen.getBridgeStatus()).queuedInbound)).toBeGreaterThanOrEqual(1);

    expect(await revertName(() => simulateDepositNative(ETH(1500)))).toBe('AmountOutOfRange');
  });

  it('5. the guardian pauses and unpauses every side', async () => {
    await guardianTx.send([
      msgs.bridge.pause({ guardian: guardian.address, reason: 'stand scenario' }),
    ]);
    expect((await degen.getBridgeStatus()).paused).toBe(true);
    const paused = await expectTxError(() => withdraw(ETH_TA, ETH(10), EVM.id, USER.evm));
    expect(paused.codespace).toBe(BRIDGE_CODESPACE);
    expect(paused.txCode).toBe(ERR_BRIDGE_PAUSED);
    await guardianTx.send([msgs.bridge.unpause({ guardian: guardian.address })]);
    expect((await degen.getBridgeStatus()).paused).toBe(false);

    await evmPause('stand scenario');
    expect(await evmPaused()).toBe(true);
    expect(await revertName(() => simulateDepositNative(ETH(10)))).toBe('EnforcedPause');
    await evmUnpause();
    expect(await evmPaused()).toBe(false);
    expect(await revertName(() => simulateDepositNative(ETH(10)))).toBeNull();

    await solanaGuardian('pause');
    expect(await solanaPaused()).toBe(true);
    await solanaGuardian('unpause');
    expect(await solanaPaused()).toBe(false);
  });

  it('6. with one attester offline the other two still mint and release (threshold 2 of 3)', async () => {
    stopAttester(3);
    try {
      await poll(
        'attester 3 offline',
        () => attesterUp(3),
        (up) => !up,
        60_000,
      );

      const before = await wrappedBalance(SOL_TA);
      const d = await solanaDepositNative(SOL_UNITS(500));
      const r = await waitInbound(SOL.id, d.txId, d.index, INBOUND_STATUS_MINTED, 180_000);
      expect(r?.inbound?.votes.length).toBe(2);
      expect(await wrappedBalance(SOL_TA)).toBe(before + SOL_UNITS(500));

      const lamportsBefore = await solBalance(USER.solana);
      const id = await withdraw(SOL_TA, SOL_UNITS(200), SOL.id, USER.solana);
      await poll(
        `release ${id} on ${SOL.id}`,
        () => solanaReleased(id),
        (v) => v,
        180_000,
      );
      expect(await solBalance(USER.solana)).toBe(lamportsBefore + SOL_UNITS(200));
      const out = await degen.getBridgeOutbound(id);
      expect(out?.outbound?.signatures.length).toBe(2);
    } finally {
      startAttester(3);
      await poll(
        'attester 3 back',
        () => attesterUp(3),
        (up) => up,
        180_000,
      );
    }
  });

  it('7. reconcile auto-pauses every side when the vault no longer covers the wrapped supply', async () => {
    const vault = await evmBalance(BRIDGE_EVM);
    expect(vault).toBeGreaterThanOrEqual(await wrappedSupply(ETH_TA));
    const pausesBefore = (await metric(1, 'degen_bridge_auto_pause_total', 'side="degen"')) ?? 0;

    await anvilSetBalance(BRIDGE_EVM, 0n);
    try {
      await poll(
        'Degen auto-pause',
        async () => (await degen.getBridgeStatus()).paused,
        (p) => p,
        60_000,
      );
      await poll('EVM auto-pause', evmPaused, (p) => p, 30_000);
      await poll('Solana auto-pause', solanaPaused, (p) => p, 30_000);
      expect(await metric(1, 'degen_bridge_auto_pause_total', 'side="degen"')).toBe(
        pausesBefore + 1,
      );
      expect(await metric(1, 'degen_bridge_reconcile_ok', `chain="${EVM.id}",asset="ETH"`)).toBe(0);
    } finally {
      await anvilSetBalance(BRIDGE_EVM, vault);
    }

    await poll(
      'reconcile ok after the vault is restored',
      () => metric(1, 'degen_bridge_reconcile_ok', `chain="${EVM.id}",asset="ETH"`),
      (v) => v === 1,
      60_000,
    );
    await guardianTx.send([msgs.bridge.unpause({ guardian: guardian.address })]);
    await evmUnpause();
    await solanaGuardian('unpause');
    expect((await degen.getBridgeStatus()).paused).toBe(false);
    expect(await evmPaused()).toBe(false);
    expect(await solanaPaused()).toBe(false);
  });
});

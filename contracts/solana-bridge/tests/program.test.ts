import { type Address, generateKeyPairSigner, lamports } from '@solana/kit';
import { Clock } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { solana as sol } from '@degen/bridge-kit';
import {
  DOMAIN,
  LIMITS,
  PROGRAM,
  RECIPIENT,
  account,
  attester,
  balance,
  deposit,
  exists,
  failed,
  ok,
  release,
  send,
  signRelease,
  stand,
  tokenAmount,
} from './helpers.ts';

const SOL = sol.SOLANA_NATIVE;

async function vault(mint: Address) {
  return sol.findVaultPda(PROGRAM, mint);
}

describe('degen_bridge: setup', () => {
  it('initializes the config and registers SOL and a token', async () => {
    const s = await stand();
    const c = sol.decodeConfig(account(s, await sol.findConfigPda(PROGRAM)));
    expect(c).toMatchObject({
      admin: s.admin.address,
      guardian: s.guardian.address,
      paused: false,
      threshold: 2,
      depositNonce: 0n,
      domain: DOMAIN,
      pendingAdmin: null,
    });
    expect(c.attesters).toEqual(s.attesters.map((a) => a.signer.address));
    const a = sol.decodeAsset(account(s, await sol.findAssetPda(PROGRAM, s.usdc)));
    expect(a).toMatchObject({
      mint: s.usdc,
      decimals: 6,
      enabled: true,
      maxPerTx: LIMITS.usdc.maxPerTx,
    });
    // The SOL vault holds the rent-exempt minimum so it can always pay out down to zero deposits.
    expect(balance(s, await vault(SOL))).toBe(s.svm.minimumBalanceForRentExemption(0n));
  });

  it('refuses a second initialize and a minority threshold', async () => {
    const s = await stand();
    const again = await sol.initializeIx(PROGRAM, s.admin, {
      domain: DOMAIN,
      recipientPrefix: 'maw',
      guardian: s.guardian.address,
      attesters: s.attesters.map((a) => a.signer.address),
      threshold: 2,
    });
    expect(failed(await send(s, s.admin, [again]))).toContain('already in use');
    const minority = await sol.setAttestersIx(
      PROGRAM,
      s.admin,
      s.attesters.map((a) => a.signer.address),
      1,
    );
    expect(failed(await send(s, s.admin, [minority]))).toContain('InvalidAttesterSet');
    const outsider = await sol.setAttestersIx(PROGRAM, s.user, [s.user.address], 1);
    expect(failed(await send(s, s.user, [outsider]))).toContain('NotAdmin');
  });
});

describe('degen_bridge: deposits', () => {
  it('locks SOL, writes a receipt and emits Deposited', async () => {
    const s = await stand();
    const before = balance(s, await vault(SOL));
    const meta = ok(await deposit(s, SOL, 1_000_000_000n));
    expect(balance(s, await vault(SOL)) - before).toBe(1_000_000_000n);
    const receipt = sol.decodeDepositReceipt(account(s, await sol.findDepositPda(PROGRAM, 1n)));
    expect(receipt).toMatchObject({
      nonce: 1n,
      mint: SOL,
      depositor: s.user.address,
      amount: 1_000_000_000n,
      recipient: RECIPIENT,
    });
    const events = sol.parseDepositedEvents(meta.logs(), PROGRAM);
    expect(events).toEqual([
      {
        nonce: 1n,
        mint: SOL,
        depositor: s.user.address,
        recipient: RECIPIENT,
        amount: 1_000_000_000n,
      },
    ]);
  });

  it('locks tokens and numbers deposits in order', async () => {
    const s = await stand();
    ok(await deposit(s, SOL, LIMITS.sol.minAmount));
    ok(await deposit(s, s.usdc, 25_000_000n));
    expect(tokenAmount(s, await vault(s.usdc))).toBe(25_000_000n);
    const r = sol.decodeDepositReceipt(account(s, await sol.findDepositPda(PROGRAM, 2n)));
    expect(r).toMatchObject({ nonce: 2n, mint: s.usdc, amount: 25_000_000n });
  });

  it('refuses amounts outside the limits and foreign recipients', async () => {
    const s = await stand();
    expect(failed(await deposit(s, SOL, LIMITS.sol.minAmount - 1n))).toContain('AmountOutOfRange');
    expect(failed(await deposit(s, s.usdc, LIMITS.usdc.maxPerTx + 1n))).toContain(
      'AmountOutOfRange',
    );
    expect(
      failed(
        await deposit(s, SOL, LIMITS.sol.minAmount, 'maw1vewsdxxmeraett7ztsaym88jsrv85kzm97r32q'),
      ),
    ).toContain('InvalidRecipient');
    expect(
      failed(
        await deposit(
          s,
          SOL,
          LIMITS.sol.minAmount,
          'maw183rfa8tvtp6ax7jr7dfaf7ywv870sykxdmhrg46xtfqtpkjp20sqlh74a9',
        ),
      ),
    ).toContain('InvalidRecipient');
  });

  it('refuses a disabled asset', async () => {
    const s = await stand();
    ok(
      await send(s, s.admin, [
        await sol.updateAssetIx(PROGRAM, s.admin, s.usdc, { ...LIMITS.usdc, enabled: false }),
      ]),
    );
    expect(failed(await deposit(s, s.usdc, LIMITS.usdc.minAmount))).toContain('AssetDisabled');
  });
});

describe('degen_bridge: releases', () => {
  it('pays SOL with 2 of 3 signatures, once', async () => {
    const s = await stand();
    ok(await deposit(s, SOL, 5_000_000_000n));
    const payee = (await generateKeyPairSigner()).address;
    s.svm.airdrop(payee, lamports(1_000_000n));
    const r = { outboundId: 7n, mint: SOL, recipient: payee, amount: 2_000_000_000n };
    ok(await release(s, r, [s.attesters[2]!, s.attesters[0]!]));
    expect(balance(s, payee)).toBe(1_000_000n + 2_000_000_000n);
    const rel = sol.decodeReleased(account(s, await sol.findReleasedPda(PROGRAM, 7n)));
    expect(rel).toMatchObject({ outboundId: 7n, recipient: payee, amount: 2_000_000_000n });
    // Replay: the Released PDA already exists.
    expect(failed(await release(s, r))).toContain('already in use');
  });

  it('pays tokens into the recipient ATA, creating it', async () => {
    const s = await stand();
    ok(await deposit(s, s.usdc, 100_000_000n));
    const payee = (await generateKeyPairSigner()).address;
    ok(
      await release(
        s,
        { outboundId: 1n, mint: s.usdc, recipient: payee, amount: 60_000_000n },
        s.attesters,
      ),
    );
    expect(tokenAmount(s, await sol.findAta(payee, s.usdc))).toBe(60_000_000n);
    expect(tokenAmount(s, await vault(s.usdc))).toBe(40_000_000n);
  });

  it('refuses too few, foreign, duplicate and mismatched signatures', async () => {
    const s = await stand();
    ok(await deposit(s, SOL, 5_000_000_000n));
    const payee = (await generateKeyPairSigner()).address;
    const r = { outboundId: 9n, mint: SOL, recipient: payee, amount: 1_000_000_000n };
    expect(failed(await release(s, r, [s.attesters[0]!]))).toContain('NotEnoughSignatures');
    expect(failed(await release(s, r, [s.attesters[0]!, await attester(99)]))).toContain(
      'NotAttester',
    );
    expect(failed(await release(s, r, [s.attesters[0]!, s.attesters[0]!]))).toContain(
      'DuplicateSigner',
    );
    expect(
      failed(await release(s, r, undefined, { signAs: { ...r, amount: r.amount + 1n } })),
    ).toContain('WrongMessage');
    expect(failed(await release(s, r, undefined, { signAs: { ...r, outboundId: 10n } }))).toContain(
      'WrongMessage',
    );
    expect(exists(s, await sol.findReleasedPda(PROGRAM, 9n))).toBe(false);
  });

  it('refuses a release without the Ed25519 instruction or with a forged signature', async () => {
    const s = await stand();
    ok(await deposit(s, SOL, 5_000_000_000n));
    const payee = (await generateKeyPairSigner()).address;
    const full = {
      programId: PROGRAM,
      outboundId: 3n,
      mint: SOL,
      recipient: payee,
      amount: 1_000_000_000n,
    };
    const msg = sol.solanaReleaseMessage(DOMAIN, full);
    const good = s.attesters.slice(0, 2).map((a) => signRelease(a, msg));
    const [verify, rel] = await sol.releaseInstructions(DOMAIN, s.relayer, full, good);
    expect(failed(await send(s, s.relayer, [rel!]))).toContain('MissingSignatures');
    // A forged signature: the precompile rejects the transaction before the program runs.
    const forged = good.map((g, i) =>
      i === 1 ? { ...g, signature: g.signature.map((b) => b ^ 1) } : g,
    );
    failed(await send(s, s.relayer, [sol.ed25519Instruction(forged, msg), rel!]));
    expect(exists(s, await sol.findReleasedPda(PROGRAM, 3n))).toBe(false);
    ok(await send(s, s.relayer, [verify!, rel!]));
  });

  it('enforces the daily release window', async () => {
    const s = await stand();
    for (let i = 0; i < 3; i++) ok(await deposit(s, s.usdc, LIMITS.usdc.maxPerTx));
    const payee = (await generateKeyPairSigner()).address;
    const r = (id: bigint) => ({
      outboundId: id,
      mint: s.usdc,
      recipient: payee,
      amount: LIMITS.usdc.maxPerTx,
    });
    ok(await release(s, r(1n)));
    ok(await release(s, r(2n)));
    expect(failed(await release(s, r(3n)))).toContain('DailyLimitExceeded');
    const c = s.svm.getClock();
    s.svm.setClock(
      new Clock(
        c.slot + 1n,
        c.epochStartTimestamp,
        c.epoch,
        c.leaderScheduleEpoch,
        c.unixTimestamp + 86_400n,
      ),
    );
    ok(await release(s, r(3n)));
    expect(tokenAmount(s, await sol.findAta(payee, s.usdc))).toBe(3n * LIMITS.usdc.maxPerTx);
  });

  it('a disabled asset still releases', async () => {
    const s = await stand();
    ok(await deposit(s, SOL, 1_000_000_000n));
    ok(
      await send(s, s.admin, [
        await sol.updateAssetIx(PROGRAM, s.admin, SOL, { ...LIMITS.sol, enabled: false }),
      ]),
    );
    const payee = (await generateKeyPairSigner()).address;
    ok(await release(s, { outboundId: 1n, mint: SOL, recipient: payee, amount: 500_000_000n }));
  });

  it('honours attester rotation', async () => {
    const s = await stand();
    ok(await deposit(s, SOL, 1_000_000_000n));
    const fresh = await attester(42);
    const set = [
      s.attesters[0]!.signer.address,
      s.attesters[1]!.signer.address,
      fresh.signer.address,
    ];
    ok(await send(s, s.admin, [await sol.setAttestersIx(PROGRAM, s.admin, set, 2)]));
    const payee = (await generateKeyPairSigner()).address;
    const r = { outboundId: 5n, mint: SOL, recipient: payee, amount: 100_000_000n };
    expect(failed(await release(s, r, [s.attesters[2]!, s.attesters[0]!]))).toContain(
      'NotAttester',
    );
    ok(await release(s, r, [fresh, s.attesters[0]!]));
  });
});

describe('degen_bridge: pause', () => {
  it('stops deposits and releases; only the guardian unpauses', async () => {
    const s = await stand();
    ok(await deposit(s, SOL, 1_000_000_000n));
    expect(failed(await send(s, s.user, [await sol.pauseIx(PROGRAM, s.user, 'no')]))).toContain(
      'NotGuardian',
    );
    ok(await send(s, s.guardian, [await sol.pauseIx(PROGRAM, s.guardian, 'supply mismatch')]));
    expect(sol.decodeConfig(account(s, await sol.findConfigPda(PROGRAM))).paused).toBe(true);
    expect(failed(await deposit(s, SOL, 1_000_000_000n))).toContain('Paused');
    const payee = (await generateKeyPairSigner()).address;
    const r = { outboundId: 1n, mint: SOL, recipient: payee, amount: 100_000_000n };
    expect(failed(await release(s, r))).toContain('Paused');
    expect(failed(await send(s, s.admin, [await sol.unpauseIx(PROGRAM, s.admin)]))).toContain(
      'NotGuardian',
    );
    ok(await send(s, s.guardian, [await sol.unpauseIx(PROGRAM, s.guardian)]));
    ok(await release(s, r));
    // The admin may pause too (incident response without the guardian key).
    ok(await send(s, s.admin, [await sol.pauseIx(PROGRAM, s.admin, 'admin stop')]));
    expect(
      failed(await send(s, s.admin, [await sol.pauseIx(PROGRAM, s.admin, 'x'.repeat(257))])),
    ).toMatch(/ReasonTooLong|Paused/);
  });
});

describe('degen_bridge: property', () => {
  it('vault balance always equals deposits minus releases; no id pays twice', async () => {
    const s = await stand();
    let seed = 0x5eedn;
    const rand = (n: bigint) => {
      seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xffff_ffff_ffff_ffffn;
      return (seed >> 11n) % n;
    };
    const payee = (await generateKeyPairSigner()).address;
    let locked = 0n;
    let id = 1n;
    const used = new Set<bigint>();
    for (let step = 0; step < 40; step++) {
      const op = rand(3n);
      if (op === 0n || locked < LIMITS.usdc.minAmount) {
        const amt = LIMITS.usdc.minAmount + rand(LIMITS.usdc.maxPerTx - LIMITS.usdc.minAmount);
        ok(await deposit(s, s.usdc, amt));
        locked += amt;
      } else if (op === 1n) {
        const amt = 1n + rand(locked < LIMITS.usdc.maxPerTx ? locked : LIMITS.usdc.maxPerTx);
        const res = await release(s, {
          outboundId: id,
          mint: s.usdc,
          recipient: payee,
          amount: amt,
        });
        if (!('err' in res)) {
          locked -= amt;
          used.add(id);
          id++;
        } else {
          expect(failed(res)).toContain('DailyLimitExceeded');
        }
      } else if (used.size > 0) {
        const again = [...used][Number(rand(BigInt(used.size)))]!;
        failed(await release(s, { outboundId: again, mint: s.usdc, recipient: payee, amount: 1n }));
      }
      expect(tokenAmount(s, await vault(s.usdc))).toBe(locked);
    }
  });
});

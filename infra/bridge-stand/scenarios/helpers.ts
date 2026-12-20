/**
 * Clients and polling helpers of the bridge scenarios. Every key is a TEST ONLY key of lib/keys.ts.
 */
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  getAddress,
  http,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { address, createSolanaRpc, type Address as SolAddress } from '@solana/kit';
import { evm as evmKit, solana as sol } from '@degen/bridge-kit';
import { DegenClient, LocalSigner, TxError, TxManager, msgs } from '@degen/sdk';
import { bridgeTA, denomFromTA } from '@degen/sdk/ta';
import { bridgeV1 } from '@degen/proto-ts';
import { ALICE_MNEMONIC, ATTESTERS, GUARDIAN, USER } from '../lib/keys.ts';
import { evmChain, sendSolana, signerOf, solanaChain } from '../lib/setup.ts';
import { hostEndpoints } from '../lib/stand-env.ts';

export const ep = hostEndpoints();
export const EVM = evmChain();
export const SOL = solanaChain();
export const BRIDGE_EVM = getAddress(EVM.bridgeAddress as string);
export const PROGRAM: SolAddress = address(SOL.bridgeAddress as string);

export const ETH_TA = bridgeTA(EVM.id, evmKit.EVM_NATIVE);
export const SOL_TA = bridgeTA(SOL.id, sol.SOLANA_NATIVE);

export const ETH = (milli: number): bigint => BigInt(milli) * 10n ** 15n;
export const SOL_UNITS = (milli: number): bigint => BigInt(milli) * 10n ** 6n;

// ------------------------------------------------------------------------------------------------ Degen

export const degen = new DegenClient({ network: ep.degenNetwork });
export const alice = LocalSigner.fromMnemonic(ALICE_MNEMONIC);
export const guardian = LocalSigner.fromMnemonic(GUARDIAN.mnemonic);
export const aliceTx = new TxManager({
  client: degen,
  signer: alice,
  appId: 'bridge',
  pollIntervalMs: 250,
});
export const guardianTx = new TxManager({
  client: degen,
  signer: guardian,
  appId: 'bridge',
  pollIntervalMs: 250,
});

/** TxManager of attester `index`'s Degen operator key. */
export function operatorTx(index: number): { address: string; tx: TxManager } {
  const a = ATTESTERS.find((x) => x.index === index);
  if (!a) throw new Error(`no attester ${index}`);
  const signer = LocalSigner.fromMnemonic(a.mnemonic);
  return {
    address: signer.address,
    tx: new TxManager({ client: degen, signer, appId: 'bridge', pollIntervalMs: 250 }),
  };
}

export async function wrappedBalance(ta: string, who = alice.address): Promise<bigint> {
  return BigInt(await degen.getBalance(who, denomFromTA(ta)));
}

export async function wrappedSupply(ta: string): Promise<bigint> {
  const l = await degen.getBridgeLimits(ta);
  return BigInt(l?.supply ?? '0');
}

/** Polls `read` until `ok` accepts its value; the last value is in the timeout error. */
export async function poll<T>(
  label: string,
  read: () => Promise<T>,
  ok: (v: T) => boolean,
  timeoutMs = 120_000,
  everyMs = 1_000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  let last: T | undefined;
  let lastErr = '';
  while (Date.now() < until) {
    try {
      last = await read();
      if (ok(last)) return last;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, everyMs));
  }
  const shown = JSON.stringify(last, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  throw new Error(
    `timed out waiting for ${label} (last: ${shown ?? 'none'}${lastErr ? `, error: ${lastErr}` : ''})`,
  );
}

export function waitInbound(
  chain: string,
  txId: string,
  index: number,
  status: bridgeV1.InboundStatus,
  timeoutMs = 120_000,
): Promise<bridgeV1.QueryInboundResponse | null> {
  return poll(
    `inbound ${chain}/${txId}/${index} → ${bridgeV1.inboundStatusToJSON(status)}`,
    () => degen.getBridgeInbound(chain, txId, index),
    (r) => r?.inbound?.status === status,
    timeoutMs,
  );
}

/** Burns `amount` of `ta` from alice towards `destChain`; returns the outbound id. */
export async function withdraw(
  ta: string,
  amount: bigint,
  destChain: string,
  destAddress: string,
): Promise<bigint> {
  const r = await aliceTx.send([
    msgs.bridge.out({
      sender: alice.address,
      ta,
      amount: amount.toString(),
      destChain,
      destAddress,
    }),
  ]);
  const tx = await poll(
    `tx ${r.txHash}`,
    () => degen.getTx(r.txHash),
    (t) => t !== null,
    30_000,
  );
  const ev = tx?.events.find((e) => e.type === 'degen.bridge.v1.EventOutboundRequested');
  const raw = ev?.attributes.find((a) => a.key === 'outbound_id')?.value.replace(/^"|"$/g, '');
  if (!raw || !/^\d+$/.test(raw)) throw new Error(`no outbound_id in ${r.txHash}`);
  return BigInt(raw);
}

/** Runs a Degen tx that must fail; returns the TxError. */
export async function expectTxError(run: () => Promise<unknown>): Promise<TxError> {
  try {
    await run();
  } catch (e) {
    if (e instanceof TxError) return e;
    throw e;
  }
  throw new Error('the transaction succeeded but was expected to fail');
}

// ------------------------------------------------------------------------------------------------ EVM

export const evmViemChain = defineChain({
  id: EVM.evmChainId as number,
  name: EVM.name,
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [ep.evmRpc] } },
});
export const evmPub = createPublicClient({ chain: evmViemChain, transport: http(ep.evmRpc) });
const userEvm = createWalletClient({
  account: privateKeyToAccount(USER.evmKey),
  chain: evmViemChain,
  transport: http(ep.evmRpc),
});
const guardianEvm = createWalletClient({
  account: privateKeyToAccount(GUARDIAN.evmKey),
  chain: evmViemChain,
  transport: http(ep.evmRpc),
});
const abi = evmKit.degenBridgeAbi;

/** depositNative from the stand user to `recipient`: the inbound key (tx hash, block log index). */
export async function evmDepositNative(
  amount: bigint,
  recipient = alice.address,
): Promise<{ txId: Hex; index: number }> {
  const { request } = await evmPub.simulateContract({
    account: userEvm.account,
    address: BRIDGE_EVM,
    abi,
    functionName: 'depositNative',
    args: [recipient],
    value: amount,
  });
  const hash = await userEvm.writeContract(request);
  const receipt = await evmPub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`deposit ${hash} reverted`);
  const dep = receipt.logs.map(evmKit.parseDepositLog).find((d) => d !== null);
  if (!dep) throw new Error(`no Deposit log in ${hash}`);
  return { txId: hash.toLowerCase() as Hex, index: dep.logIndex };
}

/** The custom error name of a reverted simulation, or null when `run` succeeds. */
export async function revertName(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (e) {
    if (e instanceof BaseError) {
      const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
      if (r instanceof ContractFunctionRevertedError)
        return r.data?.errorName ?? r.reason ?? 'reverted';
    }
    throw e;
  }
}

export const simulateDepositNative = (amount: bigint) =>
  evmPub.simulateContract({
    account: userEvm.account,
    address: BRIDGE_EVM,
    abi,
    functionName: 'depositNative',
    args: [alice.address],
    value: amount,
  });

export const evmReleased = (id: bigint) =>
  evmPub.readContract({ address: BRIDGE_EVM, abi, functionName: 'released', args: [id] });

export const evmPaused = () =>
  evmPub.readContract({ address: BRIDGE_EVM, abi, functionName: 'paused' });

async function guardianEvmCall(functionName: 'pause' | 'unpause', reason?: string): Promise<void> {
  const hash =
    functionName === 'pause'
      ? await guardianEvm.writeContract(
          (
            await evmPub.simulateContract({
              account: guardianEvm.account,
              address: BRIDGE_EVM,
              abi,
              functionName: 'pause',
              args: [reason ?? 'stand scenario'],
            })
          ).request,
        )
      : await guardianEvm.writeContract(
          (
            await evmPub.simulateContract({
              account: guardianEvm.account,
              address: BRIDGE_EVM,
              abi,
              functionName: 'unpause',
            })
          ).request,
        );
  const receipt = await evmPub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${functionName} ${hash} reverted`);
}

export const evmPause = (reason: string) => guardianEvmCall('pause', reason);
export const evmUnpause = () => guardianEvmCall('unpause');

export async function evmBalance(who: Address = USER.evm): Promise<bigint> {
  return evmPub.getBalance({ address: who });
}

export async function anvilSetBalance(who: Address, wei: bigint): Promise<void> {
  await evmPub.request({
    method: 'anvil_setBalance' as never,
    params: [who, `0x${wei.toString(16)}`] as never,
  });
}

// ------------------------------------------------------------------------------------------------ Solana

export const solRpc = createSolanaRpc(ep.solanaRpc);

async function solanaConfig(): Promise<sol.BridgeConfigAccount> {
  const pda = await sol.findConfigPda(PROGRAM);
  const info = await solRpc
    .getAccountInfo(pda, { encoding: 'base64', commitment: 'confirmed' })
    .send();
  if (!info.value) throw new Error('bridge config account is missing');
  return sol.decodeConfig(Uint8Array.from(Buffer.from(info.value.data[0], 'base64')));
}

/** deposit_native from the stand user: the inbound key (signature, event index 0). */
export async function solanaDepositNative(
  amount: bigint,
  recipient = alice.address,
): Promise<{ txId: string; index: number }> {
  const user = await signerOf(USER.solanaSeed);
  const cfg = await solanaConfig();
  const ix = await sol.depositIx(PROGRAM, user, {
    mint: sol.SOLANA_NATIVE,
    amount,
    recipient,
    nextNonce: cfg.depositNonce + 1n,
  });
  const sig = await sendSolana(solRpc, user, [ix]);
  return { txId: sig, index: 0 };
}

export async function solanaReleased(id: bigint): Promise<boolean> {
  const pda = await sol.findReleasedPda(PROGRAM, id);
  const info = await solRpc
    .getAccountInfo(pda, { encoding: 'base64', commitment: 'confirmed' })
    .send();
  return info.value !== null;
}

export async function solanaPaused(): Promise<boolean> {
  return (await solanaConfig()).paused;
}

export async function solanaGuardian(
  action: 'pause' | 'unpause',
  reason = 'stand scenario',
): Promise<void> {
  const g = await signerOf(GUARDIAN.solanaSeed);
  const ix =
    action === 'pause' ? await sol.pauseIx(PROGRAM, g, reason) : await sol.unpauseIx(PROGRAM, g);
  await sendSolana(solRpc, g, [ix]);
}

export async function solBalance(who: string = USER.solana): Promise<bigint> {
  return (await solRpc.getBalance(address(who), { commitment: 'confirmed' }).send()).value;
}

// ------------------------------------------------------------------------------------------------ attesters

/** One sample of an attester's Prometheus text, matched by name and label substring. */
export async function metric(attester: number, name: string, labels = ''): Promise<number | null> {
  const res = await fetch(ep.metrics[attester - 1] as string, {
    signal: AbortSignal.timeout(3_000),
  });
  const text = await res.text();
  for (const line of text.split('\n')) {
    if (!line.startsWith(name)) continue;
    const m = /^([a-z_]+)(\{[^}]*\})?\s+(\S+)$/.exec(line);
    if (!m || m[1] !== name || !(m[2] ?? '').includes(labels)) continue;
    return Number(m[3]);
  }
  return null;
}

export async function attesterUp(attester: number): Promise<boolean> {
  try {
    await metric(attester, 'degen_bridge_cursor');
    return true;
  } catch {
    return false;
  }
}

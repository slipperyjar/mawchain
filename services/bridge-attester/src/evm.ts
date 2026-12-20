/**
 * EVM side through viem: `Deposit` logs of DegenBridge after `confirmations` blocks, release payloads and
 * signatures (EIP-191 over the digest, low-s, v 27/28), relayed `release` calls and vault balances.
 */
import { evm } from '@degen/bridge-kit';
import {
  type Address,
  type Hex,
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  erc20Abi,
  getAddress,
  hexToBytes,
  http,
  bytesToHex,
  recoverAddress,
} from 'viem';
import { privateKeyToAccount, sign } from 'viem/accounts';
import type { ChainEndpoint } from './env.ts';
import type { ExternalChain, ExternalDeposit, ReleaseOrder } from './ports.ts';

const DEPOSIT_EVENT = (() => {
  const e = evm.degenBridgeAbi.find((x) => x.type === 'event' && x.name === 'Deposit');
  if (!e || e.type !== 'event') throw new Error('DegenBridge ABI has no Deposit event');
  return e;
})();

export interface EvmKeys {
  domain: string;
  signerKey: Hex | null;
  relayerKey: Hex | null;
  guardianKey: Hex | null;
  logRange: bigint;
}

/** Revert error name of a failed contract call, if the node returned one. */
export function revertName(e: unknown): string | null {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? null;
  }
  return null;
}

export function createEvmChain(c: ChainEndpoint, keys: EvmKeys): ExternalChain {
  const evmChainId = c.evmChainId;
  if (evmChainId === undefined) throw new Error(`${c.id}: evmChainId missing`);
  const chain = defineChain({
    id: evmChainId,
    name: c.name,
    nativeCurrency: { name: c.nativeSymbol, symbol: c.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: [c.rpc] } },
  });
  const transport = http(c.rpc, { timeout: 15_000, retryCount: 2 });
  const pub = createPublicClient({ chain, transport });
  const bridge = getAddress(c.bridgeAddress);
  const signer = keys.signerKey ? privateKeyToAccount(keys.signerKey) : null;
  const wallet = (key: Hex | null) =>
    key ? createWalletClient({ chain, transport, account: privateKeyToAccount(key) }) : null;
  const relayer = wallet(keys.relayerKey);
  const guardian = wallet(keys.guardianKey);
  const toRelease = (o: ReleaseOrder): evm.EvmRelease => ({
    chainId: BigInt(evmChainId),
    bridge,
    outboundId: o.id,
    token: getAddress(o.asset),
    recipient: getAddress(o.recipient),
    amount: o.amount,
  });

  return {
    id: c.id,
    kind: 'evm',
    signer: signer?.address ?? null,

    async scan(cursor) {
      const head = await pub.getBlockNumber();
      const safe = head - BigInt(c.confirmations);
      const from = cursor !== null ? BigInt(cursor) + 1n : (c.startBlock ?? safe);
      if (cursor === null && c.startBlock === null) {
        // First start without BRIDGE_START_BLOCK_*: begin at the current safe head (logged by main).
        return { deposits: [], next: (safe < 0n ? 0n : safe).toString(), lag: 0 };
      }
      if (from > safe) return { deposits: [], next: cursor ?? (from - 1n).toString(), lag: 0 };
      const to = from + keys.logRange - 1n < safe ? from + keys.logRange - 1n : safe;
      const logs = await pub.getLogs({
        address: bridge,
        event: DEPOSIT_EVENT,
        fromBlock: from,
        toBlock: to,
      });
      const deposits: ExternalDeposit[] = [];
      for (const log of logs) {
        const d = evm.parseDepositLog(log);
        if (!d) continue;
        deposits.push({
          chain: c.id,
          originTxId: d.txHash.toLowerCase(),
          eventIndex: d.logIndex,
          originAsset: d.token,
          amount: d.amount,
          recipient: d.recipient,
          nonce: d.nonce,
        });
      }
      deposits.sort((a, b) => (a.nonce < b.nonce ? -1 : a.nonce > b.nonce ? 1 : 0));
      return { deposits, next: to.toString(), lag: Number(safe - to) };
    },

    releasePayload(o) {
      return hexToBytes(evm.evmReleaseDigest(keys.domain, toRelease(o)));
    },

    async sign(payload) {
      if (!keys.signerKey) throw new Error(`${c.id}: no ATTESTER_EVM_KEY`);
      const hash = evm.evmEthSignedHash(bytesToHex(payload));
      return hexToBytes(await sign({ hash, privateKey: keys.signerKey, to: 'hex' }));
    },

    async isReleased(id) {
      return pub.readContract({
        address: bridge,
        abi: evm.degenBridgeAbi,
        functionName: 'released',
        args: [id],
      });
    },

    async release(o, signatures) {
      if (!relayer) throw new Error(`${c.id}: no RELAYER_EVM_KEY`);
      const r = toRelease(o);
      const threshold = await pub.readContract({
        address: bridge,
        abi: evm.degenBridgeAbi,
        functionName: 'threshold',
      });
      const ethHash = evm.evmEthSignedHash(evm.evmReleaseDigest(keys.domain, r));
      // Only signatures of the contract's current attesters, one per signer, at most `threshold` of them.
      const chosen: Hex[] = [];
      const seen = new Set<string>();
      for (const s of signatures) {
        if (BigInt(chosen.length) >= threshold) break;
        const sig = bytesToHex(s.signature);
        let who: Address;
        try {
          who = await recoverAddress({ hash: ethHash, signature: sig });
        } catch {
          continue;
        }
        if (seen.has(who)) continue;
        const ok = await pub.readContract({
          address: bridge,
          abi: evm.degenBridgeAbi,
          functionName: 'isAttester',
          args: [who],
        });
        if (!ok) continue;
        seen.add(who);
        chosen.push(sig);
      }
      const { request } = await pub.simulateContract({
        account: relayer.account,
        address: bridge,
        abi: evm.degenBridgeAbi,
        functionName: 'release',
        args: [r.outboundId, r.token, r.recipient, r.amount, chosen],
      });
      const hash = await relayer.writeContract(request);
      const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error(`release ${o.id} reverted in ${hash}`);
      return hash;
    },

    async locked(asset) {
      const a = getAddress(asset);
      if (a === evm.EVM_NATIVE) return pub.getBalance({ address: bridge });
      return pub.readContract({
        address: a,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [bridge],
      });
    },

    async paused() {
      return pub.readContract({ address: bridge, abi: evm.degenBridgeAbi, functionName: 'paused' });
    },

    async gasBalance() {
      if (!relayer) return null;
      const wallet = relayer.account.address;
      return { wallet, balance: await pub.getBalance({ address: wallet }) };
    },

    async pause(reason) {
      if (!guardian) throw new Error(`${c.id}: no GUARDIAN_EVM_KEY`);
      const { request } = await pub.simulateContract({
        account: guardian.account,
        address: bridge,
        abi: evm.degenBridgeAbi,
        functionName: 'pause',
        args: [reason],
      });
      const hash = await guardian.writeContract(request);
      await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
      return hash;
    },
  };
}

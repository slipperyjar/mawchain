/**
 * EVM side of the app: wallet discovery over EIP-6963 (any compatible wallet; the picker shows
 * the name a wallet announces about itself, cleaned, and never a logo), viem clients for the
 * configured network, deposits into DegenBridge and release checks.
 */
import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  erc20Abi,
  getAddress,
  http,
  numberToHex,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
} from 'viem';
import type { BridgeChain } from '@degen/config';
import { cleanText } from '@degen/sdk/core';
import { degenBridgeAbi, parseDepositLog } from '@degen/bridge-kit/evm';
import type { AssetInfo } from './networks.ts';

export interface Eip1193Provider {
  request(args: { method: string; params?: readonly unknown[] | object }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

export interface EvmWallet {
  /** EIP-6963 uuid, or `injected` for a legacy `window.ethereum` */
  id: string;
  /** self-announced name, cleaned and capped */
  name: string;
  provider: Eip1193Provider;
}

interface AnnounceDetail {
  info?: { uuid?: unknown; name?: unknown; rdns?: unknown };
  provider?: Eip1193Provider;
}

type Listener = () => void;

/** EIP-6963 discovery: collects announced providers, plus a legacy injected one if nothing announces. */
export class EvmDiscovery {
  private wallets: EvmWallet[] = [];
  private listeners = new Set<Listener>();
  private started = false;

  constructor(private readonly win: Window & { ethereum?: Eip1193Provider }) {}

  list = (): EvmWallet[] => this.wallets;

  subscribe = (l: Listener): (() => void) => {
    this.start();
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  start(): void {
    if (this.started) return;
    this.started = true;
    this.win.addEventListener('eip6963:announceProvider', ((e: CustomEvent<AnnounceDetail>) =>
      this.add(e.detail)) as EventListener);
    this.win.dispatchEvent(new Event('eip6963:requestProvider'));
    const legacy = this.win.ethereum;
    if (legacy && typeof legacy.request === 'function') {
      // Announcing wallets answer synchronously; a provider they already listed is not repeated.
      if (!this.wallets.some((w) => w.provider === legacy))
        this.push({ id: 'injected', name: 'Browser wallet', provider: legacy });
    }
  }

  private add(d: AnnounceDetail | undefined): void {
    const p = d?.provider;
    const uuid = typeof d?.info?.uuid === 'string' ? d.info.uuid : '';
    if (!p || typeof p.request !== 'function' || !uuid) return;
    const name =
      cleanText(typeof d?.info?.name === 'string' ? d.info.name : '', 32) || 'EVM wallet';
    // A late announcement of the legacy provider replaces its generic entry.
    this.wallets = this.wallets.filter((w) => w.id !== uuid && w.provider !== p);
    this.push({ id: uuid.slice(0, 64), name, provider: p });
  }

  private push(w: EvmWallet): void {
    this.wallets = [...this.wallets, w];
    for (const l of this.listeners) l();
  }
}

const chains = new Map<number, Chain>();

/** viem chain of a configured EVM network. */
export function viemChain(c: BridgeChain): Chain {
  if (c.kind !== 'evm' || !c.evmChainId) throw new Error(`${c.id} is not an EVM network`);
  let chain = chains.get(c.evmChainId);
  if (!chain) {
    chain = defineChain({
      id: c.evmChainId,
      name: c.name,
      nativeCurrency: { name: c.nativeSymbol, symbol: c.nativeSymbol, decimals: 18 },
      rpcUrls: { default: { http: [c.rpc] } },
      ...(c.explorerAddress
        ? {
            blockExplorers: {
              default: {
                name: 'Explorer',
                url: new URL(c.explorerAddress.replace('{address}', '')).origin,
              },
            },
          }
        : {}),
      testnet: true,
    });
    chains.set(c.evmChainId, chain);
  }
  return chain;
}

const publics = new Map<string, PublicClient>();

/** Read client over the network's public RPC from config. */
export function evmPublic(c: BridgeChain): PublicClient {
  let p = publics.get(c.id);
  if (!p) {
    p = createPublicClient({ chain: viemChain(c), transport: http(c.rpc) }) as PublicClient;
    publics.set(c.id, p);
  }
  return p;
}

function bridgeOf(c: BridgeChain): Address {
  if (!c.bridgeAddress) throw new Error(`The bridge contract on ${c.name} is not deployed yet`);
  return getAddress(c.bridgeAddress);
}

export async function evmConnect(w: EvmWallet): Promise<Address> {
  const accounts = (await w.provider.request({ method: 'eth_requestAccounts' })) as unknown;
  const first = Array.isArray(accounts) ? accounts[0] : null;
  if (typeof first !== 'string') throw new Error('The wallet returned no account');
  return getAddress(first);
}

/** The account the wallet exposes without a prompt, or null (reconnect on reload). */
export async function evmAccount(w: EvmWallet): Promise<Address | null> {
  const accounts = (await w.provider.request({ method: 'eth_accounts' })) as unknown;
  const first = Array.isArray(accounts) ? accounts[0] : null;
  return typeof first === 'string' ? getAddress(first) : null;
}

/** Switches the wallet to the network, adding it first when the wallet does not know it. */
export async function evmEnsureChain(w: EvmWallet, c: BridgeChain): Promise<void> {
  const chain = viemChain(c);
  const want = numberToHex(chain.id);
  const current = String(await w.provider.request({ method: 'eth_chainId' })).toLowerCase();
  if (current === want) return;
  try {
    await w.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want }] });
  } catch (e) {
    const code = (e as { code?: number }).code;
    if (
      code !== 4902 &&
      !/unrecognized|unknown chain|not added/i.test(String((e as Error).message))
    )
      throw e;
    await w.provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: want,
          chainName: c.name,
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: [c.rpc],
          ...(chain.blockExplorers
            ? { blockExplorerUrls: [chain.blockExplorers.default.url] }
            : {}),
        },
      ],
    });
  }
  const after = String(await w.provider.request({ method: 'eth_chainId' })).toLowerCase();
  if (after !== want) throw new Error(`Switch the wallet to ${c.name}`);
}

export async function evmBalance(
  c: BridgeChain,
  asset: AssetInfo,
  owner: Address,
): Promise<bigint> {
  const pub = evmPublic(c);
  if (asset.native) return pub.getBalance({ address: owner });
  return pub.readContract({
    address: getAddress(asset.address),
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [owner],
  });
}

export type EvmDepositStage = 'switching' | 'approving' | 'depositing' | 'confirming';

export interface EvmDepositResult {
  /** lowercase 0x hash: the inbound origin_tx_id */
  txHash: Hex;
  /** block-level log index: the inbound event_index */
  logIndex: number;
}

/**
 * Deposits into DegenBridge: switches the network, approves exactly `amount` when the allowance is
 * short (never an unlimited approval), simulates, sends and waits for one confirmation.
 */
export async function evmDeposit(
  w: EvmWallet,
  c: BridgeChain,
  asset: AssetInfo,
  owner: Address,
  amount: bigint,
  recipient: string,
  onStage: (s: EvmDepositStage) => void,
): Promise<EvmDepositResult> {
  const bridge = bridgeOf(c);
  const chain = viemChain(c);
  const pub = evmPublic(c);
  onStage('switching');
  await evmEnsureChain(w, c);
  const wallet = createWalletClient({ account: owner, chain, transport: custom(w.provider) });
  let hash: Hex;
  if (asset.native) {
    onStage('depositing');
    const { request } = await pub.simulateContract({
      account: owner,
      address: bridge,
      abi: degenBridgeAbi,
      functionName: 'depositNative',
      args: [recipient],
      value: amount,
    });
    hash = await wallet.writeContract(request);
  } else {
    const token = getAddress(asset.address);
    const allowance = await pub.readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [owner, bridge],
    });
    if (allowance < amount) {
      onStage('approving');
      const { request } = await pub.simulateContract({
        account: owner,
        address: token,
        abi: erc20Abi,
        functionName: 'approve',
        args: [bridge, amount],
      });
      const approveHash = await wallet.writeContract(request);
      const r = await pub.waitForTransactionReceipt({ hash: approveHash });
      if (r.status !== 'success') throw new Error('The approval transaction reverted');
    }
    onStage('depositing');
    const { request } = await pub.simulateContract({
      account: owner,
      address: bridge,
      abi: degenBridgeAbi,
      functionName: 'deposit',
      args: [token, amount, recipient],
    });
    hash = await wallet.writeContract(request);
  }
  onStage('confirming');
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('The deposit transaction reverted');
  const dep = receipt.logs
    .filter((l) => getAddress(l.address) === bridge)
    .map((l) => parseDepositLog(l))
    .find((d) => d !== null);
  if (!dep) throw new Error('No Deposit event in the receipt');
  return { txHash: hash.toLowerCase() as Hex, logIndex: dep.logIndex };
}

export interface EvmDepositState {
  origin: 'unknown' | 'included' | 'failed';
  confirmations: number;
}

/** Inclusion and confirmations of a deposit tx (head − block + 1). */
export async function evmDepositState(c: BridgeChain, txHash: Hex): Promise<EvmDepositState> {
  const pub = evmPublic(c);
  const receipt = await pub.getTransactionReceipt({ hash: txHash }).catch(() => null);
  if (!receipt) return { origin: 'unknown', confirmations: 0 };
  if (receipt.status !== 'success') return { origin: 'failed', confirmations: 0 };
  const head = await pub.getBlockNumber({ cacheTime: 0 });
  return { origin: 'included', confirmations: Number(head - receipt.blockNumber + 1n) };
}

/** `released(id)` of the bridge contract. */
export async function evmReleased(c: BridgeChain, outboundId: bigint): Promise<boolean> {
  return evmPublic(c).readContract({
    address: bridgeOf(c),
    abi: degenBridgeAbi,
    functionName: 'released',
    args: [outboundId],
  });
}

/** `paused()` of the bridge contract; null when it is not deployed in this environment. */
export async function evmPaused(c: BridgeChain): Promise<boolean | null> {
  if (!c.bridgeAddress) return null;
  return evmPublic(c).readContract({
    address: bridgeOf(c),
    abi: degenBridgeAbi,
    functionName: 'paused',
  });
}

/** Funds locked in the bridge contract for an asset. */
export async function evmLocked(c: BridgeChain, asset: AssetInfo): Promise<bigint> {
  const bridge = bridgeOf(c);
  const pub = evmPublic(c);
  if (asset.native) return pub.getBalance({ address: bridge });
  return pub.readContract({
    address: getAddress(asset.address),
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: [bridge],
  });
}

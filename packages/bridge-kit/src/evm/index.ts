/**
 * EVM side of the bridge: the DegenBridge.sol ABI, the release payload attesters sign (01 §12) and `Deposit` log
 * parsing. Amounts are bigint base units, never floats.
 */
import {
  type Address,
  type Hex,
  type Log,
  decodeEventLog,
  encodeAbiParameters,
  getAddress,
  hashMessage,
  isAddress,
  keccak256,
} from 'viem';
import { degenBridgeAbi } from './abi.generated.ts';

export { degenBridgeAbi };

/** Native ETH travels as the zero address. */
export const EVM_NATIVE: Address = '0x0000000000000000000000000000000000000000';

/** Fields of an EVM release (outbound withdrawal paid by DegenBridge.release). */
export interface EvmRelease {
  chainId: bigint;
  bridge: Address;
  outboundId: bigint;
  token: Address;
  recipient: Address;
  amount: bigint;
}

const RELEASE_PARAMS = [
  { type: 'string' },
  { type: 'uint256' },
  { type: 'address' },
  { type: 'uint256' },
  { type: 'address' },
  { type: 'address' },
  { type: 'uint256' },
] as const;

/** `abi.encode(domain, chainId, bridge, outboundId, token, recipient, amount)`. */
export function evmReleaseEncoded(domain: string, r: EvmRelease): Hex {
  return encodeAbiParameters(RELEASE_PARAMS, [
    domain,
    r.chainId,
    r.bridge,
    r.outboundId,
    r.token,
    r.recipient,
    r.amount,
  ]);
}

/** keccak256 of the encoded release: `DegenBridge.releaseDigest`. */
export function evmReleaseDigest(domain: string, r: EvmRelease): Hex {
  return keccak256(evmReleaseEncoded(domain, r));
}

/** EIP-191 hash of a 32-byte digest: what each attester signs (65-byte r‖s‖v, v 27/28, low-s). */
export function evmEthSignedHash(digest: Hex): Hex {
  return hashMessage({ raw: digest });
}

/** A `Deposit` event of DegenBridge. `logIndex` is the block-level index x/bridge uses as event_index. */
export interface EvmDeposit {
  txHash: Hex;
  logIndex: number;
  blockNumber: bigint;
  nonce: bigint;
  token: Address;
  sender: Address;
  recipient: string;
  amount: bigint;
}

/** Decodes one `Deposit` log; null for other events of the contract and for removed (reorged) logs. */
export function parseDepositLog(log: Log): EvmDeposit | null {
  if (
    log.removed ||
    log.transactionHash === null ||
    log.logIndex === null ||
    log.blockNumber === null
  ) {
    return null;
  }
  try {
    const ev = decodeEventLog({
      abi: degenBridgeAbi,
      data: log.data,
      topics: log.topics,
      strict: true,
    });
    if (ev.eventName !== 'Deposit') return null;
    return {
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      blockNumber: log.blockNumber,
      nonce: ev.args.nonce,
      token: getAddress(ev.args.token),
      sender: getAddress(ev.args.sender),
      recipient: ev.args.recipient,
      amount: ev.args.amount,
    };
  } catch {
    return null;
  }
}

/** Strict EIP-55 like x/bridge: a mixed-case checksum is required; all-lower or all-upper hex is refused. */
export function isChecksumAddress(s: string): s is Address {
  return /^0x[0-9a-fA-F]{40}$/.test(s) && isAddress(s, { strict: false }) && getAddress(s) === s;
}

/** Revert reasons of DegenBridge by error name, for UI and relayer logs. */
export const EVM_ERRORS = degenBridgeAbi.filter((x) => x.type === 'error').map((x) => x.name);

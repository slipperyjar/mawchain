/**
 * Chain reads Scan needs beyond the indexer API (P09 §1), all through the SDK client (`client.rest`,
 * `request`): raw tx bytes from the block (messages are decoded from protobuf, not from JSON),
 * governance proposals, validator details and commit signatures for the uptime map.
 */
import { BECH32 } from '@degen/config';
import {
  decodeTxBytes,
  fromBase64,
  request,
  toBech32,
  toHex,
  type DegenClient,
  type RawTxView,
} from '@degen/sdk';

// ---------------------------------------------------------------- blocks and txs

interface BlockResponse {
  block?: { data?: { txs?: string[] | null } };
}

/** Raw tx bytes of a block, in block order. */
export async function blockTxBytes(
  client: DegenClient,
  height: number,
  signal?: AbortSignal,
): Promise<Uint8Array[]> {
  const r = await client.rest<BlockResponse>(
    `/cosmos/base/tendermint/v1beta1/blocks/${height}`,
    undefined,
    signal,
  );
  return (r.block?.data?.txs ?? []).map((t) => fromBase64(t));
}

/** The tx `hash` of block `height`, decoded from its bytes; null if the block does not hold it. */
export async function rawTx(
  client: DegenClient,
  height: number,
  hash: string,
  signal?: AbortSignal,
): Promise<RawTxView | null> {
  const want = hash.toUpperCase();
  for (const bytes of await blockTxBytes(client, height, signal)) {
    const view = decodeTxBytes(bytes);
    if (view.hash === want) return view;
  }
  return null;
}

// ---------------------------------------------------------------- governance (x/gov v1)

export type ProposalStatus =
  | 'PROPOSAL_STATUS_UNSPECIFIED'
  | 'PROPOSAL_STATUS_DEPOSIT_PERIOD'
  | 'PROPOSAL_STATUS_VOTING_PERIOD'
  | 'PROPOSAL_STATUS_PASSED'
  | 'PROPOSAL_STATUS_REJECTED'
  | 'PROPOSAL_STATUS_FAILED';

export interface Tally {
  yes_count: string;
  abstain_count: string;
  no_count: string;
  no_with_veto_count: string;
}

export interface Proposal {
  id: string;
  messages: Array<Record<string, unknown> & { '@type': string }>;
  status: ProposalStatus;
  final_tally_result?: Tally | null;
  submit_time?: string | null;
  deposit_end_time?: string | null;
  total_deposit?: Array<{ denom: string; amount: string }>;
  voting_start_time?: string | null;
  voting_end_time?: string | null;
  metadata?: string;
  title?: string;
  summary?: string;
  proposer?: string;
  expedited?: boolean;
  failed_reason?: string;
}

export async function proposals(client: DegenClient, signal?: AbortSignal): Promise<Proposal[]> {
  const r = await client.rest<{ proposals?: Proposal[] }>(
    '/cosmos/gov/v1/proposals',
    { 'pagination.limit': 100, 'pagination.reverse': true },
    signal,
  );
  return r.proposals ?? [];
}

export async function proposal(
  client: DegenClient,
  id: string,
  signal?: AbortSignal,
): Promise<Proposal | null> {
  const r = await client.restOrNull<{ proposal?: Proposal }>(
    `/cosmos/gov/v1/proposals/${encodeURIComponent(id)}`,
    undefined,
    signal,
  );
  return r?.proposal ?? null;
}

/** Live tally while voting; the final tally afterwards comes with the proposal. */
export async function proposalTally(
  client: DegenClient,
  id: string,
  signal?: AbortSignal,
): Promise<Tally | null> {
  const r = await client.restOrNull<{ tally?: Tally }>(
    `/cosmos/gov/v1/proposals/${encodeURIComponent(id)}/tally`,
    undefined,
    signal,
  );
  return r?.tally ?? null;
}

/** "PROPOSAL_STATUS_VOTING_PERIOD" → "Voting". */
export function proposalStatusLabel(s: ProposalStatus): string {
  switch (s) {
    case 'PROPOSAL_STATUS_DEPOSIT_PERIOD':
      return 'Deposit';
    case 'PROPOSAL_STATUS_VOTING_PERIOD':
      return 'Voting';
    case 'PROPOSAL_STATUS_PASSED':
      return 'Passed';
    case 'PROPOSAL_STATUS_REJECTED':
      return 'Rejected';
    case 'PROPOSAL_STATUS_FAILED':
      return 'Failed';
    default:
      return 'Unknown';
  }
}

/** Proto3 JSON message of a proposal → `{typeUrl, value}` for `decodeMsgJson`. */
export function splitAny(m: Record<string, unknown> & { '@type': string }): {
  typeUrl: string;
  value: Record<string, unknown>;
} {
  const { '@type': typeUrl, ...value } = m;
  return { typeUrl, value };
}

// ---------------------------------------------------------------- validators

export interface StakingValidator {
  operator_address: string;
  consensus_pubkey?: { '@type': string; key: string };
  jailed: boolean;
  status: string;
  tokens: string;
  delegator_shares: string;
  description: {
    moniker: string;
    identity: string;
    website: string;
    security_contact: string;
    details: string;
  };
  unbonding_height: string;
  unbonding_time: string;
  commission: {
    commission_rates: { rate: string; max_rate: string; max_change_rate: string };
    update_time: string;
  };
  min_self_delegation: string;
}

export async function stakingValidator(
  client: DegenClient,
  operator: string,
  signal?: AbortSignal,
): Promise<StakingValidator | null> {
  const r = await client.restOrNull<{ validator?: StakingValidator }>(
    `/cosmos/staking/v1beta1/validators/${encodeURIComponent(operator)}`,
    undefined,
    signal,
  );
  return r?.validator ?? null;
}

export interface SigningInfo {
  address: string;
  start_height: string;
  index_offset: string;
  jailed_until: string;
  tombstoned: boolean;
  missed_blocks_counter: string;
}

export async function signingInfo(
  client: DegenClient,
  consAddress: string,
  signal?: AbortSignal,
): Promise<SigningInfo | null> {
  const r = await client.restOrNull<{ val_signing_info?: SigningInfo }>(
    `/cosmos/slashing/v1beta1/signing_infos/${encodeURIComponent(consAddress)}`,
    undefined,
    signal,
  );
  return r?.val_signing_info ?? null;
}

export async function slashingWindow(client: DegenClient, signal?: AbortSignal): Promise<number> {
  const r = await client.rest<{ params?: { signed_blocks_window?: string } }>(
    '/cosmos/slashing/v1beta1/params',
    undefined,
    signal,
  );
  return Number(r.params?.signed_blocks_window ?? 0);
}

/** Consensus address bytes of an ed25519 consensus key: first 20 bytes of SHA-256(pubkey). */
export async function consensusAddressBytes(pubkeyB64: string): Promise<Uint8Array> {
  const pub = new Uint8Array(fromBase64(pubkeyB64));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pub));
  return digest.slice(0, 20);
}

export interface ConsensusIds {
  /** Uppercase hex, as CometBFT commits list signers. */
  hex: string;
  /** `mawvalcons1…` for the slashing module. */
  bech32: string;
}

export async function consensusIds(pubkeyB64: string): Promise<ConsensusIds> {
  const bytes = await consensusAddressBytes(pubkeyB64);
  return { hex: toHex(bytes).toUpperCase(), bech32: toBech32(bytes, BECH32.consAddr) };
}

interface CommitResponse {
  result?: {
    signed_header?: {
      commit?: { signatures?: Array<{ validator_address: string; block_id_flag: number }> };
    };
  };
}

/** Consensus addresses (uppercase hex) that signed the commit of `height` (CometBFT RPC). */
export async function commitSigners(
  rpc: string,
  height: number,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const res = await request(rpc, '/commit', { query: { height }, signal }, { timeoutMs: 10_000 });
  if (res.status !== 200) throw new Error(`RPC /commit answered HTTP ${res.status}`);
  const sigs = (res.body as CommitResponse).result?.signed_header?.commit?.signatures ?? [];
  // block_id_flag 2 = COMMIT; 1 = ABSENT, 3 = NIL (voted nil: did not sign this block)
  return new Set(
    sigs.filter((s) => s.block_id_flag === 2).map((s) => s.validator_address.toUpperCase()),
  );
}

/** Runs `fn` over `items` with at most `limit` in flight; results keep the input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

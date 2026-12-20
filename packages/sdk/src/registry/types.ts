/**
 * Protobuf types of every message the chain accepts and the SDK builds or decodes. No CosmJS
 * runtime here, so `decode` stays in the light core bundle; `registry/index.ts` wraps the same
 * table into a CosmJS Registry for signing.
 */
import {
  ammV1,
  bridgeV1,
  launchpadV1,
  namesV1,
  nftlaunchV1,
  nftmarketV1,
  tokenV1,
} from '@degen/proto-ts';
import { MsgMultiSend, MsgSend as BankMsgSend } from 'cosmjs-types/cosmos/bank/v1beta1/tx';
import {
  MsgFundCommunityPool,
  MsgSetWithdrawAddress,
  MsgWithdrawDelegatorReward,
  MsgWithdrawValidatorCommission,
} from 'cosmjs-types/cosmos/distribution/v1beta1/tx';
import {
  MsgDeposit as GovV1MsgDeposit,
  MsgSubmitProposal as GovV1MsgSubmitProposal,
  MsgVote as GovV1MsgVote,
  MsgVoteWeighted as GovV1MsgVoteWeighted,
} from 'cosmjs-types/cosmos/gov/v1/tx';
import {
  MsgDeposit as GovMsgDeposit,
  MsgSubmitProposal as GovMsgSubmitProposal,
  MsgVote as GovMsgVote,
  MsgVoteWeighted as GovMsgVoteWeighted,
} from 'cosmjs-types/cosmos/gov/v1beta1/tx';
import { MsgSend as NftMsgSend } from 'cosmjs-types/cosmos/nft/v1beta1/tx';
import { MsgUnjail } from 'cosmjs-types/cosmos/slashing/v1beta1/tx';
import {
  MsgBeginRedelegate,
  MsgCancelUnbondingDelegation,
  MsgCreateValidator,
  MsgDelegate,
  MsgEditValidator,
  MsgUndelegate,
} from 'cosmjs-types/cosmos/staking/v1beta1/tx';
import { MsgTransfer } from 'cosmjs-types/ibc/applications/transfer/v1/tx';
import { MSG_SPECS } from '../generated/schema.ts';

/** The subset of a ts-proto / Telescope message type the SDK relies on. */
export interface ProtoType<T = Record<string, unknown>> {
  encode(message: T, writer?: unknown): { finish(): Uint8Array };
  decode(input: Uint8Array, length?: number): T;
  fromPartial(object: unknown): T;
  fromJSON(object: unknown): T;
  toJSON(message: T): unknown;
}

const asType = (t: unknown) => t as ProtoType;

const NAMESPACES: Record<string, Record<string, unknown>> = {
  token: tokenV1,
  amm: ammV1,
  launchpad: launchpadV1,
  names: namesV1,
  nftlaunch: nftlaunchV1,
  nftmarket: nftmarketV1,
  bridge: bridgeV1,
};

function degenTypes(): Array<[string, ProtoType]> {
  return Object.entries(MSG_SPECS).map(([typeUrl, spec]) => {
    const name = spec.type.slice(spec.type.lastIndexOf('.') + 1);
    const t = NAMESPACES[spec.module]?.[name];
    if (!t) throw new Error(`@degen/proto-ts has no ${spec.type}`);
    return [typeUrl, asType(t)];
  });
}

/** Standard Cosmos SDK / IBC messages of the modules the chain runs (01 §3). */
export const STANDARD_TYPES: ReadonlyArray<readonly [string, ProtoType]> = [
  ['/cosmos.bank.v1beta1.MsgSend', asType(BankMsgSend)],
  ['/cosmos.bank.v1beta1.MsgMultiSend', asType(MsgMultiSend)],
  ['/cosmos.staking.v1beta1.MsgDelegate', asType(MsgDelegate)],
  ['/cosmos.staking.v1beta1.MsgUndelegate', asType(MsgUndelegate)],
  ['/cosmos.staking.v1beta1.MsgBeginRedelegate', asType(MsgBeginRedelegate)],
  ['/cosmos.staking.v1beta1.MsgCancelUnbondingDelegation', asType(MsgCancelUnbondingDelegation)],
  ['/cosmos.staking.v1beta1.MsgCreateValidator', asType(MsgCreateValidator)],
  ['/cosmos.staking.v1beta1.MsgEditValidator', asType(MsgEditValidator)],
  ['/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward', asType(MsgWithdrawDelegatorReward)],
  [
    '/cosmos.distribution.v1beta1.MsgWithdrawValidatorCommission',
    asType(MsgWithdrawValidatorCommission),
  ],
  ['/cosmos.distribution.v1beta1.MsgSetWithdrawAddress', asType(MsgSetWithdrawAddress)],
  ['/cosmos.distribution.v1beta1.MsgFundCommunityPool', asType(MsgFundCommunityPool)],
  ['/cosmos.gov.v1beta1.MsgVote', asType(GovMsgVote)],
  ['/cosmos.gov.v1beta1.MsgVoteWeighted', asType(GovMsgVoteWeighted)],
  ['/cosmos.gov.v1beta1.MsgDeposit', asType(GovMsgDeposit)],
  ['/cosmos.gov.v1beta1.MsgSubmitProposal', asType(GovMsgSubmitProposal)],
  ['/cosmos.gov.v1.MsgVote', asType(GovV1MsgVote)],
  ['/cosmos.gov.v1.MsgVoteWeighted', asType(GovV1MsgVoteWeighted)],
  ['/cosmos.gov.v1.MsgDeposit', asType(GovV1MsgDeposit)],
  ['/cosmos.gov.v1.MsgSubmitProposal', asType(GovV1MsgSubmitProposal)],
  ['/cosmos.slashing.v1beta1.MsgUnjail', asType(MsgUnjail)],
  ['/ibc.applications.transfer.v1.MsgTransfer', asType(MsgTransfer)],
  ['/cosmos.nft.v1beta1.MsgSend', asType(NftMsgSend)],
];

/** Every message type the SDK knows, by type URL. */
export const MSG_TYPES: ReadonlyMap<string, ProtoType> = new Map<string, ProtoType>([
  ...STANDARD_TYPES,
  ...degenTypes(),
]);

/** Type URLs of the degen.*.v1 messages. */
export const DEGEN_TYPE_URLS: readonly string[] = Object.keys(MSG_SPECS);

export function lookupType(typeUrl: string): ProtoType | undefined {
  return MSG_TYPES.get(typeUrl);
}

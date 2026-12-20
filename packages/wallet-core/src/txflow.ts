/**
 * Review-then-sign flow for every transaction (P08 §1): decode each message, simulate the tx to get
 * gas and the exact balance changes, compute the fee with integer math, then sign the very same
 * messages and broadcast them through `TxManager` (local sequence, one retry on mismatch).
 */
import { encodeSecp256k1Pubkey } from '@cosmjs/amino';
import { encodePubkey } from '@cosmjs/proto-signing';
import { DENOM, GAS_PRICE } from '@degen/config';
import type { DegenClient } from '@degen/sdk/client';
import {
  TxError,
  WalletError,
  addressKind,
  fromBase64,
  humanize,
  taFromDenom,
  type HumanError,
} from '@degen/sdk/core';
import { decodeMsgJson, type DecodedMsg, type TokenInfo } from '@degen/sdk/decode';
import { DEFAULT_GAS, feeForGas, gasKeyOf, withMultiplier } from '@degen/sdk';
import { createRegistry, fromEncodeObjectJson, toEncodeObjectJson } from '@degen/sdk/registry';
import type { EncodeObject, StdFee } from '@degen/sdk/core';
import type { EncodeObjectJson } from '@degen/types';
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing';
import { AuthInfo, Fee, Tx, TxBody } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { balanceChanges, type BalanceChange } from './balance-changes.ts';
import { assessTx, type TxAssessment } from './risk.ts';

/** Gas limit when simulation fails and the message has no known ceiling. */
export const FALLBACK_GAS = 300_000;
/** Amount charged as the fee during simulation (pays for the fee transfer's own gas). */
const SIM_FEE = [{ denom: GAS_PRICE.denom, amount: '1' }];

export interface TokenMeta extends TokenInfo {
  denom: string;
}

/** Caches token symbol/decimals by denom (x/token registry on chain) for decoding. */
export class TokenCache {
  private readonly map = new Map<string, TokenMeta | null>();

  constructor(private readonly client: () => DegenClient) {}

  get(denom: string): TokenMeta | undefined {
    if (denom === DENOM.base) return { denom, symbol: DENOM.display, decimals: DENOM.exponent };
    return this.map.get(denom) ?? undefined;
  }

  /** Loads unknown `t/{TA}` denoms (best effort: a failed lookup shows base units). */
  async load(denoms: Iterable<string>): Promise<void> {
    const todo = [...new Set(denoms)].filter(
      (d) => d !== DENOM.base && !this.map.has(d) && taFromDenom(d),
    );
    await Promise.all(
      todo.map(async (denom) => {
        try {
          const t = await this.client().getToken(denom);
          this.map.set(denom, t ? { denom, symbol: t.symbol, decimals: Number(t.decimals) } : null);
        } catch {
          // Network trouble: leave it unknown, the next request retries.
        }
      }),
    );
  }

  clear(): void {
    this.map.clear();
  }
}

/** Every token denom a message mentions (`denom` fields, coins, TAs in `ta` fields). */
export function denomsOf(msgs: readonly EncodeObjectJson[]): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, key: string) => {
    if (typeof v === 'string') {
      if (/denom/i.test(key) || key === 'denomIn' || key === 'denomOut') out.add(v);
      if (key === 'ta' && addressKind(v) === 'ta') out.add(`t/${v}`);
      if (v.startsWith('t/') && taFromDenom(v)) out.add(v);
      return;
    }
    if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  msgs.forEach((m) => walk(m.value, ''));
  return [...out];
}

export interface PrepareInput {
  client: DegenClient;
  address: string;
  /** base64 compressed secp256k1 public key */
  pubKey: string;
  msgs: readonly EncodeObjectJson[];
  memo: string;
  /** `auto` (simulate × 1.3) or an explicit fee from the dApp. */
  fee: 'auto' | StdFee;
  tokens: TokenCache;
}

export interface PreparedTx {
  address: string;
  msgs: EncodeObjectJson[];
  decoded: DecodedMsg[];
  assessment: TxAssessment;
  memo: string;
  fee: StdFee;
  gasUsed: number | null;
  /** Net balance changes of the signer, network fee excluded. */
  balanceChanges: BalanceChange[];
  /** The simulation failed: the tx would fail on chain too (humanized, 02 §10). */
  simulateError: HumanError | null;
  /** The dApp's explicit gas limit is below what the simulation used. */
  lowGas: boolean;
}

function decodeCtx(tokens: TokenCache) {
  return { token: (denom: string) => tokens.get(denom) };
}

/** Normalizes dApp JSON through the registry (unknown types are kept as given for the review). */
export function canonicalMsgs(msgs: readonly EncodeObjectJson[]): {
  json: EncodeObjectJson[];
  objects: EncodeObject[] | null;
} {
  try {
    const objects = msgs.map((m) => fromEncodeObjectJson(m));
    return { json: objects.map((o) => toEncodeObjectJson(o)), objects };
  } catch {
    return {
      json: msgs.map((m) => ({ typeUrl: String(m.typeUrl), value: m.value ?? {} })),
      objects: null,
    };
  }
}

const registry = createRegistry();

function simulateBytes(
  objects: readonly EncodeObject[],
  memo: string,
  pubKey: string,
  sequence: string,
): Uint8Array {
  const tx = Tx.fromPartial({
    body: TxBody.fromPartial({ messages: objects.map((m) => registry.encodeAsAny(m)), memo }),
    authInfo: AuthInfo.fromPartial({
      fee: Fee.fromPartial({ amount: SIM_FEE }),
      signerInfos: [
        {
          publicKey: encodePubkey(encodeSecp256k1Pubkey(fromBase64(pubKey))),
          sequence: BigInt(sequence),
          modeInfo: { single: { mode: SignMode.SIGN_MODE_UNSPECIFIED } },
        },
      ],
    }),
    signatures: [new Uint8Array()],
  });
  return Tx.encode(tx).finish();
}

/** Decodes, assesses and simulates a tx. Never throws for chain-side failures: they land in `simulateError`. */
export async function prepareTx(input: PrepareInput): Promise<PreparedTx> {
  const { json, objects } = canonicalMsgs(input.msgs);
  await input.tokens.load(denomsOf(json));
  const decoded = json.map((m) => decodeMsgJson(m, decodeCtx(input.tokens)));
  const assessment = assessTx(json, decoded, input.address);
  let gasUsed: number | null = null;
  let changes: BalanceChange[] = [];
  let simulateError: HumanError | null = null;
  if (!objects) {
    simulateError = {
      title: 'Unknown message',
      hint: 'The wallet cannot encode this message, so it cannot be signed',
      name: null,
    };
  } else {
    try {
      const account = await input.client.getAccount(input.address);
      if (!account) {
        throw new WalletError(
          'ACCOUNT_NOT_FOUND',
          'This address has no funds yet. Get test DEGEN from the faucet first',
        );
      }
      const modules = objects.map((m) => m.typeUrl.split('.')[1] ?? '');
      const sim = await input.client.simulate(
        simulateBytes(objects, input.memo, input.pubKey, account.sequence),
        modules,
      );
      gasUsed = sim.gasUsed;
      changes = balanceChanges(sim.events, input.address, SIM_FEE);
    } catch (e) {
      simulateError =
        e instanceof TxError
          ? humanize(e.codespace, e.txCode, e.rawLog)
          : e instanceof WalletError
            ? { title: 'Account not found', hint: e.message, name: null }
            : {
                title: 'Simulation failed',
                hint: e instanceof Error ? e.message : String(e),
                name: null,
              };
    }
  }
  let fee: StdFee;
  let lowGas = false;
  if (input.fee === 'auto') {
    const known = objects ? DEFAULT_GAS[gasKeyOf(objects)] : undefined;
    const gas = gasUsed !== null ? withMultiplier(gasUsed) : (known ?? FALLBACK_GAS);
    fee = feeForGas(gas, GAS_PRICE);
  } else {
    fee = input.fee;
    lowGas = gasUsed !== null && Number(fee.gas) < gasUsed;
  }
  return {
    address: input.address,
    msgs: json,
    decoded,
    assessment,
    memo: input.memo,
    fee,
    gasUsed,
    balanceChanges: changes,
    simulateError,
    lowGas,
  };
}

/** The objects to sign for a prepared tx (throws for messages the registry cannot encode). */
export function objectsOf(prepared: Pick<PreparedTx, 'msgs'>): EncodeObject[] {
  return prepared.msgs.map((m) => fromEncodeObjectJson(m));
}

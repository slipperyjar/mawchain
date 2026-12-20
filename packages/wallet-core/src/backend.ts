/**
 * The interface every wallet screen talks to. The web wallet runs `WalletEngine` in the page and
 * passes it directly; the extension popup gets a proxy that forwards each call to the engine in
 * the background service worker (`chrome.runtime` messages). Every argument and result is plain
 * JSON, so the same screens work over both.
 */
import type { DegenEnv } from '@degen/config';
import type { HumanError, StdFee } from '@degen/sdk/core';
import type { DecodedMsg } from '@degen/sdk/decode';
import type { EncodeObjectJson } from '@degen/types';
import type { BalanceChange } from './balance-changes.ts';
import type { ConnectedSite } from './permissions.ts';
import type { OriginCheck } from './phishing.ts';
import type { ArbitraryAssessment, TxAssessment } from './risk.ts';
import type { WalletSettings } from './settings.ts';

export type WalletStatus = 'empty' | 'locked' | 'unlocked';

export interface AccountView {
  id: string;
  keyringId: string;
  keyringKind: 'mnemonic' | 'privateKey';
  index: number;
  name: string;
  address: string;
  pubKey: string;
  hidden: boolean;
}

export interface NetworkView {
  env: DegenEnv;
  chainId: string;
  rest: string;
  rpc: string;
  api: string;
  apiWs: string;
  /** The user points the wallet at their own node. */
  custom: boolean;
}

export interface PreparedTxView {
  id: string;
  address: string;
  msgs: EncodeObjectJson[];
  decoded: DecodedMsg[];
  assessment: TxAssessment;
  memo: string;
  fee: StdFee;
  gasUsed: number | null;
  balanceChanges: BalanceChange[];
  simulateError: HumanError | null;
  lowGas: boolean;
}

export type RequestPayload =
  | { kind: 'connect'; chainId: string | null }
  | { kind: 'tx'; prepared: PreparedTxView | null; error: string | null }
  | {
      kind: 'signDirect';
      chainId: string;
      decoded: DecodedMsg[];
      assessment: TxAssessment;
      memo: string;
      fee: StdFee | null;
      error: string | null;
    }
  | { kind: 'arbitrary'; data: string; assessment: ArbitraryAssessment };

export interface RequestView {
  id: string;
  origin: string;
  originCheck: OriginCheck;
  createdAt: number;
  expiresAt: number;
  payload: RequestPayload;
}

export interface WalletView {
  status: WalletStatus;
  accounts: AccountView[];
  selectedId: string | null;
  settings: WalletSettings;
  network: NetworkView;
  autoLockAt: number | null;
  requests: RequestView[];
  sites: ConnectedSite[];
  blocklistUpdatedAt: number;
}

export type NewSecret =
  { kind: 'mnemonic'; mnemonic: string } | { kind: 'privateKey'; privateKey: string };

export interface TxOutcome {
  txHash: string;
  code: number;
  height: number | null;
  rawLog: string;
}

export interface WalletBackend {
  getState(): Promise<WalletView>;
  /** Subscribes to state changes; returns the unsubscribe function. */
  subscribe(cb: (view: WalletView) => void): () => void;

  createWallet(input: { secret: NewSecret; password: string; accountName?: string }): Promise<void>;
  unlock(password: string): Promise<void>;
  lock(): Promise<void>;
  /** User activity: pushes the auto-lock deadline forward. */
  touch(): Promise<void>;
  resetWallet(): Promise<void>;
  changePassword(oldPassword: string, newPassword: string): Promise<void>;
  /** Re-checks the password and returns the secret of a keyring (seed phrase or private key). */
  revealSecret(keyringId: string, password: string): Promise<string>;

  addAccount(input: { keyringId?: string; name?: string }): Promise<string>;
  importAccount(input: { secret: NewSecret; password: string; name?: string }): Promise<string>;
  renameAccount(id: string, name: string): Promise<void>;
  setAccountHidden(id: string, hidden: boolean): Promise<void>;
  selectAccount(id: string): Promise<void>;

  updateSettings(patch: Partial<WalletSettings>): Promise<void>;
  revokeSite(origin: string): Promise<void>;
  refreshBlocklist(): Promise<void>;

  /** Decodes and simulates a tx of the wallet itself (Send, Stake, Names…). */
  prepareTx(input: { msgs: EncodeObjectJson[]; memo?: string }): Promise<PreparedTxView>;
  /** Signs and broadcasts a prepared tx; waits for inclusion. */
  executeTx(id: string): Promise<TxOutcome>;
  discardTx(id: string): Promise<void>;

  approveRequest(id: string, opts?: { acknowledged?: boolean }): Promise<void>;
  rejectRequest(id: string): Promise<void>;
}

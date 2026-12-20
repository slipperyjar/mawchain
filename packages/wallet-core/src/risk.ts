/**
 * Wallet-level risk on top of `@degen/sdk/decode` (P08 §1). The SDK decoder knows every message
 * of the chain and marks unknown type URLs `danger`; the wallet adds what only it can judge:
 * - a transfer to a Token Address (32 bytes) is `danger` — "This is a token address, not a wallet";
 *   for the wallet's own Send form it is refused outright;
 * - authz grants and executions (`MsgGrant`, `MsgExec`) are `danger`: they hand control of the
 *   wallet to another address;
 * - a message signed on behalf of another address is `danger`;
 * - ADR-036 sign-in messages (02 §6) must name the requesting site in `Domain`, our brand and the
 *   connected address; anything else is `danger`, other arbitrary text is `warn`.
 */
import { BRAND } from '@degen/config';
import { addressKind } from '@degen/sdk/core';
import { parseSignInMessage } from '@degen/sdk/auth';
import type { DecodedMsg, Risk } from '@degen/sdk/decode';
import type { EncodeObjectJson } from '@degen/types';

export const TA_RECIPIENT_TEXT = 'This is a token address, not a wallet';

export interface RiskFinding {
  /** Index of the message, or -1 for the whole request. */
  msg: number;
  risk: Risk;
  reason: string;
}

export interface TxAssessment {
  risk: Risk;
  findings: RiskFinding[];
  /** Danger needs an explicit checkbox before Approve is enabled (P08 §1). */
  requiresAck: boolean;
}

const ORDER: Record<Risk, number> = { normal: 0, warn: 1, danger: 2 };
const max = (a: Risk, b: Risk): Risk => (ORDER[b] > ORDER[a] ? b : a);

const AUTHZ_REASONS: Record<string, string> = {
  '/cosmos.authz.v1beta1.MsgGrant':
    'Grants another address the right to act for this wallet. Sites never need this',
  '/cosmos.authz.v1beta1.MsgExec': 'Executes messages on behalf of another wallet',
  '/cosmos.feegrant.v1beta1.MsgGrantAllowance': 'Lets another address spend your DEGEN on fees',
};

/** Signer fields (`cosmos.msg.v1.signer` of every chain message) checked against the account. */
const SIGNER_FIELDS = [
  'fromAddress',
  'sender',
  'creator',
  'owner',
  'payer',
  'buyer',
  'seller',
  'bidder',
  'minter',
  'mintAdmin',
  'admin',
  'authority',
  'delegatorAddress',
  'depositor',
  'voter',
  'proposer',
];

function recipients(msg: EncodeObjectJson): string[] {
  const v = msg.value as Record<string, unknown>;
  switch (msg.typeUrl) {
    case '/cosmos.bank.v1beta1.MsgSend':
      return [String(v.toAddress ?? '')];
    case '/cosmos.bank.v1beta1.MsgMultiSend':
      return ((v.outputs as Array<{ address?: string }> | undefined) ?? []).map((o) =>
        String(o.address ?? ''),
      );
    case '/cosmos.nft.v1beta1.MsgSend':
      return [String(v.receiver ?? '')];
    case '/degen.names.v1.MsgTransfer':
      return [String(v.to ?? '')];
    default:
      return [];
  }
}

/** Combines the decoder's verdict with the wallet's own checks. */
export function assessTx(
  msgs: readonly EncodeObjectJson[],
  decoded: readonly DecodedMsg[],
  signer: string,
): TxAssessment {
  const findings: RiskFinding[] = [];
  msgs.forEach((m, i) => {
    const d = decoded[i];
    if (AUTHZ_REASONS[m.typeUrl]) {
      findings.push({ msg: i, risk: 'danger', reason: AUTHZ_REASONS[m.typeUrl] as string });
    } else if (d && d.risk !== 'normal') {
      findings.push({ msg: i, risk: d.risk, reason: d.riskReason ?? d.title });
    }
    for (const r of recipients(m)) {
      if (addressKind(r) === 'ta')
        findings.push({ msg: i, risk: 'danger', reason: TA_RECIPIENT_TEXT });
    }
    const v = m.value as Record<string, unknown>;
    for (const f of SIGNER_FIELDS) {
      const who = v[f];
      if (typeof who === 'string' && addressKind(who) === 'account' && who !== signer) {
        findings.push({
          msg: i,
          risk: 'danger',
          reason: 'This message acts for another address, not the connected one',
        });
        break;
      }
    }
  });
  if (msgs.length === 0)
    findings.push({ msg: -1, risk: 'danger', reason: 'The request has no messages' });
  const risk = findings.reduce<Risk>((r, f) => max(r, f.risk), 'normal');
  return { risk, findings, requiresAck: risk === 'danger' };
}

export interface ArbitraryAssessment {
  kind: 'sign-in' | 'text';
  risk: Risk;
  reasons: string[];
  requiresAck: boolean;
  /** Parsed sign-in fields when the text matches the 02 §6 template. */
  signIn: { brand: string; host: string; address: string; nonce: string; issued: string } | null;
}

/** Strips control characters for display checks while keeping new lines. */
function looksBinary(data: string): boolean {
  // eslint-disable-next-line no-control-regex -- detecting control characters is the point
  return /[\u0000-\u0008\u000E-\u001F]/.test(data);
}

/**
 * ADR-036 request check (P08 §2.10): a sign-in message must name the requesting host in `Domain`,
 * this network's brand and the connected address; otherwise it could be replayed on another site.
 */
export function assessArbitrary(
  data: string,
  originHost: string,
  address: string,
): ArbitraryAssessment {
  const parsed = parseSignInMessage(data);
  if (parsed) {
    const reasons: string[] = [];
    if (parsed.host !== originHost) {
      reasons.push(
        `The message signs you in to ${parsed.host}, but the request comes from ${originHost}`,
      );
    }
    if (parsed.brand !== BRAND.name)
      reasons.push(`The message is for "${parsed.brand}", another network`);
    if (parsed.address !== address) reasons.push('The message names another address');
    return {
      kind: 'sign-in',
      risk: reasons.length ? 'danger' : 'normal',
      reasons,
      requiresAck: reasons.length > 0,
      signIn: parsed,
    };
  }
  const looksLikeSignIn = /^Sign in to /m.test(data) || /^Domain: /m.test(data);
  const reasons = looksLikeSignIn
    ? ['This looks like a sign-in message but does not match the standard format']
    : ['Signing text proves you own this address. Sign only if you trust the site'];
  if (looksBinary(data)) reasons.unshift('The message contains hidden control characters');
  const risk: Risk = looksLikeSignIn || looksBinary(data) ? 'danger' : 'warn';
  return { kind: 'text', risk, reasons, requiresAck: risk === 'danger', signIn: null };
}

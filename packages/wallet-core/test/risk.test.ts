import { describe, expect, it } from 'vitest';
import { BRAND } from '@degen/config';
import { buildSignInMessage } from '@degen/sdk/auth';
import { decodeMsgJson } from '@degen/sdk/decode';
import { toBech32 } from '@degen/sdk/core';
import type { EncodeObjectJson } from '@degen/types';
import { assessArbitrary, assessTx, TA_RECIPIENT_TEXT } from '../src/risk.ts';
import fixture from './fixtures/degend-keys.json' with { type: 'json' };

const me = fixture.cases.find((c) => c.name === 'alice' && c.index === 0)!.address;
const other = fixture.cases.find((c) => c.name === 'bob' && c.index === 0)!.address;
const ta = toBech32(new Uint8Array(32).fill(7));

const assess = (msgs: EncodeObjectJson[]) =>
  assessTx(
    msgs,
    msgs.map((m) => decodeMsgJson(m)),
    me,
  );
const send = (to: string): EncodeObjectJson => ({
  typeUrl: '/cosmos.bank.v1beta1.MsgSend',
  value: { fromAddress: me, toAddress: to, amount: [{ denom: 'udegen', amount: '5' }] },
});

describe('wallet risk layer', () => {
  it('a plain send is normal', () => {
    expect(assess([send(other)])).toMatchObject({ risk: 'normal', requiresAck: false });
  });

  it('a send to a Token Address is danger', () => {
    const a = assess([send(ta)]);
    expect(a.risk).toBe('danger');
    expect(a.requiresAck).toBe(true);
    expect(a.findings.map((f) => f.reason)).toContain(TA_RECIPIENT_TEXT);
  });

  it('authz grants and unknown type URLs are danger', () => {
    const grant = assess([
      { typeUrl: '/cosmos.authz.v1beta1.MsgGrant', value: { granter: me, grantee: other } },
    ]);
    expect(grant.risk).toBe('danger');
    expect(grant.findings[0]?.reason).toMatch(/right to act/);
    const unknown = assess([{ typeUrl: '/evil.v1.MsgDrain', value: {} }]);
    expect(unknown.risk).toBe('danger');
  });

  it('a message for another signer is danger', () => {
    const a = assess([{ ...send(other), value: { ...send(other).value, fromAddress: other } }]);
    expect(a.risk).toBe('danger');
    expect(a.findings.some((f) => /another address/.test(f.reason))).toBe(true);
  });

  it('a slippage-free swap is warn (from the SDK decoder)', () => {
    const a = assess([
      {
        typeUrl: '/degen.launchpad.v1.MsgBuy',
        value: { buyer: me, ta, quoteIn: '1000', minTokensOut: '0' },
      },
    ]);
    expect(a.risk).toBe('warn');
  });
});

describe('ADR-036 sign-in check (02 §6)', () => {
  const msg = (host: string, address = me, brand: string = BRAND.name) =>
    buildSignInMessage({
      brand,
      host,
      address,
      nonce: 'abcdefgh1234',
      issued: new Date().toISOString(),
    });

  it('accepts a sign-in for the requesting host', () => {
    expect(assessArbitrary(msg('pump.degen.example'), 'pump.degen.example', me)).toMatchObject({
      kind: 'sign-in',
      risk: 'normal',
    });
  });

  it('flags a Domain that is not the requesting host', () => {
    const a = assessArbitrary(msg('pump.degen.example'), 'evil.io', me);
    expect(a.risk).toBe('danger');
    expect(a.reasons[0]).toMatch(/pump\.degen\.example.*evil\.io/);
  });

  it('flags another address or brand', () => {
    expect(assessArbitrary(msg('a.b', other), 'a.b', me).risk).toBe('danger');
    expect(assessArbitrary(msg('a.b', me, 'Other Chain'), 'a.b', me).risk).toBe('danger');
  });

  it('plain text is warn, a malformed sign-in or hidden controls are danger', () => {
    expect(assessArbitrary('hello', 'a.b', me).risk).toBe('warn');
    expect(assessArbitrary('Sign in to X\nDomain: a.b', 'a.b', me).risk).toBe('danger');
    expect(assessArbitrary('hi\u0007there', 'a.b', me).risk).toBe('danger');
  });
});

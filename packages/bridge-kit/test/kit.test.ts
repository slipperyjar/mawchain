import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ed25519 } from '@noble/curves/ed25519.js';
import { address, getBase64Decoder } from '@solana/kit';
import { type Hex, recoverAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { BRIDGE_RELEASE_DOMAIN } from '@degen/config';
import { evm, solana as sol } from '../src/index.ts';

const ROOT = join(import.meta.dirname, '../../..');
const vectors = JSON.parse(
  readFileSync(join(ROOT, 'packages/config/vectors/bridge.json'), 'utf8'),
) as {
  domain: string;
  evm: Array<{
    name: string;
    chainId: number;
    bridge: Hex;
    outboundId: string;
    token: Hex;
    recipient: Hex;
    amount: string;
    encodedHex: string;
    digestHex: string;
    ethSignedHashHex: string;
    signatures: Array<{ signer: string; signatureHex: string }>;
  }>;
  solana: Array<{
    name: string;
    programId: string;
    outboundId: string;
    mint: string;
    recipient: string;
    amount: string;
    messageHex: string;
    signatures: Array<{ signer: string; signatureHex: string }>;
  }>;
  evmAddresses: Array<{ address: string; valid: boolean }>;
};
const idl = JSON.parse(
  readFileSync(join(ROOT, 'contracts/solana-bridge/idl/degen_bridge.json'), 'utf8'),
) as {
  instructions: Array<{ name: string; discriminator: number[] }>;
  accounts: Array<{ name: string; discriminator: number[] }>;
  events: Array<{ name: string; discriminator: number[] }>;
  errors: Array<{ code: number; name: string }>;
};
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const camel = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());

describe('EVM release payload', () => {
  it('matches every Go vector and recovers every signer', async () => {
    expect(vectors.domain).toBe(BRIDGE_RELEASE_DOMAIN);
    for (const v of vectors.evm) {
      const r = {
        chainId: BigInt(v.chainId),
        bridge: v.bridge,
        outboundId: BigInt(v.outboundId),
        token: v.token,
        recipient: v.recipient,
        amount: BigInt(v.amount),
      };
      expect(evm.evmReleaseEncoded(vectors.domain, r).slice(2), v.name).toBe(v.encodedHex);
      const digest = evm.evmReleaseDigest(vectors.domain, r);
      expect(digest.slice(2), v.name).toBe(v.digestHex);
      const hash = evm.evmEthSignedHash(digest);
      expect(hash.slice(2), v.name).toBe(v.ethSignedHashHex);
      for (const s of v.signatures) {
        expect(await recoverAddress({ hash, signature: `0x${s.signatureHex}` })).toBe(s.signer);
      }
    }
  });

  it('parses EIP-55 strictly like x/bridge', () => {
    for (const c of vectors.evmAddresses)
      expect(evm.isChecksumAddress(c.address), c.address).toBe(c.valid);
  });
});

describe('Solana release payload', () => {
  it('matches every Go vector and verifies every signature', () => {
    for (const v of vectors.solana) {
      const msg = sol.solanaReleaseMessage(vectors.domain, {
        programId: address(v.programId),
        outboundId: BigInt(v.outboundId),
        mint: address(v.mint),
        recipient: address(v.recipient),
        amount: BigInt(v.amount),
      });
      expect(hex(msg), v.name).toBe(v.messageHex);
      for (const s of v.signatures) {
        const pk = new sol.BorshWriter().pubkey(address(s.signer)).bytes();
        expect(ed25519.verify(Buffer.from(s.signatureHex, 'hex'), msg, pk)).toBe(true);
      }
    }
  });

  it('lays out one Ed25519 instruction with a shared message', () => {
    const v = vectors.solana[0]!;
    const msg = Buffer.from(v.messageHex, 'hex');
    const sigs = v.signatures.map((s) => ({
      publicKey: new sol.BorshWriter().pubkey(address(s.signer)).bytes(),
      signature: new Uint8Array(Buffer.from(s.signatureHex, 'hex')),
    }));
    const ix = sol.ed25519Instruction(sigs, msg);
    expect(ix.programAddress).toBe(sol.ED25519_PROGRAM);
    const d = ix.data!;
    const view = new DataView(d.buffer, d.byteOffset);
    expect(d[0]).toBe(3);
    for (let i = 0; i < 3; i++) {
      const o = 2 + i * 14;
      const [sigOff, sigIx, pkOff, pkIx, msgOff, msgLen, msgIx] = [0, 1, 2, 3, 4, 5, 6].map((k) =>
        view.getUint16(o + k * 2, true),
      );
      expect([sigIx, pkIx, msgIx]).toEqual([0xffff, 0xffff, 0xffff]);
      const pk = d.slice(pkOff, pkOff! + 32);
      const sig = d.slice(sigOff, sigOff! + 64);
      const m = d.slice(msgOff, msgOff! + msgLen!);
      expect(ed25519.verify(sig, m, pk)).toBe(true);
    }
    expect(() => sol.ed25519Instruction([], msg)).toThrow();
  });
});

describe('Solana program interface', () => {
  it('discriminators and error codes match the committed IDL', () => {
    for (const ix of idl.instructions) {
      const key = camel(ix.name) as keyof typeof sol.DISCRIMINATORS.ix;
      expect([...sol.DISCRIMINATORS.ix[key]], ix.name).toEqual(ix.discriminator);
    }
    expect(Object.keys(sol.DISCRIMINATORS.ix)).toHaveLength(idl.instructions.length);
    for (const a of idl.accounts) {
      expect([
        ...sol.DISCRIMINATORS.account[a.name as keyof typeof sol.DISCRIMINATORS.account],
      ]).toEqual(a.discriminator);
    }
    for (const e of idl.events.filter((x) => x.name in sol.DISCRIMINATORS.event)) {
      expect([
        ...sol.DISCRIMINATORS.event[e.name as keyof typeof sol.DISCRIMINATORS.event],
      ]).toEqual(e.discriminator);
    }
    for (const e of idl.errors) expect(sol.programErrorName(e.code)).toBe(e.name);
  });

  it('attributes Deposited events to the program through the invoke stack', () => {
    const program = address('HvMTjswZ5rN3hn6wNrQpTE3hhf75FoSxWMLfdWzvmkch');
    const other = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
    const ev = (nonce: bigint) =>
      getBase64Decoder().decode(
        new sol.BorshWriter()
          .raw(sol.DISCRIMINATORS.event.Deposited)
          .u64(nonce)
          .pubkey(sol.SOLANA_NATIVE)
          .pubkey(other)
          .string('maw1vewsdxxmeraett7ztsaym88jsrv85kzm09u76l')
          .u64(5n)
          .bytes(),
      );
    const logs = [
      `Program ${program} invoke [1]`,
      `Program ${other} invoke [2]`,
      `Program data: ${ev(99n)}`,
      `Program ${other} success`,
      `Program data: ${ev(1n)}`,
      `Program ${program} success`,
      `Program ${other} invoke [1]`,
      `Program data: ${ev(98n)}`,
      `Program ${other} success`,
      `Program ${program} invoke [1]`,
      `Program data: not-base64!!`,
      `Program data: ${ev(2n)}`,
      `Program ${program} success`,
    ];
    expect(sol.parseDepositedEvents(logs, program).map((e) => e.nonce)).toEqual([1n, 2n]);
  });

  it('decodes a config written in Borsh', () => {
    const k = address('HvMTjswZ5rN3hn6wNrQpTE3hhf75FoSxWMLfdWzvmkch');
    const w = new sol.BorshWriter()
      .raw(sol.DISCRIMINATORS.account.Config)
      .pubkey(k)
      .u8(0)
      .pubkey(k)
      .bool(true)
      .u8(2)
      .u64(42n)
      .u8(255)
      .string('DEGEN_BRIDGE_V1')
      .string('maw');
    w.vec([k, k], (x) => void w.pubkey(x));
    expect(sol.decodeConfig(w.bytes())).toEqual({
      admin: k,
      pendingAdmin: null,
      guardian: k,
      paused: true,
      threshold: 2,
      depositNonce: 42n,
      bump: 255,
      domain: 'DEGEN_BRIDGE_V1',
      recipientPrefix: 'maw',
      attesters: [k, k],
    });
    expect(() => sol.decodeAsset(w.bytes())).toThrow(/not a Asset/);
  });
});

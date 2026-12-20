/**
 * A Keplr stand-in for E2E: `window.keplr` in the page, keys and signatures in the Node test
 * process (SDK LocalSigner over the TEST ONLY public mnemonics of the localnet). The page sees the
 * same calls a real extension answers: suggestChain, enable, getKey, an offline direct signer and
 * ADR-036 `signArbitrary`. Nothing here ever touches a real key.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { BrowserContext } from '@playwright/test';
import { LocalSigner, fromBase64, toBase64 } from '@degen/sdk';

export type TestAccount = 'ALICE' | 'BOB' | 'FAUCET' | 'TREASURY_OP';

const DEFAULT_MNEMONICS = fileURLToPath(
  new URL('../../../chain/scripts/genesis/test-mnemonics.env', import.meta.url),
);

/** TEST ONLY public mnemonics, read from the env file (never copied into the test code). */
export function loadMnemonics(
  file = process.env.E2E_MNEMONICS_FILE || DEFAULT_MNEMONICS,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^MNEMONIC_([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m?.[1] && m[2]) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

export function signerFor(account: TestAccount, mnemonics = loadMnemonics()): LocalSigner {
  const m = mnemonics[account];
  if (!m) throw new Error(`MNEMONIC_${account} is missing in the test mnemonics file`);
  return LocalSigner.fromMnemonic(m);
}

interface WireSignDoc {
  bodyBytes: string;
  authInfoBytes: string;
  chainId: string;
  accountNumber: string;
}

/** Installs the stand-in into every page of the context. */
export async function installKeplr(context: BrowserContext, signer: LocalSigner): Promise<void> {
  await context.exposeFunction('__e2eKeplrAccount', () => ({
    address: signer.address,
    pubKey: toBase64(signer.pubkey),
  }));
  await context.exposeFunction(
    '__e2eKeplrSignDirect',
    async (address: string, doc: WireSignDoc) => {
      const r = await signer.signDirect(address, {
        bodyBytes: fromBase64(doc.bodyBytes),
        authInfoBytes: fromBase64(doc.authInfoBytes),
        chainId: doc.chainId,
        accountNumber: BigInt(doc.accountNumber),
      });
      return r.signature;
    },
  );
  await context.exposeFunction('__e2eKeplrSignArbitrary', async (address: string, data: string) => {
    if (address !== signer.address) throw new Error(`cannot sign for ${address}`);
    const r = await signer.signArbitrary(data);
    return {
      pub_key: { type: 'tendermint/PubKeySecp256k1', value: r.pubKey },
      signature: r.signatureBase64,
    };
  });
  await context.addInitScript(() => {
    type Bridge = {
      __e2eKeplrAccount: () => Promise<{ address: string; pubKey: string }>;
      __e2eKeplrSignDirect: (a: string, d: unknown) => Promise<unknown>;
      __e2eKeplrSignArbitrary: (a: string, d: string) => Promise<unknown>;
    };
    const w = window as unknown as Bridge & { keplr?: unknown };
    const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const toB64 = (u: Uint8Array) => {
      let s = '';
      for (const b of u) s += String.fromCharCode(b);
      return btoa(s);
    };
    let cached: { address: string; pubKey: string } | null = null;
    const account = async () => (cached ??= await w.__e2eKeplrAccount());
    const offline = {
      getAccounts: async () => {
        const a = await account();
        return [{ address: a.address, algo: 'secp256k1', pubkey: fromB64(a.pubKey) }];
      },
      signDirect: async (
        signer: string,
        doc: {
          bodyBytes: Uint8Array;
          authInfoBytes: Uint8Array;
          chainId: string;
          accountNumber: bigint;
        },
      ) => {
        const signature = await w.__e2eKeplrSignDirect(signer, {
          bodyBytes: toB64(doc.bodyBytes),
          authInfoBytes: toB64(doc.authInfoBytes),
          chainId: doc.chainId,
          accountNumber: String(doc.accountNumber),
        });
        return { signed: doc, signature };
      },
    };
    w.keplr = {
      experimentalSuggestChain: async () => undefined,
      enable: async () => undefined,
      disable: async () => undefined,
      getKey: async () => {
        const a = await account();
        return {
          name: '',
          algo: 'secp256k1',
          bech32Address: a.address,
          pubKey: fromB64(a.pubKey),
          isNanoLedger: false,
        };
      },
      getOfflineSigner: () => offline,
      getOfflineSignerAuto: async () => offline,
      getOfflineSignerOnlyAmino: () => {
        throw new Error('amino signing is not emulated');
      },
      signArbitrary: async (_chainId: string, signer: string, data: string | Uint8Array) =>
        w.__e2eKeplrSignArbitrary(signer, typeof data === 'string' ? data : toB64(data)),
    };
  });
}

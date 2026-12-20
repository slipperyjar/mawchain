---
title: Wallet provider
description: The window.degen interface of the network wallet, discovery events and permissions.
---

{{short}} Wallet injects `window.degen`. The web wallet implements the same interface through a popup and
`postMessage`. Most apps should use the SDK's `connectWallet('degen')`, which wraps all of this.

```ts
interface EncodeObjectJson {
  typeUrl: string;
  value: Record<string, unknown>; // proto3 JSON, camelCase
}

interface DegenProvider {
  readonly isDegen: true;
  readonly version: string;
  connect(opts?: {
    chainId?: string;
  }): Promise<{ address: string; pubKey: string; name: string | null }>;
  disconnect(): Promise<void>;
  getAccount(): Promise<{ address: string; pubKey: string; name: string | null } | null>;
  signAndBroadcast(req: {
    msgs: EncodeObjectJson[];
    memo?: string;
    fee?: 'auto' | { amount: Array<{ denom: string; amount: string }>; gas: string };
  }): Promise<{ txHash: string; code: number; height: number | null; rawLog: string | null }>;
  signDirect(req: {
    signDocBase64: string;
  }): Promise<{ signatureBase64: string; signedBase64: string }>;
  signArbitrary(req: { data: string }): Promise<{ signatureBase64: string; pubKey: string }>; // ADR-036
  on(
    event: 'accountChanged' | 'disconnect' | 'chainChanged',
    cb: (payload: unknown) => void,
  ): () => void;
}
```

`pubKey` is a base64 compressed secp256k1 key; `name` is the primary name of the address, if any.

## Discovery

The extension announces itself with an event, in the spirit of EIP-6963, so several wallets can
coexist:

```ts
window.addEventListener('degen:announceProvider', (e) => {
  const { info, provider } = (e as CustomEvent).detail; // info: { name, icon, rdns }
  register(info, provider);
});
window.dispatchEvent(new Event('degen:requestProvider'));
```

## Permissions and safeguards

- `connect` asks the user to allow your origin. Users can revoke connected sites in the wallet
  settings.
- The wallet decodes **every** message into plain words before signing. A message type it does not
  know is shown with a red "Unknown message" warning, so send only standard and `{{codename}}.*`
  messages.
- Send your app's memo tag (see [Memo tags](/developers/memo/)).

## Keplr and Leap

`connectWallet('keplr' | 'leap')` calls `experimentalSuggestChain` with the network's chain info
first; see [Add the network to a wallet](/developers/add-network/). On Ledger accounts it signs in
amino mode.

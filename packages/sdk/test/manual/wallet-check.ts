/**
 * Manual check of the Keplr / Leap path (P05 definition of done): connect with the chain info of
 * 01 §16, an ADR-036 sign-in signature verified by `verifyAdr036`, and a 1 udegen transfer to self
 * in auto, direct or amino-only mode. A test page, not an app: `pnpm --filter @degen/sdk wallet-check`.
 * Every string shown is set with textContent.
 */
import {
  DENOM,
  DegenClient,
  ENVS,
  TxError,
  buildSignInMessage,
  connectWallet,
  getNetwork,
  isAddress,
  msgs,
  randomBytes,
  toHex,
  verifyAdr036,
  type DegenEnv,
  type Signer,
} from '../../src/index.ts';

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} is missing`);
  return node as T;
};
const envSelect = el<HTMLSelectElement>('env');
const kindSelect = el<HTMLSelectElement>('kind');
const modeSelect = el<HTMLSelectElement>('mode');
const connectBtn = el<HTMLButtonElement>('connect');
const signBtn = el<HTMLButtonElement>('sign');
const sendBtn = el<HTMLButtonElement>('send');
const logList = el<HTMLOListElement>('log');

for (const env of ENVS) {
  const opt = document.createElement('option');
  opt.value = env;
  opt.textContent = env;
  envSelect.append(opt);
}
envSelect.value = 'local';

let signer: Signer | null = null;

function log(result: 'pass' | 'fail' | 'info', text: string): void {
  const li = document.createElement('li');
  li.className = result;
  li.textContent = `${result === 'info' ? 'INFO' : result.toUpperCase()} ${text}`;
  logList.append(li);
}

function errorText(e: unknown): string {
  if (e instanceof TxError) return `${e.title}: ${e.message}`;
  return e instanceof Error ? e.message : String(e);
}

async function step(btn: HTMLButtonElement, run: () => Promise<void>): Promise<void> {
  btn.disabled = true;
  try {
    await run();
  } catch (e) {
    log('fail', errorText(e));
  } finally {
    btn.disabled = false;
  }
}

connectBtn.addEventListener('click', () =>
  step(connectBtn, async () => {
    const env = envSelect.value as DegenEnv;
    const kind = kindSelect.value as 'keplr' | 'leap';
    const signMode = modeSelect.value as 'auto' | 'direct' | 'amino';
    const client = new DegenClient({ network: getNetwork(env) });
    signer = await connectWallet(kind, { client, appId: 'wallet', signMode });
    const account = await signer.getAccount();
    log(isAddress(account.address) ? 'pass' : 'fail', `connected ${account.address}`);
    log('info', `chain ${client.network.chainId}, mode ${signMode}`);
    const balance = await client.getBalance(account.address, DENOM.base);
    log('info', `balance ${balance} ${DENOM.base}`);
    signBtn.disabled = false;
    sendBtn.disabled = false;
  }),
);

signBtn.addEventListener('click', () =>
  step(signBtn, async () => {
    if (!signer) throw new Error('Connect first');
    const account = await signer.getAccount();
    const message = buildSignInMessage({
      host: location.host,
      address: account.address,
      nonce: toHex(randomBytes(16)),
      issued: new Date().toISOString(),
    });
    const sig = await signer.signArbitrary(message);
    const ok = verifyAdr036({
      address: account.address,
      pubKey: sig.pubKey,
      signatureBase64: sig.signatureBase64,
      data: message,
    });
    log(ok ? 'pass' : 'fail', 'ADR-036 signature verifies with verifyAdr036');
  }),
);

sendBtn.addEventListener('click', () =>
  step(sendBtn, async () => {
    if (!signer) throw new Error('Connect first');
    const { address } = await signer.getAccount();
    const msg = msgs.bank.send({
      from: address,
      to: address,
      amount: [{ denom: DENOM.base, amount: '1' }],
    });
    const r = await signer.signAndBroadcast([msg]);
    log(r.code === 0 ? 'pass' : 'fail', `tx ${r.txHash} code ${r.code} height ${r.height ?? '-'}`);
  }),
);

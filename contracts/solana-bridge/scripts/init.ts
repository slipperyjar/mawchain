/**
 * Initializes a deployed degen_bridge program and registers the assets of packages/config/bridge.json
 * (services/bridge-attester/SETUP.md §4). Idempotent: an existing config or asset is left alone and reported.
 *
 *   BRIDGE_ENV=devnet ADMIN_KEYPAIR=~/keys/bridge-admin.json BRIDGE_GUARDIAN=<pubkey> \
 *   BRIDGE_ATTESTERS=<pubkey1>,<pubkey2>,<pubkey3> BRIDGE_THRESHOLD=2 pnpm --filter @degen/solana-bridge init
 *
 * Env: BRIDGE_ENV (devnet | testnet | local), BRIDGE_CHAIN (default: the Solana chain of that set), ADMIN_KEYPAIR
 * (solana-keygen JSON file; pays and becomes the program admin), BRIDGE_GUARDIAN, BRIDGE_ATTESTERS (in the order of
 * x/bridge params), BRIDGE_THRESHOLD, SOLANA_RPC (default: the chain's rpc in bridge.json). The program id is the
 * chain's `bridgeAddress` in bridge.json: deploy first, write it there, then run this.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import {
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit';
import { BECH32, BRIDGE_RELEASE_DOMAIN, bridgeNetwork, type DegenEnv } from '@degen/config';
import { solana as sol } from '@degen/bridge-kit';

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is required (see the header of this script)`);
  return v;
}

const env = need('BRIDGE_ENV') as DegenEnv;
const net = bridgeNetwork(env);
const chainId = process.env.BRIDGE_CHAIN ?? net.chains.find((c) => c.kind === 'solana')?.id;
const chain = net.chains.find((c) => c.id === chainId && c.kind === 'solana');
if (!chain) throw new Error(`no Solana chain ${chainId ?? ''} in bridge.json (${env})`);
if (!chain.bridgeAddress)
  throw new Error(`${chain.id}: set bridgeAddress in bridge.json to the deployed program id first`);
const program = address(chain.bridgeAddress);
const rpc = createSolanaRpc(process.env.SOLANA_RPC ?? chain.rpc);

const attesters = need('BRIDGE_ATTESTERS')
  .split(',')
  .map((s) => address(s.trim()));
const threshold = Number(need('BRIDGE_THRESHOLD'));
if (!Number.isInteger(threshold) || threshold < 1 || threshold > attesters.length)
  throw new Error('BRIDGE_THRESHOLD must be an integer between 1 and the number of attesters');
const guardian = address(need('BRIDGE_GUARDIAN'));

const keyPath = need('ADMIN_KEYPAIR').replace(/^~(?=\/)/, homedir());
const admin = await createKeyPairSignerFromBytes(
  Uint8Array.from(JSON.parse(readFileSync(keyPath, 'utf8')) as number[]),
);

async function exists(a: Address): Promise<boolean> {
  return (
    (await rpc.getAccountInfo(a, { encoding: 'base64', commitment: 'confirmed' }).send()).value !==
    null
  );
}

async function send(payer: KeyPairSigner, ixs: Instruction[]): Promise<string> {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const tx = await signTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(payer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(ixs, m),
    ),
  );
  const sig = getSignatureFromTransaction(tx);
  await rpc.sendTransaction(getBase64EncodedWireTransaction(tx), { encoding: 'base64' }).send();
  for (let i = 0; i < 120; i++) {
    const st = (await rpc.getSignatureStatuses([sig]).send()).value[0];
    if (st?.err)
      throw new Error(
        `transaction ${sig} failed: ${JSON.stringify(st.err, (_, v) => (typeof v === 'bigint' ? v.toString() : v))}`,
      );
    if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized')
      return sig;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`transaction ${sig} did not confirm in 60 s`);
}

const info = await rpc.getAccountInfo(program, { encoding: 'base64' }).send();
if (!info.value?.executable) throw new Error(`${program} is not a deployed program on ${chain.id}`);

if (await exists(await sol.findConfigPda(program))) {
  console.log(`config exists: initialize skipped (rotate attesters with set_attesters, runbook)`);
} else {
  const sig = await send(admin, [
    await sol.initializeIx(program, admin, {
      domain: BRIDGE_RELEASE_DOMAIN,
      recipientPrefix: BECH32.accAddr,
      guardian,
      attesters,
      threshold,
    }),
  ]);
  console.log(
    `initialized: admin ${admin.address}, guardian ${guardian}, ${threshold} of ${attesters.length} (${sig})`,
  );
}

for (const a of net.assets.filter((x) => x.chain === chain.id)) {
  const mint = address(a.address);
  if (await exists(await sol.findAssetPda(program, mint))) {
    console.log(`${a.symbol}: already registered`);
    continue;
  }
  if (mint !== sol.SOLANA_NATIVE && !(await exists(mint))) {
    console.error(
      `${a.symbol}: mint ${mint} does not exist on ${chain.id}; fix bridge.json, skipped`,
    );
    process.exitCode = 1;
    continue;
  }
  const sig = await send(admin, [
    await sol.registerAssetIx(program, admin, mint, {
      enabled: true,
      minAmount: BigInt(a.minAmount),
      maxPerTx: BigInt(a.maxPerTx),
      dailyLimit: BigInt(a.dailyLimit),
    }),
  ]);
  console.log(`${a.symbol}: registered (${sig})`);
}

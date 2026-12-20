/**
 * One-time setup of a fresh stand, run by `stand.ts up` after the nodes are healthy and before the
 * attesters start:
 *   EVM     DegenBridge + TestToken through the documented Foundry deploy script; gas for relayers,
 *           the guardian and the user (anvil_setBalance); test USDC for the user
 *   Solana  SOL for every key (airdrop), the local USDC mint, program initialize + assets, user USDC
 *   Degen   DEGEN for the attester operators and the guardian (from the localnet faucet key)
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createTransactionMessage,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type Rpc,
  type SolanaRpcApi,
} from '@solana/kit';
import { createPublicClient, createWalletClient, getAddress, http, parseAbi, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { BECH32, BRIDGE_RELEASE_DOMAIN, DENOM, bridgeNetwork } from '@degen/config';
import { DegenClient, LocalSigner, TxManager, msgs } from '@degen/sdk';
import { solana as sol } from '@degen/bridge-kit';
import {
  ANVIL_DEPLOYER_KEY,
  ATTESTERS,
  FAUCET_MNEMONIC,
  GUARDIAN,
  THRESHOLD,
  USER,
  solanaSecret,
} from './keys.ts';
import { REPO_ROOT, type StandEndpoints } from './stand-env.ts';

const log = (msg: string) => console.log(`[stand] ${msg}`);

// ------------------------------------------------------------------------------------------------ EVM

const TEST_TOKEN_ABI = parseAbi(['function mint(address to, uint256 amount)']);

export function evmChain() {
  const c = bridgeNetwork('local').chains.find((x) => x.kind === 'evm');
  if (!c?.bridgeAddress || !c.evmChainId) throw new Error('bridge.json has no local EVM network');
  return c;
}

export function usdcOn(chainId: string) {
  const a = bridgeNetwork('local').assets.find((x) => x.chain === chainId && x.symbol === 'USDC');
  if (!a) throw new Error(`bridge.json has no local USDC on ${chainId}`);
  return a;
}

export async function setupEvm(ep: StandEndpoints): Promise<void> {
  const c = evmChain();
  log('EVM: deploying DegenBridge with script/Deploy.s.sol');
  const forge = spawnSync(
    'forge',
    [
      'script',
      'script/Deploy.s.sol',
      '--rpc-url',
      ep.evmRpc,
      '--broadcast',
      '--slow',
      ...(process.env.FOUNDRY_OFFLINE ? ['--offline'] : []),
    ],
    {
      cwd: join(REPO_ROOT, 'contracts/evm-bridge'),
      stdio: 'inherit',
      env: {
        ...process.env,
        DEPLOYER_PRIVATE_KEY: ANVIL_DEPLOYER_KEY,
        BRIDGE_ENV: 'local',
        BRIDGE_CHAIN: c.id,
        BRIDGE_GUARDIAN: GUARDIAN.evm,
        BRIDGE_ATTESTERS: ATTESTERS.map((a) => a.evmSigner).join(','),
        BRIDGE_THRESHOLD: String(THRESHOLD),
      },
    },
  );
  if (forge.status !== 0)
    throw new Error('forge script failed (is anvil fresh? see the output above)');

  const pub = createPublicClient({ transport: http(ep.evmRpc) });
  const code = await pub.getCode({ address: getAddress(c.bridgeAddress as string) });
  if (!code || code === '0x') throw new Error('DegenBridge is not at the bridge.json address');

  const fund = async (who: Hex) =>
    pub.request({
      method: 'anvil_setBalance' as never,
      params: [who, '0x3635C9ADC5DEA00000'] as never, // 1000 ETH
    });
  for (const a of ATTESTERS) await fund(a.relayerEvm);
  await fund(GUARDIAN.evm);
  await fund(USER.evm);

  const deployer = createWalletClient({
    account: privateKeyToAccount(ANVIL_DEPLOYER_KEY),
    transport: http(ep.evmRpc),
  });
  const usdc = usdcOn(c.id);
  const hash = await deployer.writeContract({
    chain: null,
    address: getAddress(usdc.address),
    abi: TEST_TOKEN_ABI,
    functionName: 'mint',
    args: [USER.evm, 1_000_000n * 10n ** BigInt(usdc.decimals)],
  });
  await pub.waitForTransactionReceipt({ hash });
  log('EVM: bridge deployed, relayers, guardian and user funded');
}

// ------------------------------------------------------------------------------------------------ Solana

export function solanaChain() {
  const c = bridgeNetwork('local').chains.find((x) => x.kind === 'solana');
  if (!c?.bridgeAddress) throw new Error('bridge.json has no local Solana network');
  return c;
}

const keypairFile = (rel: string) =>
  Uint8Array.from(JSON.parse(readFileSync(join(REPO_ROOT, rel), 'utf8')) as number[]);

/** The local USDC mint key (TEST ONLY, committed with the program keypair). */
export const LOCAL_USDC_MINT_KEYPAIR = 'contracts/solana-bridge/keys/local-usdc-mint-keypair.json';

export async function signerOf(seed: Uint8Array): Promise<KeyPairSigner> {
  return createKeyPairSignerFromBytes(solanaSecret(seed));
}

export async function sendSolana(
  rpc: Rpc<SolanaRpcApi>,
  payer: KeyPairSigner,
  ixs: Instruction[],
): Promise<string> {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = await signTransactionMessageWithSigners(msg);
  const sig = getSignatureFromTransaction(tx);
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(tx), {
      encoding: 'base64',
      preflightCommitment: 'confirmed',
    })
    .send();
  for (let i = 0; i < 120; i++) {
    const st = (await rpc.getSignatureStatuses([sig]).send()).value[0];
    if (st?.err)
      throw new Error(
        `solana tx ${sig} failed: ${JSON.stringify(st.err, (_, v) => (typeof v === 'bigint' ? v.toString() : v))}`,
      );
    if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized')
      return sig;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`solana tx ${sig} did not confirm`);
}

async function airdrop(rpc: Rpc<SolanaRpcApi>, to: Address, sol: bigint): Promise<void> {
  const sig = await rpc
    .requestAirdrop(to, lamports(sol * 1_000_000_000n), { commitment: 'confirmed' })
    .send();
  for (let i = 0; i < 120; i++) {
    const st = (await rpc.getSignatureStatuses([sig]).send()).value[0];
    if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`airdrop to ${to} did not confirm`);
}

/** Signer account meta: the signer rides along so signTransactionMessageWithSigners finds it. */
const signerMeta = (s: KeyPairSigner, writable: boolean) => ({
  address: s.address,
  role: writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER,
  signer: s,
});

const addressEncoder = getAddressEncoder();
const addressBytes = (a: Address) => new Uint8Array(addressEncoder.encode(a));

const u64 = (v: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
};

/** SystemProgram.CreateAccount + SPL InitializeMint2 (no freeze authority). */
async function createMintIxs(
  rpc: Rpc<SolanaRpcApi>,
  payer: KeyPairSigner,
  mint: KeyPairSigner,
  decimals: number,
): Promise<Instruction[]> {
  const space = 82n;
  const rent = await rpc.getMinimumBalanceForRentExemption(space).send();
  const create = new Uint8Array(52);
  const dv = new DataView(create.buffer);
  dv.setUint32(0, 0, true);
  dv.setBigUint64(4, rent, true);
  dv.setBigUint64(12, space, true);
  create.set(addressBytes(sol.TOKEN_PROGRAM), 20);
  const init = new Uint8Array(1 + 1 + 32 + 1);
  init[0] = 20;
  init[1] = decimals;
  init.set(addressBytes(payer.address), 2);
  init[34] = 0;
  return [
    {
      programAddress: sol.SYSTEM_PROGRAM,
      accounts: [signerMeta(payer, true), signerMeta(mint, true)],
      data: create,
    },
    {
      programAddress: sol.TOKEN_PROGRAM,
      accounts: [{ address: mint.address, role: AccountRole.WRITABLE }],
      data: init,
    },
  ];
}

/** SPL MintTo. */
function mintToIx(
  mint: Address,
  dest: Address,
  authority: KeyPairSigner,
  amount: bigint,
): Instruction {
  const data = new Uint8Array(9);
  data[0] = 7;
  data.set(u64(amount), 1);
  return {
    programAddress: sol.TOKEN_PROGRAM,
    accounts: [
      { address: mint, role: AccountRole.WRITABLE },
      { address: dest, role: AccountRole.WRITABLE },
      signerMeta(authority, false),
    ],
    data,
  };
}

export async function setupSolana(ep: StandEndpoints): Promise<void> {
  const c = solanaChain();
  const rpc = createSolanaRpc(ep.solanaRpc);
  const program = address(c.bridgeAddress as string);
  const info = await rpc.getAccountInfo(program, { encoding: 'base64' }).send();
  if (!info.value?.executable) throw new Error(`the bridge program is not loaded at ${program}`);

  const admin = await signerOf(GUARDIAN.solanaSeed);
  const relayers = await Promise.all(ATTESTERS.map((a) => signerOf(a.relayerSolanaSeed)));
  const user = await signerOf(USER.solanaSeed);
  log('Solana: airdrops');
  for (const k of [admin, user, ...relayers]) await airdrop(rpc, k.address, 100n);

  const usdc = usdcOn(c.id);
  const mint = await createKeyPairSignerFromBytes(keypairFile(LOCAL_USDC_MINT_KEYPAIR));
  if (mint.address !== usdc.address)
    throw new Error('local USDC mint keypair differs from bridge.json');
  log('Solana: USDC mint, program initialize, assets');
  await sendSolana(rpc, admin, await createMintIxs(rpc, admin, mint, usdc.decimals));
  const ata = await sol.findAta(user.address, mint.address);
  await sendSolana(rpc, admin, [
    await sol.createAtaIdempotentIx(admin, user.address, mint.address),
    mintToIx(mint.address, ata, admin, 1_000_000n * 10n ** BigInt(usdc.decimals)),
  ]);
  await sendSolana(rpc, admin, [
    await sol.initializeIx(program, admin, {
      domain: BRIDGE_RELEASE_DOMAIN,
      recipientPrefix: BECH32.accAddr,
      guardian: admin.address,
      attesters: ATTESTERS.map((a) => address(a.solanaSigner)),
      threshold: THRESHOLD,
    }),
  ]);
  for (const a of bridgeNetwork('local').assets.filter((x) => x.chain === c.id)) {
    await sendSolana(rpc, admin, [
      await sol.registerAssetIx(program, admin, address(a.address), {
        enabled: true,
        minAmount: BigInt(a.minAmount),
        maxPerTx: BigInt(a.maxPerTx),
        dailyLimit: BigInt(a.dailyLimit),
      }),
    ]);
  }
  // Attesters read the program at `finalized`: start them once the config is final.
  const config = await sol.findConfigPda(program);
  for (let i = 0; i < 120; i++) {
    const v = await rpc
      .getAccountInfo(config, { encoding: 'base64', commitment: 'finalized' })
      .send();
    if (v.value) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  log('Solana: program initialized (admin = guardian key)');
}

// ------------------------------------------------------------------------------------------------ Degen

export async function setupDegen(ep: StandEndpoints): Promise<void> {
  const client = new DegenClient({ network: ep.degenNetwork });
  const faucet = LocalSigner.fromMnemonic(FAUCET_MNEMONIC);
  const tx = new TxManager({ client, signer: faucet, appId: 'faucet', pollIntervalMs: 250 });
  const to = [...ATTESTERS.map((a) => a.operator), GUARDIAN.address];
  const r = await tx.send(
    to.map((addr) =>
      msgs.bank.send({
        from: faucet.address,
        to: addr,
        amount: [{ denom: DENOM.base, amount: (1000n * 10n ** BigInt(DENOM.exponent)).toString() }],
      }),
    ),
  );
  if (r.code !== 0) throw new Error(`funding attesters failed: ${r.rawLog}`);
  log('Degen: 1000 DEGEN to each attester operator and the guardian');
}

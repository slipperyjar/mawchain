/**
 * Chain load generator (P19 §3): many local wallets send a mixed profile of launchpad buys and
 * sells, AMM swaps and bank sends at a constant rate, and the run records block time, mempool
 * size, CheckTx and DeliverTx rejections and (for a local node) CPU and disk growth.
 *
 *   pnpm --filter @degen/security-load chain -- --tps 200 --duration 1800 --wallets 600
 *
 * Environment:
 *   DEGEN_ENV             local (default) | devnet. The testnet is refused: load it only through
 *                         a scheduled drill on devnet.
 *   LOAD_FUNDER_MNEMONIC  funded key that pays for the setup. On local it defaults to the PUBLIC
 *                         test key `alice` (chain/scripts/genesis/test-mnemonics.env).
 *   LOAD_RPC, LOAD_REST   endpoint overrides.
 *
 * The load wallets come from a fresh random mnemonic held only in memory for the run. Every tx
 * carries the memo tag of the terminal plus `load=p19`, so indexer analytics can drop it.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DENOM, TA_VANITY_SUFFIX, parseEnv, type DegenEnv } from '@degen/config';
import {
  DegenClient,
  GasCache,
  LocalSigner,
  TxError,
  TxManager,
  denomFromTA,
  getNetwork,
  grindSalt,
  msgs,
  type EncodeObject,
} from '@degen/sdk';
import { Counter, due, nth, parseMix, pickWeighted, summarize } from './stats.ts';

const KINDS = ['buy', 'sell', 'swap', 'send'] as const;
type Kind = (typeof KINDS)[number];

// `pnpm run chain -- --flag` forwards the `--` itself: drop it so the flags are parsed.
const argv = process.argv.slice(2);
const { values: args } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    tps: { type: 'string', default: '200' },
    duration: { type: 'string', default: '1800' },
    wallets: { type: 'string', default: '600' },
    mix: { type: 'string', default: 'buy:40,sell:20,swap:25,send:15' },
    'node-pid': { type: 'string' },
    'node-home': { type: 'string' },
    out: { type: 'string' },
  },
});

const env: DegenEnv = parseEnv(process.env['DEGEN_ENV'] ?? 'local') ?? 'local';
if (env === 'testnet') {
  console.error('refusing to load the public testnet: run on local or devnet');
  process.exit(2);
}
const TPS = Number(args.tps);
const DURATION_S = Number(args.duration);
const WALLETS = Number(args.wallets);
const MIX = parseMix(args.mix ?? '', KINDS);
for (const [n, v] of [
  ['tps', TPS],
  ['duration', DURATION_S],
  ['wallets', WALLETS],
] as const) {
  if (!Number.isInteger(v) || v <= 0) throw new Error(`--${n} must be a positive integer`);
}

const ONE = 10n ** BigInt(DENOM.exponent);
const repo = fileURLToPath(new URL('../../..', import.meta.url));

function funderMnemonic(): string {
  const fromEnv = process.env['LOAD_FUNDER_MNEMONIC'];
  if (fromEnv) return fromEnv;
  if (env !== 'local') throw new Error('LOAD_FUNDER_MNEMONIC is required outside the localnet');
  const file = readFileSync(join(repo, 'chain/scripts/genesis/test-mnemonics.env'), 'utf8');
  const m = /^MNEMONIC_ALICE="?([a-z ]+)"?$/m.exec(file);
  if (!m?.[1]) throw new Error('MNEMONIC_ALICE not found in test-mnemonics.env');
  return m[1];
}

const network = getNetwork(env, {
  ...(process.env['LOAD_RPC'] ? { rpc: process.env['LOAD_RPC'] } : {}),
  ...(process.env['LOAD_REST'] ? { rest: process.env['LOAD_REST'] } : {}),
});
const client = new DegenClient({ network, timeoutMs: 15_000 });
const gasCache = new GasCache();

async function rpc<T>(path: string): Promise<T> {
  const res = await fetch(`${network.rpc}${path}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const body = (await res.json()) as { result: T };
  return body.result;
}

interface Wallet {
  signer: LocalSigner;
  tx: TxManager;
  busy: boolean;
}

function manager(signer: LocalSigner): TxManager {
  return new TxManager({
    client,
    signer,
    address: signer.address,
    appId: 'trade',
    gasCache,
    pollIntervalMs: 500,
  });
}

const MEMO = { memoExtras: { load: 'p19' } } as const;

/** Sends and waits for inclusion; throws with the chain's reason. */
async function sendWait(tx: TxManager, m: EncodeObject[]): Promise<{ txHash: string }> {
  const r = await tx.send(m, { ...MEMO });
  return { txHash: r.txHash };
}

async function eventAttr(txHash: string, type: string, key: string): Promise<string> {
  const r = await rpc<{
    tx_result: {
      events: Array<{ type: string; attributes: Array<{ key: string; value: string }> }>;
    };
  }>(`/tx?hash=0x${txHash}`);
  for (const e of r.tx_result.events) {
    if (e.type !== type) continue;
    const a = e.attributes.find((x) => x.key === key);
    if (a) return a.value.replace(/^"|"$/g, '');
  }
  throw new Error(`tx ${txHash}: no ${type}.${key}`);
}

// ---------------------------------------------------------------- setup

async function setup(funder: Wallet, wallets: Wallet[]) {
  const me = funder.signer.address;
  const suffix = TA_VANITY_SUFFIX ?? '';
  console.log(`setup: funder ${me}, ${wallets.length} load wallets`);

  // 1. A coin on the bonding curve, with a dev buy that seeds every wallet with curve tokens.
  const curveSalt = await grindSalt(me, suffix);
  const create = msgs.launchpad.create({
    creator: me,
    salt: curveSalt.saltHex,
    symbol: 'LOADC',
    name: 'P19 load curve',
    devBuyQuote: (100n * ONE).toString(),
  });
  await sendWait(funder.tx, [create]);
  const curveTa = curveSalt.ta;
  const curveDenom = denomFromTA(curveTa);
  console.log(`setup: curve ${curveTa}`);

  // 2. A plain token and an AMM pool against the native coin.
  const tokSalt = await grindSalt(me, suffix);
  const supply = 1_000_000_000n * ONE;
  await sendWait(funder.tx, [
    msgs.token.createToken({
      creator: me,
      salt: tokSalt.saltHex,
      symbol: 'LOADT',
      name: 'P19 load token',
      decimals: DENOM.exponent,
      initialSupply: supply.toString(),
    }),
  ]);
  const tokenDenom = denomFromTA(tokSalt.ta);
  const ammParams = await client.getAmmParams();
  const feeBps = ammParams.allowedFeeTiers[0];
  if (feeBps === undefined) throw new Error('x/amm has no allowed fee tier');
  const created = await sendWait(funder.tx, [
    msgs.amm.createPool({
      creator: me,
      denomA: DENOM.base,
      amountA: (200_000n * ONE).toString(),
      denomB: tokenDenom,
      amountB: (200_000_000n * ONE).toString(),
      feeBps,
    }),
  ]);
  const poolId = await eventAttr(created.txHash, 'degen.amm.v1.EventPoolCreated', 'pool_id');
  console.log(`setup: token ${tokSalt.ta}, pool ${poolId} (fee ${feeBps} bps)`);

  // 3. Fund the wallets: native coin for fees and buys, curve tokens to sell, pool tokens to swap.
  const curveBal = BigInt(await client.getBalance(me, curveDenom));
  const curveEach = curveBal / BigInt(wallets.length) / 2n;
  const BATCH = 100;
  for (let i = 0; i < wallets.length; i += BATCH) {
    const part = wallets.slice(i, i + BATCH);
    const outputs = (denom: string, amount: bigint) =>
      part.map((w) => ({
        address: w.signer.address,
        coins: [{ denom, amount: amount.toString() }],
      }));
    const multi = (denom: string, amount: bigint): EncodeObject => ({
      typeUrl: '/cosmos.bank.v1beta1.MsgMultiSend',
      value: {
        inputs: [
          { address: me, coins: [{ denom, amount: (amount * BigInt(part.length)).toString() }] },
        ],
        outputs: outputs(denom, amount),
      },
    });
    await sendWait(funder.tx, [
      multi(DENOM.base, 200n * ONE),
      multi(curveDenom, curveEach),
      multi(tokenDenom, 100_000n * ONE),
    ]);
    console.log(`setup: funded ${Math.min(i + BATCH, wallets.length)}/${wallets.length}`);
  }
  return { curveTa, curveDenom, tokenDenom, poolId, curveEach };
}

// ---------------------------------------------------------------- metrics

interface BlockStat {
  height: number;
  time: number;
  txs: number;
  okTxs: number;
  failed: Counter;
  gasUsed: number;
}

function cpuTicks(pid: string): number | null {
  try {
    const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.split(' ') ?? [];
    return Number(f[11]) + Number(f[12]);
  } catch {
    return null;
  }
}

function dirBytes(dir: string): number {
  let total = 0;
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    const s = statSync(p);
    total += s.isDirectory() ? dirBytes(p) : s.size;
  }
  return total;
}

// ---------------------------------------------------------------- run

async function main() {
  const funderSigner = LocalSigner.fromMnemonic(funderMnemonic());
  const funder: Wallet = { signer: funderSigner, tx: manager(funderSigner), busy: false };
  const loadMnemonic = LocalSigner.generateMnemonic(256);
  const wallets: Wallet[] = Array.from({ length: WALLETS }, (_, index) => {
    const signer = LocalSigner.fromMnemonic(loadMnemonic, { index });
    return { signer, tx: manager(signer), busy: false };
  });
  const s = await setup(funder, wallets);

  const startHeight = Number(
    (await rpc<{ sync_info: { latest_block_height: string } }>('/status')).sync_info
      .latest_block_height,
  );
  const pid = args['node-pid'];
  const home = args['node-home'];
  const cpu0 = pid ? cpuTicks(pid) : null;
  const disk0 = home && existsSync(home) ? dirBytes(home) : null;

  const sent = new Counter();
  const checkTx = new Counter();
  const latency: number[] = [];
  const mempool: number[] = [];
  let started = 0;
  let starved = 0;
  let rr = 0;
  const t0 = Date.now();
  const end = t0 + DURATION_S * 1000;

  function build(kind: Kind, w: Wallet): EncodeObject {
    const me = w.signer.address;
    switch (kind) {
      case 'buy':
        return msgs.launchpad.buy({
          buyer: me,
          ta: s.curveTa,
          quoteIn: (ONE / 100n).toString(),
          minTokensOut: '0',
        });
      case 'sell':
        return msgs.launchpad.sell({
          seller: me,
          ta: s.curveTa,
          tokensIn: (s.curveEach / 400n || 1n).toString(),
          minQuoteOut: '0',
        });
      case 'swap': {
        const toToken = Math.random() < 0.5;
        return msgs.amm.swapExactIn({
          sender: me,
          routes: [{ poolId: s.poolId, denomOut: toToken ? s.tokenDenom : DENOM.base }],
          tokenIn: toToken
            ? { denom: DENOM.base, amount: (ONE / 20n).toString() }
            : { denom: s.tokenDenom, amount: (50n * ONE).toString() },
          minAmountOut: '0',
        });
      }
      case 'send': {
        const to = nth(wallets, Math.floor(Math.random() * wallets.length)).signer.address;
        return msgs.bank.send({
          from: me,
          to,
          amount: [{ denom: DENOM.base, amount: (ONE / 1000n).toString() }],
        });
      }
    }
  }

  async function fire(w: Wallet) {
    const kind = pickWeighted(MIX, Math.random());
    sent.add(kind);
    w.busy = true;
    const t = Date.now();
    try {
      await w.tx.send([build(kind, w)], { ...MEMO, waitForInclusion: false });
      checkTx.add('ok');
      latency.push(Date.now() - t);
    } catch (e) {
      if (e instanceof TxError)
        checkTx.add(`${e.codespace || 'sdk'}:${e.txCode} ${e.errorName ?? ''}`.trim());
      else checkTx.add(`client: ${(e as Error).message.slice(0, 60)}`);
    } finally {
      w.busy = false;
    }
  }

  const sampler = setInterval(() => {
    rpc<{ n_txs: string }>('/num_unconfirmed_txs')
      .then((r) => mempool.push(Number(r.n_txs)))
      .catch(() => undefined);
    const secs = Math.round((Date.now() - t0) / 1000);
    if (secs % 30 === 0)
      console.log(
        `t=${secs}s started=${started} checkTx=${JSON.stringify(checkTx.toJSON())} mempool=${mempool.at(-1) ?? '?'}`,
      );
  }, 1000);

  while (Date.now() < end) {
    let n = due(TPS, Date.now() - t0, started);
    while (n-- > 0) {
      let w: Wallet | undefined;
      for (let k = 0; k < wallets.length; k++) {
        const c = nth(wallets, (rr + k) % wallets.length);
        if (!c.busy) {
          w = c;
          rr = (rr + k + 1) % wallets.length;
          break;
        }
      }
      if (!w) {
        starved++;
        break;
      }
      started++;
      void fire(w);
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  clearInterval(sampler);
  // Let the mempool drain before reading the last blocks.
  for (let i = 0; i < 30; i++) {
    const r = await rpc<{ n_txs: string }>('/num_unconfirmed_txs');
    if (Number(r.n_txs) === 0) break;
    await new Promise((res) => setTimeout(res, 1000));
  }
  const endHeight = Number(
    (await rpc<{ sync_info: { latest_block_height: string } }>('/status')).sync_info
      .latest_block_height,
  );

  // Blocks of the run: time, tx count, DeliverTx failures.
  const blocks: BlockStat[] = [];
  for (let h = startHeight + 1; h <= endHeight; h++) {
    const [b, r] = await Promise.all([
      rpc<{ block: { header: { time: string }; data: { txs: string[] | null } } }>(
        `/block?height=${h}`,
      ),
      rpc<{ txs_results: Array<{ code: number; codespace: string; gas_used: string }> | null }>(
        `/block_results?height=${h}`,
      ),
    ]);
    const failed = new Counter();
    let ok = 0;
    let gas = 0;
    for (const t of r.txs_results ?? []) {
      gas += Number(t.gas_used);
      if (t.code === 0) ok++;
      else failed.add(`${t.codespace}:${t.code}`);
    }
    blocks.push({
      height: h,
      time: Date.parse(b.block.header.time),
      txs: b.block.data.txs?.length ?? 0,
      okTxs: ok,
      failed,
      gasUsed: gas,
    });
  }
  const intervals = blocks.slice(1).map((b, i) => b.time - nth(blocks, i).time);
  const deliverFailed = new Counter();
  for (const b of blocks)
    for (const [k, v] of Object.entries(b.failed.toJSON())) deliverFailed.add(k, v);
  const included = blocks.reduce((a, b) => a + b.txs, 0);
  const spanS =
    blocks.length > 1 ? (nth(blocks, blocks.length - 1).time - nth(blocks, 0).time) / 1000 : 0;
  const cpu1 = pid ? cpuTicks(pid) : null;
  const disk1 = home && existsSync(home) ? dirBytes(home) : null;

  const result = {
    env,
    chainId: network.chainId,
    startedAt: new Date(t0).toISOString(),
    target: { tps: TPS, durationS: DURATION_S, wallets: WALLETS, mix: MIX },
    sent: { total: started, byKind: sent.toJSON(), clientStarved: starved },
    checkTx: checkTx.toJSON(),
    broadcastMs: summarize(latency),
    blocks: {
      from: startHeight + 1,
      to: endHeight,
      count: blocks.length,
      intervalMs: summarize(intervals),
      txsPerBlock: summarize(blocks.map((b) => b.txs)),
      gasPerBlock: summarize(blocks.map((b) => b.gasUsed)),
    },
    included: {
      txs: included,
      ok: blocks.reduce((a, b) => a + b.okTxs, 0),
      deliverFailed: deliverFailed.toJSON(),
      tpsOverBlocks: spanS ? Math.round((included / spanS) * 10) / 10 : null,
    },
    mempool: summarize(mempool),
    node:
      pid || home
        ? {
            cpuSeconds: cpu0 !== null && cpu1 !== null ? Math.round((cpu1 - cpu0) / 100) : null,
            cpuCoresAvg:
              cpu0 !== null && cpu1 !== null
                ? Math.round(((cpu1 - cpu0) / 100 / DURATION_S) * 100) / 100
                : null,
            diskGrowthBytes: disk0 !== null && disk1 !== null ? disk1 - disk0 : null,
          }
        : 'see the node dashboards (P04 Grafana) for devnet',
  };
  const outDir = join(repo, 'security/load/results');
  mkdirSync(outDir, { recursive: true });
  const out = args.out ?? join(outDir, `chain-${env}-${TPS}tps-${DURATION_S}s-${t0}.json`);
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, null, 2));
  console.log(`saved ${out}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});

/**
 * Creates the soulbound collection of every badge that has none yet, with the badge minter key
 * (BADGE_MINTER_MNEMONIC): `transferable=false`, `admin_mint=true`, no mint phases, art and
 * metadata served by this app's functions. The salt is derived from the badge id, so a re-run finds
 * a collection created earlier instead of creating a second one.
 *
 *   pnpm --filter @degen/quests badges:create [--season s1]
 */
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseEnv, type DegenEnv } from '@degen/config';
import {
  DegenClient,
  LocalSigner,
  TxManager,
  deriveCollectionAddress,
  getNetwork,
  msgs,
} from '@degen/sdk';
import { chainBadgeBase } from '../netlify/lib/badges.ts';
import { fill } from '../netlify/lib/catalog.ts';
import { flag, openDb } from './env.ts';

export const badgeSalt = (id: string) => createHash('sha256').update(`quests-badge:${id}`).digest();

export interface CreateOptions {
  env: DegenEnv;
  mnemonic: string;
  season: string;
  rpcUrl?: string;
  restUrl?: string;
  log?: (line: string) => void;
}

/** Creates the missing collections and writes their addresses into `badges.collection`. */
export async function createBadgeCollections(
  sql: ReturnType<typeof openDb>,
  o: CreateOptions,
): Promise<Record<string, string>> {
  const log = o.log ?? console.log;
  const network = getNetwork(o.env, { rpc: o.rpcUrl, rest: o.restUrl });
  const client = new DegenClient({ network });
  const signer = LocalSigner.fromMnemonic(o.mnemonic);
  const tx = new TxManager({
    client,
    signer,
    address: signer.address,
    appId: 'quests',
    pollIntervalMs: 500,
  });
  const base = chainBadgeBase(o.env);
  const out: Record<string, string> = {};
  const badges = await sql<
    Array<{
      id: string;
      symbol: string;
      title: string;
      description: string;
      collection: string | null;
    }>
  >`
    select id, symbol, title, description, collection from badges
     where season_id = ${o.season} and active order by sort, id`;
  log(`minter ${signer.address} on ${o.env}; ${badges.length} badges in ${o.season}`);
  for (const b of badges) {
    if (b.collection) {
      log(`${b.id}: ${b.collection} (already set)`);
      out[b.id] = b.collection;
      continue;
    }
    const salt = badgeSalt(b.id);
    const address = deriveCollectionAddress(signer.address, salt);
    if (!(await client.getCollection(address))) {
      const r = await tx.send([
        msgs.nftlaunch.createCollection({
          creator: signer.address,
          salt,
          symbol: b.symbol,
          name: fill(b.title).slice(0, 64),
          description:
            `${fill(b.description)} Non-transferable testnet badge. No promised value.`.slice(
              0,
              1000,
            ),
          imageUri: `${base}/${b.id}/image.svg`,
          baseUri: `${base}/${b.id}/`,
          placeholderUri: `${base}/${b.id}/meta.json`,
          maxSupply: 100_000,
          royaltyBps: 0,
          transferable: false,
          adminMint: true,
          phases: [],
        }),
      ]);
      if (r.code !== 0) throw new Error(`${b.id}: create failed: ${r.rawLog}`);
      log(`${b.id}: created ${address} in ${r.txHash}`);
    } else {
      log(`${b.id}: found ${address} on chain`);
    }
    await sql`update badges set collection = ${address} where id = ${b.id}`;
    out[b.id] = address;
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const mnemonic = process.env['BADGE_MINTER_MNEMONIC']?.trim();
  if (!mnemonic) {
    console.error('Set BADGE_MINTER_MNEMONIC (apps/quests/.env or the environment).');
    process.exit(2);
  }
  const sql = openDb();
  try {
    await createBadgeCollections(sql, {
      env: parseEnv(process.env['DEGEN_ENV']) ?? 'local',
      mnemonic,
      season: flag('season') ?? 's1',
      rpcUrl: process.env['RPC_URL'] || undefined,
      restUrl: process.env['REST_URL'] || undefined,
    });
  } finally {
    await sql.end();
  }
}

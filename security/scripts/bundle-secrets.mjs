#!/usr/bin/env node
/**
 * Secret scan of the built frontends (P19 §2 "no secrets in bundles").
 *
 * Scans every file in apps/<app>/dist (and the wallet extension's .output when it exists) for:
 * - key material: PEM blocks, 64-hex private keys next to a key-like name, JWTs (a Supabase
 *   service key is one), cloud and GitHub tokens, database URLs with a password;
 * - the names of server-only env variables from every `.env.example` of services/ and of the
 *   Netlify functions: a bundle that mentions one was built from server code.
 * The docs site documents env names on purpose, so it is scanned for key material only.
 *
 *   node security/scripts/bundle-secrets.mjs        # after building the apps
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../..', import.meta.url));

const KEY_PATTERNS = [
  ['PEM private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Telegram bot token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/],
  ['database URL with password', /\b(postgres(ql)?|redis|mysql):\/\/[^:\s"'/]+:[^@\s"'/]+@/],
  [
    'hex private key',
    /(priv(ate)?_?key|secret|mnemonic|seed)["'`]?\s*[:=]\s*["'`](0x)?[0-9a-fA-F]{64}["'`]/i,
  ],
];

/** Server-only env names: every `.env.example` outside the Vite apps, minus public build vars. */
function serverEnvNames() {
  const names = new Set();
  const files = [];
  for (const dir of ['services', 'apps']) {
    for (const name of readdirSync(join(repo, dir))) {
      const base = join(repo, dir, name);
      for (const f of ['.env.example', 'netlify/.env.example']) {
        if (existsSync(join(base, f))) files.push(join(base, f));
      }
    }
  }
  const PUBLIC =
    /^(VITE_|DEGEN_ENV$|NODE_ENV$|PORT$|HOST$|LOG_LEVEL$|API_URL$|RPC_URL$|INDEXER_URL$)/;
  for (const f of files) {
    const fromApp = f.includes(`${join(repo, 'apps')}/`);
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const m = /^\s*#?\s*([A-Z][A-Z0-9_]{3,})=/.exec(line);
      if (!m || PUBLIC.test(m[1])) continue;
      // Vite apps list build-time names too; only names that look secret count for them.
      if (fromApp && !/SECRET|TOKEN|KEY|MNEMONIC|PASSWORD|DB_URL|DATABASE|SEED|KEK/.test(m[1]))
        continue;
      names.add(m[1]);
    }
  }
  return [...names].sort();
}

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(js|mjs|cjs|html|json|map|css|txt|xml|webmanifest)$/.test(n)) out.push(p);
  }
  return out;
}

const targets = [];
for (const app of readdirSync(join(repo, 'apps'))) {
  for (const out of ['dist', '.output']) {
    const p = join(repo, 'apps', app, out);
    if (existsSync(p)) targets.push({ app, dir: p });
  }
}
if (targets.length === 0) {
  console.error('no built app found: build the apps first');
  process.exit(2);
}

const envNames = serverEnvNames();
const envRe = new RegExp(`\\b(${envNames.join('|')})\\b`, 'g');
const findings = [];
let files = 0;
for (const { app, dir } of targets) {
  for (const file of walk(dir)) {
    files++;
    const text = readFileSync(file, 'utf8');
    for (const [label, re] of KEY_PATTERNS) {
      const m = re.exec(text);
      if (m) findings.push(`${relative(repo, file)}: ${label}: ${m[0].slice(0, 40)}…`);
    }
    if (app === 'docs') continue;
    for (const m of new Set([...text.matchAll(envRe)].map((x) => x[1]))) {
      findings.push(`${relative(repo, file)}: server env name ${m}`);
    }
  }
}

console.log(
  `scanned ${files} files in ${targets.length} builds for ${KEY_PATTERNS.length} key patterns and ${envNames.length} server env names`,
);
if (findings.length) {
  console.error(findings.join('\n'));
  process.exit(1);
}
console.log('bundle secrets: none found');

/**
 * Post-build review of the extension bundle (P08 §5), run by `pnpm build`:
 * - no `eval(...)` calls or `new Function` (MV3 forbids them, and they hide code from review);
 * - no remote scripts (every <script src> is a packaged file);
 * - none of the public TEST ONLY mnemonics (any three consecutive words) ended up in the code;
 * - the manifest asks for the reviewed permissions only and keeps the strict CSP.
 *
 * Usage: tsx scripts/check-bundle.ts [outputDir]   (default: .output/chrome-mv3)
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTENSION_CSP, hostPermissions } from '../src/manifest.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..');
const repo = join(root, '..', '..');
const outDir = process.argv[2]
  ? join(process.cwd(), process.argv[2])
  : join(root, '.output', 'chrome-mv3');

const ALLOWED_PERMISSIONS = ['alarms', 'storage'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Every public test mnemonic of the repository (localnet genesis and wallet-core fixtures). */
function testMnemonics(): string[] {
  const env = readFileSync(join(repo, 'chain', 'scripts', 'genesis', 'test-mnemonics.env'), 'utf8');
  const fromEnv = [...env.matchAll(/^MNEMONIC_[A-Z_]+="([a-z ]+)"/gm)]
    .map((m) => m[1] ?? '')
    .filter(Boolean);
  const fixture = JSON.parse(
    readFileSync(
      join(repo, 'packages', 'wallet-core', 'test', 'fixtures', 'degend-keys.json'),
      'utf8',
    ),
  ) as { cases: Array<{ mnemonic: string }> };
  return [...new Set([...fromEnv, ...fixture.cases.map((c) => c.mnemonic)])];
}

function windows(phrase: string, size = 3): string[] {
  const w = phrase.split(/\s+/);
  const out: string[] = [];
  for (let i = 0; i + size <= w.length; i++) {
    const slice = w.slice(i, i + size);
    // "abandon abandon abandon" style repeats are not secrets.
    if (new Set(slice).size > 1) out.push(slice.join(' '));
  }
  return out;
}

export function findProblems(
  files: Array<{ path: string; text: string }>,
  phrases: string[],
): string[] {
  const problems: string[] = [];
  const needles = [...new Set(phrases.flatMap((p) => windows(p)))];
  for (const { path, text } of files) {
    if (/\.(js|mjs|html)$/.test(path)) {
      if (/\bnew\s+Function\s*\(/.test(text)) problems.push(`${path}: new Function`);
      // A call to the global eval; a method definition named eval (e.g. `eval(a,b){`) is fine.
      for (const m of text.matchAll(/(?<![\w$.])eval\s*\(([^()]*)\)\s*(\{)?/g)) {
        if (!m[2]) problems.push(`${path}: eval call`);
      }
      for (const m of text.matchAll(/<script[^>]+src=["']([^"']+)["']/g)) {
        const src = m[1] ?? '';
        if (/^(https?:)?\/\//.test(src)) problems.push(`${path}: remote script ${src}`);
      }
    }
    for (const needle of needles) {
      if (text.includes(needle)) problems.push(`${path}: contains words of a test mnemonic`);
    }
  }
  return problems;
}

interface Manifest {
  permissions?: string[];
  host_permissions?: string[];
  content_security_policy?: { extension_pages?: string };
  content_scripts?: Array<{ all_frames?: boolean; world?: string }>;
}

export function checkManifest(m: Manifest): string[] {
  const problems: string[] = [];
  const perms = [...(m.permissions ?? [])].sort();
  if (JSON.stringify(perms) !== JSON.stringify(ALLOWED_PERMISSIONS)) {
    problems.push(
      `manifest: permissions are ${perms.join(', ')}, expected ${ALLOWED_PERMISSIONS.join(', ')}`,
    );
  }
  const hosts = [...(m.host_permissions ?? [])].sort();
  if (JSON.stringify(hosts) !== JSON.stringify(hostPermissions())) {
    problems.push('manifest: host_permissions differ from @degen/config endpoints');
  }
  if (hosts.some((h) => h === '<all_urls>' || h.startsWith('*://') || h.includes('://*/'))) {
    problems.push('manifest: wildcard host permission');
  }
  if (m.content_security_policy?.extension_pages !== EXTENSION_CSP)
    problems.push('manifest: CSP changed');
  if ((m.content_scripts ?? []).some((c) => c.all_frames))
    problems.push('manifest: content script in all frames');
  return problems;
}

function main(): void {
  const files = walk(outDir)
    .filter((p) => /\.(js|mjs|html|json|css)$/.test(p))
    .map((p) => ({ path: relative(outDir, p), text: readFileSync(p, 'utf8') }));
  if (files.length === 0) throw new Error(`No build output in ${outDir}`);
  const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8')) as Manifest;
  const problems = [...findProblems(files, testMnemonics()), ...checkManifest(manifest)];
  if (problems.length) {
    console.error(`Bundle check failed (${outDir}):\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`Bundle check passed: ${files.length} files in ${relative(root, outDir)}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

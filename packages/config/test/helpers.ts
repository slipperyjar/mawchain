import { cpSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from '../scripts/lib/config.ts';

/** Committed vector files, so that blocks already ✅ in the roadmap stay consistent. */
const vectorFiles = (): string[] =>
  readdirSync(join(REPO_ROOT, 'packages/config/vectors'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => `packages/config/vectors/${f}`);

/** Creates a throwaway repo root with the files codegen/rename/vectors read. */
export function makeTempRoot(extra: string[] = []): string {
  const root = mkdtempSync(join(tmpdir(), 'degen-config-'));
  for (const rel of [
    'packages/config/chain.json',
    'docs/knowledge/04-roadmap.md',
    'packages/config/vectors/README.md',
    ...vectorFiles(),
    ...extra,
  ]) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    cpSync(join(REPO_ROOT, rel), join(root, rel));
  }
  return root;
}

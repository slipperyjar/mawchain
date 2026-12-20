import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadConfig } from './config.ts';
import { generateAll } from './generate.ts';

export interface CodegenResult {
  written: string[];
  unchanged: string[];
}

/** Regenerates every derived file under `root`. With `check`, writes nothing and reports drift. */
export function runCodegen(root: string, opts: { check?: boolean } = {}): CodegenResult {
  const cfg = loadConfig(root);
  const result: CodegenResult = { written: [], unchanged: [] };
  for (const [rel, content] of generateAll(cfg)) {
    const abs = join(root, rel);
    const current = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
    if (current === content) {
      result.unchanged.push(rel);
      continue;
    }
    result.written.push(rel);
    if (!opts.check) {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content);
    }
  }
  return result;
}

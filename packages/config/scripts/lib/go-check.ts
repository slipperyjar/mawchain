import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function hasGo(): boolean {
  return spawnSync('go', ['version'], { encoding: 'utf8' }).status === 0;
}

/**
 * Compiles chain/app/params in an isolated throwaway module: proves the generated
 * package is gofmt-clean, vets cleanly and has no dependencies (no go.sum needed).
 */
export function checkGoParams(root: string): { ok: boolean; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'degen-params-'));
  try {
    cpSync(join(root, 'chain/app/params'), join(dir, 'params'), {
      recursive: true,
      filter: (src) => !src.endsWith('.md'),
    });
    writeFileSync(join(dir, 'go.mod'), 'module paramscheck\n\ngo 1.22\n');
    const env = { ...process.env, GOFLAGS: '-mod=mod', GOTOOLCHAIN: 'local' };
    const steps: Array<[string, string[]]> = [
      ['gofmt', ['-l', 'params']],
      ['go', ['vet', './...']],
      ['go', ['build', './...']],
    ];
    let output = '';
    for (const [cmd, args] of steps) {
      const r = spawnSync(cmd, args, { cwd: dir, env, encoding: 'utf8' });
      output += `$ ${cmd} ${args.join(' ')}\n${r.stdout}${r.stderr}`;
      if (r.status !== 0) return { ok: false, output };
      if (cmd === 'gofmt' && r.stdout.trim() !== '') {
        return { ok: false, output: `${output}gofmt would reformat the files above\n` };
      }
    }
    return { ok: true, output };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

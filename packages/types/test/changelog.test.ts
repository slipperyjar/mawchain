import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, '..');
const spec = readFileSync(join(pkgDir, '../../docs/knowledge/02-interfaces.md'), 'utf8');
const changelog = readFileSync(join(pkgDir, 'CHANGELOG.md'), 'utf8');
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { version: string };

function changelogRows(): Array<{ block: string; change: string }> {
  const start = spec.indexOf('## §13.');
  const rows = spec
    .slice(start)
    .split('\n')
    .filter((l) => l.startsWith('|') && !/^\|\s*-+/.test(l) && !l.includes('| Date |'));
  return rows.map((l) => {
    const cells = l.split('|').map((c) => c.trim());
    return { block: cells[2] ?? '', change: cells[3] ?? '' };
  });
}

describe('CHANGELOG.md is in sync with 02 §13', () => {
  it('mentions every §13 entry', () => {
    const rows = changelogRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      // First sentence of the change is enough to identify the entry.
      const key = row.change.split('. ')[0] ?? row.change;
      expect(changelog, `CHANGELOG.md misses "${row.block}: ${key}"`).toContain(key);
    }
  });

  it('has a section for the current package version', () => {
    expect(changelog).toContain(`## ${pkg.version}`);
  });
});

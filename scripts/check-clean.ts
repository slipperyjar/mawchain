import { spawnSync } from 'node:child_process';

// Fails when the working tree has changes (used right after `pnpm codegen` in CI):
// generated files must be committed exactly as codegen produces them.
const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], {
  encoding: 'utf8',
});
if (r.status !== 0) {
  console.error(r.stderr || 'git status failed');
  process.exit(1);
}
if (r.stdout.trim() !== '') {
  console.error(
    'Working tree is dirty after codegen. Run `pnpm codegen` and commit the result:\n' + r.stdout,
  );
  spawnSync('git', ['--no-pager', 'diff', '--stat'], { stdio: 'inherit' });
  process.exit(1);
}
console.log('working tree clean: generated files are up to date');

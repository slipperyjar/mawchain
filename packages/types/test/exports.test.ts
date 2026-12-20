import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { WS_LIMITS } from '../src/index';

const here = dirname(fileURLToPath(import.meta.url));

function exportedNames(file: string): string[] {
  const program = ts.createProgram([file], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  });
  const diagnostics = ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  expect(diagnostics).toEqual([]);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw new Error(`cannot load ${file}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  if (!moduleSymbol) throw new Error(`${file} is not a module`);
  return checker
    .getExportsOfModule(moduleSymbol)
    .map((s) => s.getName())
    .sort();
}

describe('@degen/types public surface', () => {
  // A full TypeScript program is type-checked here: 2–3 s alone, 7 s on a CI runner while turbo
  // runs every package's tests in parallel, so the default 5 s timeout is too tight.
  it('exports exactly the 02 contract names (snapshot)', { timeout: 30_000 }, () => {
    expect(exportedNames(join(here, '../src/index.ts'))).toMatchSnapshot();
  });

  it('WS_LIMITS matches 02 §4', () => {
    expect(WS_LIMITS).toEqual({
      maxSubscriptions: 200,
      serverPingMs: 20_000,
      idleCloseMs: 45_000,
      reconnectMaxBackoffMs: 10_000,
    });
  });
});

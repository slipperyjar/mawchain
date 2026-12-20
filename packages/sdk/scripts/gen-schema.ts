// Generates src/generated/schema.ts: the field layout of every degen.<module>.v1 Msg and of the
// messages and enums they contain, read from the protobuf descriptors (buf build → JSON).
//
// The SDK needs runtime knowledge that ts-proto does not emit: field kinds (a "0" string is a
// uint64 default but a valid sdk.Int), (amino.name), (amino.dont_omitempty), the signer field.
// The generic amino converter (src/registry/amino.ts), the msg decoder and the msg builders work
// from this table, so a new Msg in chain/proto needs no hand-written converter.
//
// It also writes src/generated/errors.ts: name and description of every registered module error
// (chain/x/<module>/types/errors.go), so TxError and simulate failures map to the Go error.
//
// Run through `pnpm codegen` (or `pnpm --filter @degen/sdk codegen`); CI fails on a diff.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PKG_DIR, '../..');
const PROTO_DIR = join(REPO_ROOT, 'chain/proto');
const BUF = join(REPO_ROOT, 'packages/proto-ts/node_modules/.bin/buf');
const OUT = join(PKG_DIR, 'src/generated/schema.ts');
const ERRORS_OUT = join(PKG_DIR, 'src/generated/errors.ts');
const MODULES_DIR = join(REPO_ROOT, 'chain/x');

interface FieldDescriptor {
  name: string;
  number: number;
  label: 'LABEL_OPTIONAL' | 'LABEL_REPEATED' | 'LABEL_REQUIRED';
  type: string;
  typeName?: string;
  jsonName: string;
  options?: Record<string, unknown>;
}
interface MessageDescriptor {
  name: string;
  field?: FieldDescriptor[];
  nestedType?: MessageDescriptor[];
  enumType?: EnumDescriptor[];
  options?: Record<string, unknown>;
}
interface EnumDescriptor {
  name: string;
  value: Array<{ name: string; number: number }>;
}
interface FileDescriptor {
  name: string;
  package: string;
  messageType?: MessageDescriptor[];
  enumType?: EnumDescriptor[];
  service?: Array<{ name: string; method: Array<{ name: string; inputType: string }> }>;
}

const KINDS: Record<string, string> = {
  TYPE_STRING: 'string',
  TYPE_BOOL: 'bool',
  TYPE_BYTES: 'bytes',
  TYPE_INT32: 'int32',
  TYPE_SINT32: 'int32',
  TYPE_SFIXED32: 'int32',
  TYPE_UINT32: 'uint32',
  TYPE_FIXED32: 'uint32',
  TYPE_INT64: 'int64',
  TYPE_SINT64: 'int64',
  TYPE_SFIXED64: 'int64',
  TYPE_UINT64: 'uint64',
  TYPE_FIXED64: 'uint64',
  TYPE_ENUM: 'enum',
  TYPE_MESSAGE: 'message',
};

function degenPackageDirs(): string[] {
  const root = join(PROTO_DIR, 'degen');
  const out: string[] = [];
  for (const module of readdirSync(root).sort()) {
    for (const version of readdirSync(join(root, module)).sort()) {
      const dir = join(root, module, version);
      if (/^v\d+$/.test(version) && statSync(dir).isDirectory())
        out.push(`degen/${module}/${version}`);
    }
  }
  return out;
}

function buildDescriptors(): FileDescriptor[] {
  const tmp = mkdtempSync(join(tmpdir(), 'degen-schema-'));
  try {
    const out = join(tmp, 'image.json');
    const args = ['build', '-o', out];
    for (const dir of degenPackageDirs()) args.push('--path', dir);
    execFileSync(BUF, args, { cwd: PROTO_DIR, stdio: ['ignore', 'inherit', 'inherit'] });
    return (JSON.parse(readFileSync(out, 'utf8')) as { file: FileDescriptor[] }).file;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function generate(): void {
  const files = buildDescriptors();
  const messages = new Map<string, MessageDescriptor>();
  const enums = new Map<string, EnumDescriptor>();
  const walk = (prefix: string, msgs: MessageDescriptor[] = [], ens: EnumDescriptor[] = []) => {
    for (const e of ens) enums.set(`${prefix}.${e.name}`, e);
    for (const m of msgs) {
      const full = `${prefix}.${m.name}`;
      messages.set(full, m);
      walk(full, m.nestedType, m.enumType);
    }
  };
  for (const f of files) walk(f.package, f.messageType, f.enumType);

  // Msg service request types of our packages.
  const msgTypes: string[] = [];
  for (const f of files) {
    if (!f.package.startsWith('degen.')) continue;
    for (const svc of f.service ?? []) {
      if (svc.name !== 'Msg') continue;
      for (const m of svc.method) msgTypes.push(m.inputType.replace(/^\./, ''));
    }
  }
  msgTypes.sort();

  // Every message reachable from a Msg (nested messages, Coin, Timestamp, …).
  const reachable = new Set<string>();
  const usedEnums = new Set<string>();
  const visit = (name: string) => {
    if (reachable.has(name)) return;
    const m = messages.get(name);
    if (!m) throw new Error(`descriptor for ${name} not found`);
    reachable.add(name);
    for (const f of m.field ?? []) {
      if (f.type === 'TYPE_MESSAGE' && f.typeName) visit(f.typeName.replace(/^\./, ''));
      if (f.type === 'TYPE_ENUM' && f.typeName) usedEnums.add(f.typeName.replace(/^\./, ''));
    }
  };
  msgTypes.forEach(visit);

  const lines: string[] = [
    '// Code generated by packages/sdk/scripts/gen-schema.ts from chain/proto. DO NOT EDIT.',
    '// Run `pnpm codegen` after changing a .proto file.',
    '',
    "import type { MessageFields, MsgSpec } from '../schema-types.ts';",
    '',
    '/** Field layout of every message reachable from a degen.*.v1 Msg, by full protobuf name. */',
    'export const MESSAGE_FIELDS: Record<string, MessageFields> = {',
  ];
  for (const name of [...reachable].sort()) {
    const m = messages.get(name) as MessageDescriptor;
    lines.push(`  '${name}': [`);
    for (const f of m.field ?? []) {
      const kind = KINDS[f.type];
      if (!kind) throw new Error(`${name}.${f.name}: unsupported type ${f.type}`);
      const o = f.options ?? {};
      const parts = [`name: '${f.name}'`, `json: '${f.jsonName}'`, `kind: '${kind}'`];
      if (f.label === 'LABEL_REPEATED') parts.push('repeated: true');
      if (f.typeName) parts.push(`type: '${f.typeName.replace(/^\./, '')}'`);
      if (o['[amino.dont_omitempty]'] === true) parts.push('keep: true');
      if (typeof o['[amino.field_name]'] === 'string')
        parts.push(`aminoName: '${o['[amino.field_name]']}'`);
      if (typeof o['[amino.encoding]'] === 'string')
        parts.push(`encoding: '${o['[amino.encoding]']}'`);
      if (typeof o['[cosmos_proto.scalar]'] === 'string')
        parts.push(`scalar: '${o['[cosmos_proto.scalar]']}'`);
      lines.push(`    { ${parts.join(', ')} },`);
    }
    lines.push('  ],');
  }
  lines.push('};', '');

  lines.push('/** Enum value names by number, by full protobuf name. */');
  lines.push('export const ENUM_NAMES: Record<string, Record<number, string>> = {');
  for (const name of [...usedEnums].sort()) {
    const e = enums.get(name);
    if (!e) throw new Error(`enum ${name} not found`);
    lines.push(`  '${name}': { ${e.value.map((v) => `${v.number}: '${v.name}'`).join(', ')} },`);
  }
  lines.push('};', '');

  lines.push('/** Every Msg of the degen.*.v1 Msg services, by type URL. */');
  lines.push('export const MSG_SPECS: Record<string, MsgSpec> = {');
  for (const name of msgTypes) {
    const m = messages.get(name) as MessageDescriptor;
    const o = m.options ?? {};
    const amino = o['[amino.name]'];
    const signer = o['[cosmos.msg.v1.signer]'];
    if (typeof amino !== 'string') throw new Error(`${name} has no (amino.name)`);
    if (!Array.isArray(signer) || signer.length !== 1)
      throw new Error(`${name}: want one signer field`);
    const [, module] = name.split('.');
    lines.push(
      `  '/${name}': { type: '${name}', module: '${module}', aminoName: '${amino}', signer: '${signer[0]}' },`,
    );
  }
  lines.push('};', '');

  emit(OUT, lines.join('\n'), `${msgTypes.length} msgs, ${reachable.size} messages`);
}

function generateErrors(): void {
  const re = /(Err\w+)\s*=\s*errors\.Register\(ModuleName,\s*(\d+),\s*"((?:[^"\\]|\\.)*)"\)/g;
  const lines = [
    '// Code generated by packages/sdk/scripts/gen-schema.ts from chain/x/*/types/errors.go. DO NOT EDIT.',
    '',
    '/** Registered module errors: codespace → code → [Go name, description]. */',
    'export const CHAIN_ERRORS: Record<string, Record<number, readonly [string, string]>> = {',
  ];
  let count = 0;
  for (const module of readdirSync(MODULES_DIR).sort()) {
    const file = join(MODULES_DIR, module, 'types/errors.go');
    let src: string;
    try {
      src = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const entries = [...src.matchAll(re)].map((m) => ({
      name: m[1] ?? '',
      code: Number(m[2]),
      desc: m[3] ?? '',
    }));
    if (entries.length === 0) continue;
    lines.push(`  ${module}: {`);
    for (const e of entries.sort((a, b) => a.code - b.code)) {
      lines.push(`    ${e.code}: ['${e.name}', ${JSON.stringify(e.desc).replace(/'/g, "\\'")}],`);
      count++;
    }
    lines.push('  },');
  }
  lines.push('};', '');
  emit(ERRORS_OUT, lines.join('\n'), `${count} module errors`);
}

const CHECK = process.argv.includes('--check');
const stale: string[] = [];

/** Writes a generated file, or with `--check` only compares it (CI: fail when codegen was not run). */
function emit(file: string, content: string, what: string): void {
  const rel = file.replace(REPO_ROOT + '/', '');
  if (CHECK) {
    let current: string;
    try {
      current = readFileSync(file, 'utf8');
    } catch {
      current = '';
    }
    if (current !== content) stale.push(rel);
    return;
  }
  writeFileSync(file, content);
  console.log(`sdk codegen: ${what} → ${rel}`);
}

generate();
generateErrors();
if (CHECK) {
  if (stale.length > 0) {
    console.error(`stale generated files (run pnpm codegen): ${stale.join(', ')}`);
    process.exit(1);
  }
  console.log('sdk codegen: generated files are up to date');
}

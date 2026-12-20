import { describe, expect, it } from 'vitest';
import { outboundIdFromEvents } from '../src/hooks/bridge.ts';
import {
  inboundSteps,
  isFailed,
  isFinished,
  outboundSteps,
  parseTrackId,
  trackPath,
  type InboundProgress,
} from '../src/lib/track.ts';
import {
  addTransfer,
  loadTransfers,
  MAX_ENTRIES,
  STORAGE_KEY,
  updateTransfer,
  type KeyValue,
  type LocalTransfer,
} from '../src/lib/pending.ts';

const EVM_TX = `0x${'ab'.repeat(32)}`;
const SIG = '5'.repeat(87);

describe('tracker ids', () => {
  it('round-trips the three kinds and rejects malformed ids', () => {
    for (const t of [
      { dir: 'in' as const, chain: 'base-sepolia', tx: EVM_TX, index: 3 },
      { dir: 'in' as const, chain: 'solana-devnet', tx: SIG, index: 0 },
      { dir: 'out' as const, id: 18446744073709551615n },
      { dir: 'burn' as const, hash: 'CD'.repeat(32) },
    ])
      expect(parseTrackId(trackPath(t))).toEqual(t);
    expect(
      parseTrackId(`in.base-sepolia.${EVM_TX.toUpperCase().replace('0X', '0x')}.1`),
    ).toMatchObject({ tx: EVM_TX });
    expect(parseTrackId(`burn.${'cd'.repeat(32)}`)).toEqual({ dir: 'burn', hash: 'CD'.repeat(32) });
    for (const bad of [
      '',
      'in.Base.0x00.1',
      `in.base-sepolia.${EVM_TX}.-1`,
      `in.base-sepolia.${EVM_TX}.99999999999`,
      `in.base-sepolia.0OIl${SIG.slice(4)}.0`,
      'out.0',
      'out.18446744073709551616',
      'out.1.2',
      'burn.xyz',
      'other.1',
    ])
      expect(parseTrackId(bad)).toBeNull();
  });
});

describe('tracker steps', () => {
  const base: InboundProgress = {
    kind: 'evm',
    origin: 'unknown',
    confirmations: 0,
    required: 3,
    votes: null,
    threshold: null,
    status: null,
  };
  const states = (p: InboundProgress) => inboundSteps(p).map((s) => s.state);

  it('walks a deposit from sent to minted', () => {
    expect(states(base)).toEqual(['active', 'todo', 'todo', 'todo']);
    expect(states({ ...base, origin: 'included', confirmations: 1 })).toEqual([
      'done',
      'active',
      'todo',
      'todo',
    ]);
    expect(inboundSteps({ ...base, origin: 'included', confirmations: 2 })[1]!.label).toBe(
      'Confirmations (2/3)',
    );
    expect(states({ ...base, origin: 'included', confirmations: 3 })).toEqual([
      'done',
      'done',
      'active',
      'todo',
    ]);
    const voting = {
      ...base,
      origin: 'included' as const,
      confirmations: 3,
      votes: 1,
      threshold: 2,
      status: 'pending' as const,
    };
    expect(inboundSteps(voting)[2]!.label).toBe('Attested (1/2)');
    expect(states({ ...voting, votes: 2, status: 'queued' })).toEqual([
      'done',
      'done',
      'done',
      'active',
    ]);
    const done = inboundSteps({ ...voting, votes: 2, status: 'minted' });
    expect(isFinished(done)).toBe(true);
    expect(states({ ...base, origin: 'failed' })[0]).toBe('failed');
    expect(isFailed(inboundSteps({ ...voting, conflict: true }))).toBe(true);
  });

  it('labels Solana finality by commitment', () => {
    const s = inboundSteps({
      ...base,
      kind: 'solana',
      required: 2,
      origin: 'included',
      confirmations: 1,
    });
    expect(s[1]!.label).toBe('Finality (confirmed)');
    expect(s[1]!.state).toBe('active');
  });

  it('walks a withdrawal from burned to released', () => {
    const o = (p: Partial<Parameters<typeof outboundSteps>[0]>) =>
      outboundSteps({
        burn: 'done',
        signatures: 0,
        threshold: 2,
        signed: false,
        released: null,
        ...p,
      }).map((s) => s.state);
    expect(o({ burn: 'pending' })).toEqual(['active', 'todo', 'todo']);
    expect(o({ signatures: 1 })).toEqual(['done', 'active', 'todo']);
    expect(o({ signatures: 2, signed: true })).toEqual(['done', 'done', 'active']);
    expect(o({ signatures: 3, signed: true, released: true })).toEqual(['done', 'done', 'done']);
    expect(
      outboundSteps({
        burn: 'done',
        signatures: 3,
        threshold: 2,
        signed: true,
        released: false,
      })[1]!.label,
    ).toBe('Signed (2/2)');
    expect(o({ burn: 'failed' })[0]).toBe('failed');
  });

  it('reads the outbound id from the burn tx events', () => {
    expect(
      outboundIdFromEvents([
        { type: 'burn', attributes: [] },
        {
          type: 'degen.bridge.v1.EventOutboundRequested',
          attributes: [{ key: 'outbound_id', value: '"42"' }],
        },
      ]),
    ).toBe(42n);
    expect(outboundIdFromEvents([])).toBeNull();
    expect(
      outboundIdFromEvents([
        {
          type: 'degen.bridge.v1.EventOutboundRequested',
          attributes: [{ key: 'outbound_id', value: '"x"' }],
        },
      ]),
    ).toBeNull();
  });
});

describe('local transfers', () => {
  const store = (): KeyValue & { map: Map<string, string> } => {
    const map = new Map<string, string>();
    return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
  };
  const now = Date.UTC(2026, 11, 14);
  const t = (i: number, over: Partial<LocalTransfer> = {}): LocalTransfer => ({
    id: `out.${i}`,
    dir: 'out',
    chain: 'evm-local',
    symbol: 'USDC',
    decimals: 6,
    amount: '1000000',
    recipient: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    createdAt: now - i,
    done: false,
    ...over,
  });

  it('adds, updates, renames and caps entries', () => {
    const s = store();
    addTransfer(s, t(1, { id: `burn.${'AB'.repeat(32)}` }), now);
    addTransfer(s, t(2), now);
    expect(loadTransfers(s, now).map((x) => x.id)).toEqual([`burn.${'AB'.repeat(32)}`, 'out.2']);
    updateTransfer(s, `burn.${'AB'.repeat(32)}`, { replaceId: 'out.9' }, now);
    updateTransfer(s, 'out.2', { failed: true }, now);
    const list = loadTransfers(s, now);
    expect(list.map((x) => [x.id, x.done, x.failed ?? false])).toEqual([
      ['out.9', false, false],
      ['out.2', true, true],
    ]);
    for (let i = 10; i < 100; i++) addTransfer(s, t(i), now);
    expect(loadTransfers(s, now)).toHaveLength(MAX_ENTRIES);
  });

  it('drops tampered, stale and duplicate entries', () => {
    const s = store();
    s.map.set(
      STORAGE_KEY,
      JSON.stringify([
        t(1),
        t(1),
        { ...t(2), symbol: '<img src=x>' },
        { ...t(3), amount: '1.5' },
        { ...t(4), id: 'out.0' },
        { ...t(5), createdAt: now - 40 * 24 * 3600_000 },
        { ...t(6), recipient: 'a b' },
        'junk',
      ]),
    );
    expect(loadTransfers(s, now).map((x) => x.id)).toEqual(['out.1']);
    s.map.set(STORAGE_KEY, '{not json');
    expect(loadTransfers(s, now)).toEqual([]);
  });
});

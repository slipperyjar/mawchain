/** Minimal Borsh reader/writer for the bridge program's accounts, events and instruction data. */
import { type Address, getAddressDecoder, getAddressEncoder } from '@solana/kit';

const addrDec = getAddressDecoder();
const addrEnc = getAddressEncoder();
const utf8 = new TextEncoder();
const utf8d = new TextDecoder('utf-8', { fatal: true });

export class BorshReader {
  private o = 0;
  private readonly v: DataView;
  constructor(private readonly b: Uint8Array) {
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  private need(n: number): number {
    if (this.o + n > this.b.length) throw new RangeError('borsh: out of bounds');
    const at = this.o;
    this.o += n;
    return at;
  }
  bytes(n: number): Uint8Array {
    const at = this.need(n);
    return this.b.slice(at, at + n);
  }
  u8(): number {
    return this.v.getUint8(this.need(1));
  }
  bool(): boolean {
    const x = this.u8();
    if (x > 1) throw new RangeError('borsh: invalid bool');
    return x === 1;
  }
  u32(): number {
    return this.v.getUint32(this.need(4), true);
  }
  u64(): bigint {
    return this.v.getBigUint64(this.need(8), true);
  }
  i64(): bigint {
    return this.v.getBigInt64(this.need(8), true);
  }
  pubkey(): Address {
    return addrDec.decode(this.bytes(32));
  }
  string(): string {
    return utf8d.decode(this.bytes(this.u32()));
  }
  option<T>(read: () => T): T | null {
    return this.u8() === 1 ? read() : null;
  }
  vec<T>(read: () => T): T[] {
    const n = this.u32();
    const out: T[] = [];
    for (let i = 0; i < n; i++) out.push(read());
    return out;
  }
  get offset(): number {
    return this.o;
  }
}

export class BorshWriter {
  private parts: Uint8Array[] = [];
  raw(b: Uint8Array): this {
    this.parts.push(b);
    return this;
  }
  u8(x: number): this {
    return this.raw(Uint8Array.of(x));
  }
  bool(x: boolean): this {
    return this.u8(x ? 1 : 0);
  }
  u32(x: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, x, true);
    return this.raw(b);
  }
  u64(x: bigint): this {
    if (x < 0n || x > 0xffff_ffff_ffff_ffffn) throw new RangeError('borsh: u64 out of range');
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, x, true);
    return this.raw(b);
  }
  pubkey(a: Address): this {
    return this.raw(new Uint8Array(addrEnc.encode(a)));
  }
  string(s: string): this {
    const b = utf8.encode(s);
    return this.u32(b.length).raw(b);
  }
  vec<T>(xs: readonly T[], write: (x: T) => void): this {
    this.u32(xs.length);
    for (const x of xs) write(x);
    return this;
  }
  bytes(): Uint8Array {
    const n = this.parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
}

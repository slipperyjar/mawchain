import { describe, expect, it } from 'vitest';
import { hotkeyAction, isTypingTarget, type KeyLike } from '../src/lib/hotkeys';
import {
  buyPresetToBase,
  clampSlippage,
  isBuyPreset,
  isSellPreset,
  normalizeBuyPresets,
  normalizeSellPresets,
  pctToBps,
  sellAmount,
  splitAmount,
} from '../src/lib/presets';

const key = (k: string, over: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...over,
});

describe('hotkeys', () => {
  it('maps the documented keys', () => {
    expect(hotkeyAction(key('b'))).toEqual({ kind: 'buy' });
    expect(hotkeyAction(key('B'))).toEqual({ kind: 'buy' });
    expect(hotkeyAction(key('1'))).toEqual({ kind: 'preset', index: 0 });
    expect(hotkeyAction(key('4'))).toEqual({ kind: 'preset', index: 3 });
    expect(hotkeyAction(key('5'))).toBeNull();
    expect(hotkeyAction(key('s'))).toEqual({ kind: 'sell', pct: 50 });
    expect(hotkeyAction(key('S', { shiftKey: true }))).toEqual({ kind: 'sell', pct: 100 });
    expect(hotkeyAction(key('/'))).toEqual({ kind: 'search' });
    expect(hotkeyAction(key('p'))).toEqual({ kind: 'pulse' });
    expect(hotkeyAction(key('Escape'))).toEqual({ kind: 'close' });
    expect(hotkeyAction(key('?', { shiftKey: true }))).toEqual({ kind: 'help' });
  });

  it('leaves browser shortcuts, key repeat and text fields alone', () => {
    expect(hotkeyAction(key('s', { ctrlKey: true }))).toBeNull();
    expect(hotkeyAction(key('b', { metaKey: true }))).toBeNull();
    expect(hotkeyAction(key('b', { altKey: true }))).toBeNull();
    expect(hotkeyAction(key('b', { repeat: true }))).toBeNull();
    expect(hotkeyAction(key('B', { shiftKey: true }))).toBeNull();
    const input = document.createElement('input');
    expect(hotkeyAction(key('b', { target: input }))).toBeNull();
    // Esc still closes a sheet from a focused field
    expect(hotkeyAction(key('Escape', { target: input }))).toEqual({ kind: 'close' });
  });

  it('knows which targets take text', () => {
    const el = (tag: string, type?: string) => {
      const e = document.createElement(tag);
      if (type) e.setAttribute('type', type);
      return e;
    };
    expect(isTypingTarget(el('input'))).toBe(true);
    expect(isTypingTarget(el('input', 'search'))).toBe(true);
    expect(isTypingTarget(el('input', 'checkbox'))).toBe(false);
    expect(isTypingTarget(el('textarea'))).toBe(true);
    expect(isTypingTarget(el('select'))).toBe(true);
    expect(isTypingTarget(el('button'))).toBe(false);
    expect(isTypingTarget({ isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe('presets', () => {
  it('validates buy and sell presets without float', () => {
    expect(isBuyPreset('10')).toBe(true);
    expect(isBuyPreset('0.000001')).toBe(true);
    expect(isBuyPreset('0.0000001')).toBe(false);
    expect(isBuyPreset('0')).toBe(false);
    expect(isBuyPreset('01')).toBe(false);
    expect(isBuyPreset('1e3')).toBe(false);
    expect(isSellPreset('100')).toBe(true);
    expect(isSellPreset('12.5')).toBe(true);
    expect(isSellPreset('0')).toBe(false);
    expect(isSellPreset('101')).toBe(false);
    expect(pctToBps('12.5')).toBe(1250);
    expect(pctToBps('100')).toBe(10_000);
    expect(pctToBps('0.01')).toBe(1);
  });

  it('normalizes preset lists', () => {
    expect(normalizeBuyPresets(['1', 'x', ' 3 '])).toEqual(['1', '50', '3', '500']);
    expect(normalizeBuyPresets(null)).toEqual(['10', '50', '100', '500']);
    expect(normalizeSellPresets(['10', 'bad', '33.3', '50', '75', '100'])).toEqual([
      '10',
      '33.3',
      '50',
      '75',
    ]);
    expect(normalizeSellPresets([])).toEqual(['25', '50', '100']);
    expect(clampSlippage(300, 1000)).toBe(300);
    expect(clampSlippage(5001, 1000)).toBe(1000);
    expect(clampSlippage(1.5, 1000)).toBe(1000);
  });

  it('converts and splits amounts in base units', () => {
    expect(buyPresetToBase('12.345678')).toBe(12_345_678n);
    expect(sellAmount(1_000n, 5_000)).toBe(500n);
    expect(sellAmount(999n, 3_333)).toBe(332n); // floor: never more than held
    expect(sellAmount(999n, 10_000)).toBe(999n);
    expect(sellAmount(999n, 0)).toBe(0n);
    const parts = splitAmount(10_000_001n, 3);
    expect(parts).toEqual([3_333_334n, 3_333_334n, 3_333_333n]);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(10_000_001n);
    expect(splitAmount(2n, 5)).toEqual([1n, 1n, 0n, 0n, 0n]);
    expect(splitAmount(0n, 3)).toEqual([]);
  });
});

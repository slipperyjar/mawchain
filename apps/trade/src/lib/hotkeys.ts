/**
 * Terminal hotkeys (P13 §5), off until the trader enables them in settings:
 * `B` buy preset, `1–4` pick a preset, `S` sell 50 %, `Shift+S` sell 100 %, `/` search, `P` Pulse,
 * `Esc` close a sheet, `?` the cheat sheet. Keys typed into a field never trade; modifiers
 * (Ctrl, Cmd, Alt) are left to the browser.
 */
export type HotkeyAction =
  | { kind: 'buy' }
  | { kind: 'preset'; index: number }
  | { kind: 'sell'; pct: 50 | 100 }
  | { kind: 'search' }
  | { kind: 'pulse' }
  | { kind: 'close' }
  | { kind: 'help' };

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  repeat?: boolean;
  target?: EventTarget | null;
}

export const HOTKEY_HELP: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: 'B', action: 'Buy with the selected preset' },
  { keys: '1 – 4', action: 'Select buy preset' },
  { keys: 'S', action: 'Sell 50 %' },
  { keys: 'Shift + S', action: 'Sell 100 %' },
  { keys: '/', action: 'Search' },
  { keys: 'P', action: 'Open Pulse' },
  { keys: 'Esc', action: 'Close sheet' },
  { keys: '?', action: 'Show this list' },
];

/** True when the event comes from a place where keys are text, not commands. */
export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; type?: string };
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const t = (el.type ?? 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(t);
  }
  return false;
}

/** Maps a keydown to a terminal action, or null when the key is not ours here. */
export function hotkeyAction(e: KeyLike): HotkeyAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === 'Escape') return { kind: 'close' };
  if (isTypingTarget(e.target)) return null;
  // holding a key down must never fire a burst of trades
  if (e.repeat) return null;
  const k = e.key;
  if (k === '?') return { kind: 'help' };
  if (k === '/') return { kind: 'search' };
  if (k === 'b' || k === 'B') return e.shiftKey ? null : { kind: 'buy' };
  if (k === 's' || k === 'S') return { kind: 'sell', pct: e.shiftKey ? 100 : 50 };
  if (k === 'p' || k === 'P') return e.shiftKey ? null : { kind: 'pulse' };
  if (/^[1-4]$/.test(k) && !e.shiftKey) return { kind: 'preset', index: Number(k) - 1 };
  return null;
}

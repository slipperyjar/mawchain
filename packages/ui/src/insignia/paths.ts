/**
 * App icons (03 §4): monochrome line glyphs on a 24px grid, a 1.5px round stroke and one small
 * deep-cyan accent dot. Single source for the React components, the app switcher, OG cards and the
 * SVG export in brand/insignia/ (`pnpm brand:build`). The `Insignia` name is historic.
 */
import type { AppName } from '@degen/config';

export type InsigniaApp = AppName | 'bot';

export interface InsigniaGlyph {
  /** product name shown next to the icon (UI text, English) */
  label: string;
  /** what the icon depicts (03 §4), used as the SVG <title> fallback */
  depicts: string;
  /** stroked paths, 24×24 grid */
  paths: string[];
  /** accent dot centre */
  dot: [number, number];
}

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

/** A rounded rectangle path on the 24px grid. */
const rect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}` +
  `h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;

export const INSIGNIA: Record<InsigniaApp, InsigniaGlyph> = {
  hub: {
    label: 'Hub',
    depicts: 'compass',
    paths: [circle(12, 12, 8.75), 'M12 5.75l2.4 6.25L12 18.25 9.6 12z'],
    dot: [12, 12],
  },
  wallet: {
    label: 'Wallet',
    depicts: 'wallet',
    paths: [
      rect(3.5, 6.5, 17, 13, 2.25),
      'M6.5 6.5l9.25-2.75.9 2.75',
      'M20.5 10.75h-3.25a2.25 2.25 0 0 0 0 4.5h3.25',
    ],
    dot: [17.25, 13],
  },
  swap: {
    label: 'Swap',
    depicts: 'two opposed arrows',
    paths: [
      'M4 8.25h14.75',
      'M15.25 4.75l3.5 3.5-3.5 3.5',
      'M20 15.75H5.25',
      'M8.75 12.25l-3.5 3.5 3.5 3.5',
    ],
    dot: [12, 12],
  },
  bridge: {
    label: 'Bridge',
    depicts: 'arch over water',
    paths: [
      'M2.75 9.5h18.5',
      'M3.25 16.25C5.5 11.75 18.5 11.75 20.75 16.25',
      'M7 9.5v3M17 9.5v3',
      'M3 20.25c1.5 0 1.5-.9 3-.9s1.5.9 3 .9 1.5-.9 3-.9 1.5.9 3 .9 1.5-.9 3-.9 1.5.9 3 .9',
    ],
    dot: [12, 5.75],
  },
  pump: {
    label: 'Pump',
    depicts: 'rocket',
    paths: [
      'M12 2.75c3 2.25 4.5 5.5 4.5 9.25v4.5h-9V12c0-3.75 1.5-7 4.5-9.25z',
      'M7.5 12.75 4.75 15.5v3.25l2.75-1.5',
      'M16.5 12.75l2.75 2.75v3.25l-2.75-1.5',
      'M12 19.25v2',
    ],
    dot: [12, 9.75],
  },
  trade: {
    label: 'Terminal',
    depicts: 'candles',
    paths: [
      'M7.5 3.75v16.5',
      rect(5.25, 8, 4.5, 7.5, 1),
      'M16.5 5.75v12.5',
      rect(14.25, 9.5, 4.5, 5, 1),
    ],
    dot: [12, 3.75],
  },
  screener: {
    label: 'Screener',
    depicts: 'radar',
    paths: [circle(12, 12, 8.75), circle(12, 12, 4.5), 'M12 12l6.2-6.2'],
    dot: [8.5, 14.75],
  },
  nft: {
    label: 'Market',
    depicts: 'framed picture',
    paths: [rect(3.5, 4.5, 17, 15, 2.25), 'M3.75 16.75l5-5 4 4 2.5-2.5 5 5'],
    dot: [15.5, 9],
  },
  scan: {
    label: 'Scan',
    depicts: 'magnifier',
    paths: [circle(10.5, 10.5, 6.5), 'M15.25 15.25l5 5'],
    dot: [10.5, 10.5],
  },
  faucet: {
    label: 'Faucet',
    depicts: 'drop',
    paths: [
      'M12 3.25c3.25 4 5.75 7.25 5.75 10.75a5.75 5.75 0 0 1-11.5 0c0-3.5 2.5-6.75 5.75-10.75z',
    ],
    dot: [12, 14.5],
  },
  names: {
    label: 'Names',
    depicts: 'name tag',
    paths: [
      'M3.5 5.5a2 2 0 0 1 2-2h6.6l8.15 8.15a2 2 0 0 1 0 2.8l-5.8 5.8a2 2 0 0 1-2.8 0L3.5 12.1z',
    ],
    dot: [8.25, 8.25],
  },
  quests: {
    label: 'Quests',
    depicts: 'star',
    paths: [
      'M12 3.25l2.6 5.35 5.9.85-4.25 4.15 1 5.85L12 16.7l-5.25 2.75 1-5.85L3.5 9.45l5.9-.85z',
    ],
    dot: [12, 12],
  },
  docs: {
    label: 'Docs',
    depicts: 'open book',
    paths: [
      'M12 6.75C10 5.25 7 4.75 3.75 5v13.25c3.25-.25 6.25.25 8.25 1.75 2-1.5 5-2 8.25-1.75V5C17 4.75 14 5.25 12 6.75z',
      'M12 6.75V20',
    ],
    dot: [16.25, 10],
  },
  waitlist: {
    label: 'Waitlist',
    depicts: 'ticket',
    paths: [
      'M3.5 7.5a1.25 1.25 0 0 1 1.25-1.25h14.5a1.25 1.25 0 0 1 1.25 1.25v2.75a1.75 1.75 0 0 0 0 3.5v2.75a1.25 1.25 0 0 1-1.25 1.25H4.75a1.25 1.25 0 0 1-1.25-1.25v-2.75a1.75 1.75 0 0 0 0-3.5z',
      'M15.25 7.5v1.5M15.25 11.25v1.5M15.25 15v1.5',
    ],
    dot: [9.25, 12],
  },
  bot: {
    label: 'Bot',
    depicts: 'chat bubble',
    paths: [
      'M5 4.75h14a1.75 1.75 0 0 1 1.75 1.75v9a1.75 1.75 0 0 1-1.75 1.75h-8.5l-4.5 3.5v-3.5H5a1.75 1.75 0 0 1-1.75-1.75v-9A1.75 1.75 0 0 1 5 4.75z',
      'M8 11h.01M16 11h.01',
    ],
    dot: [12, 11],
  },
};

/**
 * Apps shown in the app switcher, in menu order. `bot` lives in Telegram, not on the web;
 * `waitlist` is the pre-launch site and retires at launch.
 */
export const SWITCHER_APPS: AppName[] = [
  'hub',
  'wallet',
  'swap',
  'pump',
  'trade',
  'screener',
  'nft',
  'bridge',
  'scan',
  'faucet',
  'names',
  'quests',
  'docs',
];

export const INSIGNIA_STROKE = 1.5;
export const INSIGNIA_DOT_R = 1.75;

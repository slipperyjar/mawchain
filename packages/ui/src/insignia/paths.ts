/**
 * App insignia (03 §4): monochrome «sleeve patch» glyphs on a 24px grid, 1.5px stroke, bone outline
 * and one chem «life» dot. Single source for the React components, the app switcher and the SVG
 * export in brand/insignia/ (`pnpm brand:build`).
 */
import type { AppName } from '@degen/config';

export type InsigniaApp = AppName | 'bot';

export interface InsigniaGlyph {
  /** product name shown next to the patch (UI text, English) */
  label: string;
  /** what the patch depicts (03 §4) — used as the SVG <title> fallback */
  depicts: string;
  /** stroked paths, 24×24 grid */
  paths: string[];
  /** chem dot centre */
  dot: [number, number];
}

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

export const INSIGNIA: Record<InsigniaApp, InsigniaGlyph> = {
  hub: {
    label: 'Hub',
    depicts: 'compass',
    paths: [
      circle(12, 12, 8.5),
      'M12 5.5l2.5 6.5-2.5 6.5-2.5-6.5z',
      'M12 1.75v1.5M12 20.75v1.5M1.75 12h1.5M20.75 12h1.5',
    ],
    dot: [12, 12],
  },
  wallet: {
    label: 'Wallet',
    depicts: 'ammo pouch',
    paths: [
      'M4.75 9.25h14.5v10.5H4.75z',
      'M4.75 9.25l1.75-4.5h11l1.75 4.5',
      'M12 9.25v2.5',
      'M8 15.5h2',
    ],
    dot: [12, 14],
  },
  swap: {
    label: 'Swap',
    depicts: 'two chevron arrows',
    paths: [
      'M3.75 8.25h14',
      'M14.25 4.75l3.5 3.5-3.5 3.5',
      'M20.25 15.75h-14',
      'M9.75 12.25l-3.5 3.5 3.5 3.5',
    ],
    dot: [12, 12],
  },
  bridge: {
    label: 'Bridge',
    depicts: 'pontoon',
    paths: [
      'M2.75 9.75h18.5',
      'M5.25 9.75v3.5h4.5v-3.5M14.25 9.75v3.5h4.5v-3.5',
      'M2.75 17.75c1.5-1.25 3-1.25 4.5 0s3 1.25 4.5 0 3-1.25 4.5 0 3 1.25 4.5 0',
      'M4.75 6.25h14.5M7.5 6.25v3.5M16.5 6.25v3.5',
    ],
    dot: [12, 12],
  },
  pump: {
    label: 'Pump',
    depicts: 'signal flare',
    paths: [
      'M4.25 21.25c1.75-5.5 5-9.75 10-12.75',
      'M16.75 2.25v2M16.75 10.75v2M11.25 7.5h2M20.25 7.5h2M13 3.75l1.25 1.25M19.25 10l1.25 1.25M20.5 3.75l-1.25 1.25M14.25 10L13 11.25',
    ],
    dot: [16.75, 7.5],
  },
  trade: {
    label: 'Terminal',
    depicts: 'gun sight',
    paths: [circle(12, 12, 7.25), 'M12 2.25v5M12 16.75v5M2.25 12h5M16.75 12h5'],
    dot: [12, 12],
  },
  screener: {
    label: 'Screener',
    depicts: 'radar',
    paths: [
      circle(12, 12, 8.75),
      'M7.5 12a4.5 4.5 0 0 1 4.5-4.5',
      'M12 12l6.25-6.25',
      'M12 3.25v1.5M3.25 12h1.5',
    ],
    dot: [15.25, 15],
  },
  nft: {
    label: 'Market',
    depicts: 'supply crate',
    paths: [
      'M3.75 6.75h16.5v12.5H3.75z',
      'M3.75 6.75l16.5 12.5',
      'M3.75 10.25h2.5M17.75 15.75h2.5',
      'M7.25 3.75h9.5',
    ],
    dot: [12, 13],
  },
  scan: {
    label: 'Scan',
    depicts: 'binoculars',
    paths: [
      circle(7.25, 15.75, 3.75),
      circle(16.75, 15.75, 3.75),
      'M4.25 13.5l1.75-7.25h3.5l1.25 7',
      'M19.75 13.5L18 6.25h-3.5l-1.25 7',
      'M10.75 13.75h2.5',
    ],
    dot: [16.75, 15.75],
  },
  faucet: {
    label: 'Faucet',
    depicts: 'canteen',
    paths: [
      'M10 2.75h4v3.5h-4z',
      'M8.25 6.25h7.5c2 1.5 3.25 4 3.25 6.75 0 4.25-3.25 8-7 8s-7-3.75-7-8c0-2.75 1.25-5.25 3.25-6.75z',
      'M5.5 11.25h13',
    ],
    dot: [12, 15.5],
  },
  names: {
    label: 'Names',
    depicts: 'dog tag',
    paths: [
      'M5.75 5.25h9.5l3 3v12.5H5.75z',
      circle(9.25, 9, 1.75),
      'M9 14h6M9 17h4',
      'M8.25 7.5L4.75 2.75',
    ],
    dot: [9.25, 9],
  },
  quests: {
    label: 'Quests',
    depicts: 'ribbon bar',
    paths: ['M3.25 8.25h17.5v7.5H3.25z', 'M9 8.25v7.5M15 8.25v7.5', 'M5.5 19.25h13'],
    dot: [12, 12],
  },
  docs: {
    label: 'Docs',
    depicts: 'field manual',
    paths: ['M5.25 3.75h10.5l3 3v13.5H5.25z', 'M8.25 3.75v16.5', 'M11 8.25h5M11 11.25h5'],
    dot: [13.5, 15.75],
  },
  waitlist: {
    label: 'Waitlist',
    depicts: 'bugle',
    paths: [
      'M2.75 8.75v2.5M2.75 10h12',
      'M14.75 9.25l6.5-3.5v8.5l-6.5-3.5',
      'M6.25 10v3a3.5 3.5 0 0 0 7 0v-3',
    ],
    dot: [9.75, 13.25],
  },
  bot: {
    label: 'Bot',
    depicts: 'field radio',
    paths: ['M6.75 8.25h10.5v13H6.75z', 'M9.75 8.25v-5.5', 'M9.5 15h5M9.5 18h5', 'M9.5 11h2'],
    dot: [14.5, 11],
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

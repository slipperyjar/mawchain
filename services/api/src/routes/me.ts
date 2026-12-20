/**
 * Personal settings of the signed-in address (02 §3): watchlist, terminal settings, tracked
 * wallets. All of them need a session and are never cached (`no-store`).
 */
import { z } from 'zod';
import { cleanText } from '@degen/sdk/core';
import type * as T from '@degen/types';
import * as S from '@degen/service-shared/schemas';
import type { App } from '../app.ts';
import type { Deps } from '../context.ts';
import { badRequest } from '../errors.ts';
import { requireSession, zAccount, zTa } from '../guards.ts';

export const WATCHLIST_MAX = 200;
export const TRACKED_MAX = 100;
export const TRACKED_DEFAULT_COLOR = '#5aa9ff';

/**
 * Defaults of a never-saved terminal (02 §3, P13): curve slippage 10 %, pool slippage 3 %, hotkeys off
 * until the trader turns them on (a stray key must never trade).
 */
export const DEFAULT_TERMINAL_SETTINGS: T.TerminalSettings = {
  presets: { buy: ['10', '50', '100', '500'], sell: ['25', '50', '100'] },
  slippageBps: 1000,
  slippagePoolBps: 300,
  pulseFilters: {},
  hotkeys: false,
  sound: false,
};

/** Display amounts (DEGEN) for buy presets, percents (1..100) for sell presets: integer or decimal strings. */
const zPreset = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/, 'must be a positive decimal string');
const TerminalSettingsBody = z.object({
  presets: z.object({
    buy: z.array(zPreset).min(1).max(8),
    sell: z
      .array(
        zPreset.refine(
          (s) => Number(s) > 0 && Number(s) <= 100,
          'sell presets are percents 1..100',
        ),
      )
      .min(1)
      .max(8),
  }),
  slippageBps: z.number().int().min(0).max(5000),
  slippagePoolBps: z.number().int().min(0).max(5000).optional(),
  pulseFilters: z.record(z.string().max(32), z.unknown()),
  hotkeys: z.boolean(),
  sound: z.boolean(),
});

const TrackedBody = z.array(
  z.object({
    address: zAccount,
    label: z.string().max(200).optional().default(''),
    color: z.string().max(16).optional().default(''),
  }),
);

export async function meRoutes(app: App, d: Deps): Promise<void> {
  const { sql } = d;
  const personal = { tags: ['me'], security: [{ session: [] }] };

  app.get(
    '/me/watchlist',
    { schema: { ...personal, response: { 200: z.array(z.string()) } } },
    async (req) => {
      const s = await requireSession(d, req);
      const [r] = await sql<
        Array<{ tas: string[] }>
      >`select tas from watchlists where address = ${s.addr}`;
      return r?.tas ?? [];
    },
  );

  app.put(
    '/me/watchlist',
    {
      schema: {
        ...personal,
        body: z.array(zTa).max(WATCHLIST_MAX),
        response: { 200: z.array(z.string()) },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      const tas = [...new Set(req.body)];
      await sql`
        insert into watchlists (address, tas, updated_at) values (${s.addr}, ${tas}::text[], now())
        on conflict (address) do update set tas = excluded.tas, updated_at = now()`;
      return tas;
    },
  );

  app.get(
    '/me/settings/terminal',
    { schema: { ...personal, response: { 200: S.TerminalSettingsSchema } } },
    async (req) => {
      const s = await requireSession(d, req);
      const [r] = await sql<Array<{ settings: T.TerminalSettings }>>`
        select settings from terminal_settings where address = ${s.addr}`;
      return r ? { ...DEFAULT_TERMINAL_SETTINGS, ...r.settings } : DEFAULT_TERMINAL_SETTINGS;
    },
  );

  app.put(
    '/me/settings/terminal',
    {
      schema: {
        ...personal,
        body: TerminalSettingsBody,
        response: { 200: S.TerminalSettingsSchema },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      const filters = JSON.stringify(req.body.pulseFilters);
      if (filters.length > 4096) throw badRequest('pulseFilters is too large (4 KB max)');
      const settings: T.TerminalSettings = { ...req.body };
      await sql`
        insert into terminal_settings (address, settings, updated_at) values (${s.addr}, ${JSON.stringify(settings)}::text::jsonb, now())
        on conflict (address) do update set settings = excluded.settings, updated_at = now()`;
      // Same shape as GET: fields the client did not send come back with their defaults.
      return { ...DEFAULT_TERMINAL_SETTINGS, ...settings };
    },
  );

  app.get(
    '/me/tracked-wallets',
    { schema: { ...personal, response: { 200: z.array(S.TrackedWalletSchema) } } },
    async (req) => {
      const s = await requireSession(d, req);
      const [r] = await sql<
        Array<{ wallets: T.TrackedWallet[] }>
      >`select wallets from tracked_wallets where address = ${s.addr}`;
      return r?.wallets ?? [];
    },
  );

  app.put(
    '/me/tracked-wallets',
    {
      schema: {
        ...personal,
        body: TrackedBody.max(TRACKED_MAX),
        response: { 200: z.array(S.TrackedWalletSchema) },
      },
    },
    async (req) => {
      const s = await requireSession(d, req);
      const seen = new Set<string>();
      const wallets: T.TrackedWallet[] = [];
      for (const w of req.body) {
        if (seen.has(w.address)) continue;
        seen.add(w.address);
        wallets.push({
          address: w.address,
          label: cleanText(w.label, 24),
          color: /^#[0-9a-fA-F]{6}$/.test(w.color) ? w.color : TRACKED_DEFAULT_COLOR,
        });
      }
      await sql`
        insert into tracked_wallets (address, wallets, updated_at) values (${s.addr}, ${JSON.stringify(wallets)}::text::jsonb, now())
        on conflict (address) do update set wallets = excluded.wallets, updated_at = now()`;
      return wallets;
    },
  );
}

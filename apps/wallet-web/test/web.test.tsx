// @vitest-environment jsdom
/**
 * Web wallet shell: the browser-wallet warning on onboarding, the honesty strings, the popup error
 * screens, and the hosting headers that keep approvals out of frames and third-party scripts out.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryStore, WalletEngine } from '@degen/wallet-core';
import { WalletApp } from '@degen/wallet-core/ui';
import { ConnectError } from '../src/connect.tsx';
import { webPlatform } from '../src/platform.ts';

afterEach(cleanup);

describe('web wallet shell', () => {
  it('starts with onboarding and warns that a browser wallet is for small amounts', async () => {
    const engine = new WalletEngine({ store: new MemoryStore() });
    render(
      <WalletApp backend={engine} platform={webPlatform({ variant: 'web' })} history="memory" />,
    );
    expect(await screen.findByText(/use the extension for daily use/i)).toBeTruthy();
    expect(screen.getByText('Testnet. Not financial advice.')).toBeTruthy();
    expect(screen.getAllByText(/Tokens have no value/i).length).toBeGreaterThan(0);
  });

  it('explains why the connect popup cannot start', () => {
    render(<ConnectError reason="bad-origin" />);
    expect(screen.getByText('Cannot connect')).toBeTruthy();
    expect(screen.getByText(/does not name a valid site/)).toBeTruthy();
    cleanup();
    render(<ConnectError reason="no-opener" />);
    expect(screen.getByText(/was not opened by a site/)).toBeTruthy();
  });

  it('platform opens links without an opener reference', () => {
    const opened: unknown[][] = [];
    const original = window.open;
    window.open = ((...args: unknown[]) => {
      opened.push(args);
      return null;
    }) as typeof window.open;
    try {
      webPlatform({ variant: 'web' }).openUrl('https://scan.degen.example/tx/AB');
    } finally {
      window.open = original;
    }
    expect(opened[0]?.[2]).toContain('noopener');
  });
});

describe('hosting headers (netlify.toml)', () => {
  const toml = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'netlify.toml'),
    'utf8',
  );
  const csp = /Content-Security-Policy = "([^"]+)"/.exec(toml)?.[1] ?? '';

  it('forbids framing and foreign or inline scripts', () => {
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toMatch(/script-src 'self';/);
    expect(csp).not.toMatch(/unsafe-eval|wasm-unsafe-eval/);
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(toml).toContain('X-Frame-Options = "DENY"');
  });

  it('keeps the opener link for the popup provider and allows the camera for QR only', () => {
    expect(toml).toContain('Cross-Origin-Opener-Policy = "unsafe-none"');
    expect(toml).toMatch(/Permissions-Policy = "camera=\(self\), microphone=\(\)/);
  });
});

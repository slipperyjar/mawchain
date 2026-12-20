/**
 * Every tx type of the P06 fixtures, decoded from raw bytes and rendered the way the tx page shows
 * it. One snapshot per message type (its first occurrence), in plain text, so a decoder or layout
 * change shows up as a readable diff.
 */
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MSG_TYPES, decodeMsg, missingDecoders, type TokenInfo } from '@degen/sdk';
import { DecodedMessages } from '../src/components/messages';
import { decodeAll, referencedTokens } from '../src/lib/decode';
import { fixtureTxs } from './fixtures';

const text = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** A message card as readable lines: header, summary, `label: value` per field, type URL. */
function cardText(card: Element): string {
  const header = card.querySelector('header');
  const lines = [[...(header?.children ?? [])].map(text).join(' ')];
  const paragraphs = card.querySelectorAll(':scope > p');
  lines.push(text(paragraphs[0]));
  for (const dt of card.querySelectorAll('dt'))
    lines.push(`${text(dt)}: ${text(dt.nextElementSibling)}`);
  lines.push(text(paragraphs[1]));
  return lines.join('\n');
}

/** A stable token context: every referenced TA gets a symbol from its position, 6 decimals. */
function tokenMap(tas: readonly string[]): Map<string, TokenInfo> {
  return new Map([...tas].sort().map((ta, i) => [ta, { symbol: `TKN${i}`, decimals: 6 }]));
}

describe('fixture txs', () => {
  const txs = fixtureTxs();
  const messages = txs.flatMap((t) => t.view.messages);

  it('cover the module messages of the localnet run', () => {
    expect(txs.length).toBeGreaterThan(20);
    expect(new Set(messages.map((m) => m.typeUrl)).size).toBeGreaterThan(10);
  });

  it('decode every message as a known type', () => {
    const unknown = messages
      .map((m) => decodeMsg(m))
      .filter((d) => !d.known)
      .map((d) => d.typeUrl);
    expect(unknown).toEqual([]);
  });

  const firstByType = new Map<string, (typeof txs)[number]>();
  for (const t of txs) {
    for (const m of t.view.messages) if (!firstByType.has(m.typeUrl)) firstByType.set(m.typeUrl, t);
  }

  it.each([...firstByType.keys()].sort())('renders %s', (typeUrl) => {
    const tx = firstByType.get(typeUrl);
    if (!tx) throw new Error(`no fixture tx for ${typeUrl}`);
    const decoded = decodeAll(tx.view.messages, tokenMap(referencedTokens(tx.view.messages)));
    const { container } = render(<DecodedMessages msgs={decoded} />);
    const cards = [...container.querySelectorAll('[data-testid="decoded-msg"]')];
    expect(cards).toHaveLength(tx.view.messages.length);
    const card = cards.find((c) => c.getAttribute('data-type-url') === typeUrl);
    if (!card) throw new Error(`no card for ${typeUrl}`);
    expect(card).not.toHaveTextContent('Unknown message');
    expect(cardText(card)).toMatchSnapshot();
  });
});

describe('registry coverage', () => {
  it('has a decoder for every registered message type', () => {
    expect(missingDecoders()).toEqual([]);
  });

  it.each([...MSG_TYPES.keys()].sort())('renders an empty %s without crashing', (typeUrl) => {
    const decoded = decodeMsg({ typeUrl, value: {} });
    const { container } = render(<DecodedMessages msgs={[decoded]} />);
    expect(container.querySelector('[data-testid="decoded-msg"] h3')?.textContent).toBe(
      decoded.title,
    );
  });
});

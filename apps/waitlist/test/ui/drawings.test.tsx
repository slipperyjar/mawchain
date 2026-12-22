import { fromEmojiAddress } from '@degen/sdk/core';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { AddressAnatomy, BlockConveyor, EXAMPLE, blockTxs } from '../../src/sections/chain.tsx';

afterEach(cleanup);

describe('the block drawing', () => {
  it('gives every block four different kinds of transactions, always the same ones', () => {
    for (let n = 0; n < 40; n++) {
      const labels = blockTxs(n).map((t) => t.label);
      expect(new Set(labels).size).toBe(4);
      expect(blockTxs(n).map((t) => t.label)).toEqual(labels);
    }
  });

  it('shows one open block and closed ones marked final, with no heights or amounts', () => {
    const { container } = render(<BlockConveyor />);
    expect(container.querySelectorAll('.wl-block--open')).toHaveLength(1);
    const closed = [...container.querySelectorAll('.wl-block--final')];
    expect(closed.length).toBeGreaterThan(5);
    for (const b of closed) expect(b.textContent).toContain('Final');
    expect(container.querySelector('.wl-block--open')?.textContent).not.toContain('Final');
    expect(container.textContent).not.toMatch(/\d/);
  });
});

describe('the two spellings of an address', () => {
  it('are the same account, and the button swaps their places', async () => {
    const { container } = render(<AddressAnatomy />);
    const emoji = screen.getByRole('img', { name: 'Emoji address' }).getAttribute('title') ?? '';
    expect(fromEmojiAddress(emoji)).toBe(EXAMPLE);
    const swap = screen.getByRole('button', { name: 'Swap the text and emoji address' });
    const twin = container.querySelector('.wl-twin');
    expect(twin?.classList.contains('wl-twin--swapped')).toBe(false);
    await userEvent.click(swap);
    expect(twin?.classList.contains('wl-twin--swapped')).toBe(true);
    expect(swap.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(swap);
    expect(twin?.classList.contains('wl-twin--swapped')).toBe(false);
  });

  it('explains the parts of the text form only where asked', () => {
    const { rerender } = render(<AddressAnatomy />);
    expect(screen.queryByText('Checksum')).toBeNull();
    rerender(<AddressAnatomy legend />);
    expect(screen.getByText('Checksum')).toBeTruthy();
  });
});

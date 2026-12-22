import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EmojiAddress } from '../src/components/labels';

// 22 emoji from the SDK alphabet (02 §8.1); the component only displays what it is given.
const EMOJI = '🎨🍬🎩🛑🧶🍭🧀🎡🧺🦄🐛🐦🌴🐰🍩📮👕🍎💳☕🚒🐶';

describe('<EmojiAddress/>', () => {
  it('shows the full form under one accessible name with its own copy button', () => {
    render(<EmojiAddress emoji={EMOJI} />);
    const glyphs = screen.getByRole('img', { name: 'Emoji address' });
    expect(glyphs).toHaveTextContent(EMOJI);
    expect(glyphs).toHaveAttribute('title', EMOJI);
    expect(screen.getByRole('button', { name: 'Copy emoji address' })).toBeInTheDocument();
  });

  it('shortens to the first and last four and keeps the full form in the title', () => {
    render(<EmojiAddress emoji={EMOJI} display="short" copy={false} />);
    const glyphs = screen.getByRole('img', { name: 'Emoji address' });
    expect(glyphs.textContent).toBe(
      `${[...EMOJI].slice(0, 4).join('')}…${[...EMOJI].slice(-4).join('')}`,
    );
    expect(glyphs).toHaveAttribute('title', EMOJI);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('lays the 22 emoji out as tiles in grid mode, under one accessible name', () => {
    render(<EmojiAddress emoji={EMOJI} display="grid" copy={false} data-testid="addr" />);
    const grid = screen.getByRole('img', { name: 'Emoji address' });
    const tiles = grid.querySelectorAll('.dg-emoji-addr__tile');
    expect(tiles).toHaveLength(22);
    expect([...tiles].map((t) => t.textContent).join('')).toBe(EMOJI);
    expect(screen.getByTestId('addr')).toHaveClass('dg-emoji-addr--grid');
  });

  it('copies all 22 emoji without the spaces or variation selectors it was given', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const spaced = [...EMOJI].map((e) => `${e}\uFE0F`).join(' ');
    render(<EmojiAddress emoji={spaced} display="short" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy emoji address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(EMOJI));
    expect(screen.getByRole('img', { name: 'Emoji address' })).toHaveAttribute('title', EMOJI);
  });
});

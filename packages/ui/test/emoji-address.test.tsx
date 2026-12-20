import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
});

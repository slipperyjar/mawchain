import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DENOM } from '@degen/config';
import { Amount, Change, Price } from '../src/components/numbers';
import { cleanText } from '../src/lib/sanitize';
import { TokenLabel } from '../src/components/labels';

describe('<Price/>', () => {
  it('renders subscript zeros with a screen-reader hint and the unit', () => {
    const { container } = render(<Price value="0.000004231" tooltip={false} />);
    const sub = container.querySelector('sub');
    expect(sub).toHaveTextContent('5');
    expect(sub).toHaveAttribute('aria-hidden');
    expect(container).toHaveTextContent(`0.05 (5 zeros) 4231${DENOM.display}`);
  });

  it('shows a dash for missing values', () => {
    const { container } = render(<Price value={null} />);
    expect(container).toHaveTextContent('—');
  });
});

describe('<Amount/>', () => {
  it('formats base units by decimals and keeps the exact value for the tooltip', () => {
    render(<Amount value="123456789" decimals={6} symbol="TRNCH" />);
    expect(screen.getByText('123.4567')).toBeInTheDocument();
    expect(screen.getByText('TRNCH')).toBeInTheDocument();
  });

  it('accepts bigint without float conversion', () => {
    render(<Amount value={12345678901234567890n} decimals={18} symbol={null} />);
    expect(screen.getByText('12.3456')).toBeInTheDocument();
  });
});

describe('<Change/>', () => {
  it('uses semantic colour classes by sign', () => {
    const { container, rerender } = render(<Change value="12.4" />);
    expect(container.firstElementChild?.className).toMatch(/up/);
    rerender(<Change value="-3.1" />);
    expect(container.firstElementChild?.className).toMatch(/down/);
  });
});

describe('untrusted token text', () => {
  it('TokenLabel strips bidi overrides from names', () => {
    const evil = `Rat${String.fromCharCode(0x202e)}exe`;
    render(
      <TokenLabel
        token={{
          symbol: 'RAT',
          name: evil,
          image: null,
          ta: null,
          denom: 'udegen',
          origin: 'launchpad',
          hidden: false,
          verified: false,
        }}
      />,
    );
    expect(screen.getByText(cleanText(evil))).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(String.fromCharCode(0x202e));
  });
});

import type { NftItem } from '@degen/types';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ItemCard } from '../src/components/ItemCard';
import { MintProgress } from '../src/components/MintProgress';
import { NftImage, lotLabel } from '../src/components/NftImage';
import { useCart } from '../src/state/cart';

const item = (patch: Partial<NftItem> = {}): NftItem => ({
  collection: 'maw1coll',
  id: '12',
  owner: 'maw1owner',
  ownerName: null,
  name: 'Rat ‮#12',
  image: 'https://media.example/a.webp',
  attributes: [],
  rarityRank: 3,
  listing: {
    id: 77,
    collection: 'maw1coll',
    nftId: '12',
    seller: 'maw1owner',
    price: '2500000',
    expiresAt: null,
    createdAt: 0,
  },
  bestOffer: null,
  lastSale: null,
  ...patch,
});
const coll = { name: 'Rats', royaltyBps: 500, revealed: true, minted: 1000 };

describe('crate card', () => {
  beforeEach(() => useCart.getState().clear());

  it('shows the lot, the rank plate, the price and toggles the cart', () => {
    render(<ItemCard item={item()} collection={coll} me="maw1buyer" />);
    expect(screen.getByText(lotLabel(12))).toBeInTheDocument();
    expect(lotLabel(12)).toMatch(/^LOT #0{2}12$/);
    expect(screen.getByText('RANK 3 / 1000')).toBeInTheDocument();
    // bidi override stripped from untrusted names
    expect(screen.getByRole('link', { name: 'Rat #12' })).toHaveAttribute('href', '/c/maw1coll/12');
    expect(screen.getByText('2.5')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add Rat #12 to cart' }));
    expect(useCart.getState().lines).toMatchObject([
      { listingId: 77, price: '2500000', royaltyBps: 500 },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Rat #12 from cart' }));
    expect(useCart.getState().lines).toEqual([]);
  });

  it('offers no cart button on your own listing or an unlisted item', () => {
    const { rerender } = render(<ItemCard item={item()} collection={coll} me="maw1owner" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('[ YOUR LISTING ]')).toBeInTheDocument();
    rerender(
      <ItemCard item={item({ listing: null, lastSale: '1000000' })} collection={coll} me={null} />,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/Last/)).toBeInTheDocument();
  });

  it('marks unrevealed art and never loads unsafe images', () => {
    const { container, rerender } = render(
      <NftImage src="data:image/png;base64,AA" id="5" alt="x" unrevealed />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(lotLabel(5))).toBeInTheDocument();
    expect(screen.getByText('UNREVEALED')).toBeInTheDocument();
    rerender(<NftImage src="https://media.example/a.webp" alt="art" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      'https://media.example/a.webp',
    );
  });

  it('mint progress', () => {
    const { rerender } = render(<MintProgress minted={412} max={1000} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '412');
    expect(screen.getByText('[ 412 / 1,000 MINTED ]')).toBeInTheDocument();
    rerender(<MintProgress minted={1000} max={1000} />);
    expect(screen.getByText('[ SOLD OUT ]')).toBeInTheDocument();
  });
});

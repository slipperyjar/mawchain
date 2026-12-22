/** `/cart` (P15 §1): the sweep cart as a page (the same panel the bottom sheet shows). */
import { GlassCard } from '@degen/ui';
import { CartPanel } from '../components/Cart';
import { PageHead } from '../components/PageHead';

export function CartPage() {
  return (
    <div className="nft-page max-w-[720px]">
      <PageHead
        eyebrow="Cart"
        title="Sweep cart"
        lead="Every listing in the cart is bought in one transaction, or none is."
      />
      <GlassCard>
        <CartPanel />
      </GlassCard>
    </div>
  );
}

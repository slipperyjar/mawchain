/** `/cart` (P15 §1): the sweep cart as a page (the same panel the bottom sheet shows). */
import { NotchedCard } from '@degen/ui';
import { CartPanel } from '../components/Cart';

export function CartPage() {
  return (
    <div className="mx-auto grid w-full max-w-[720px] gap-gap-lg px-4 py-5 md:px-6">
      <h1 className="m-0 font-display text-28 uppercase text-bone">Sweep cart</h1>
      <NotchedCard marking="[ CART ]">
        <CartPanel />
      </NotchedCard>
    </div>
  );
}

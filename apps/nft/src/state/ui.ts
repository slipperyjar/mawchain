/** App-wide UI state: the wallet picker and the sweep cart sheet open from any page. */
import { create } from 'zustand';

interface UiState {
  connectOpen: boolean;
  cartOpen: boolean;
  openConnect: () => void;
  closeConnect: () => void;
  setCartOpen: (open: boolean) => void;
}

export const useUi = create<UiState>()((set) => ({
  connectOpen: false,
  cartOpen: false,
  openConnect: () => set({ connectOpen: true }),
  closeConnect: () => set({ connectOpen: false }),
  setCartOpen: (cartOpen) => set({ cartOpen }),
}));

/** App-wide UI state: the wallet picker can be opened from any page (trade panel, thread, form). */
import { create } from 'zustand';

interface UiState {
  connectOpen: boolean;
  openConnect: () => void;
  closeConnect: () => void;
}

export const useUi = create<UiState>()((set) => ({
  connectOpen: false,
  openConnect: () => set({ connectOpen: true }),
  closeConnect: () => set({ connectOpen: false }),
}));

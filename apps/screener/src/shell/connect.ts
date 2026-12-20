/** Opens the wallet connect modal from any page (boost, profile edit); WalletControl renders it. */
import { create } from 'zustand';

interface ConnectModalState {
  open: boolean;
  show: () => void;
  hide: () => void;
}

export const useConnectModal = create<ConnectModalState>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

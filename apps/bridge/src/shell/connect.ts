/** Open state of the wallet connect modal, shared by the top bar and every "Connect wallet" CTA. */
import { create } from 'zustand';

interface ConnectModalState {
  open: boolean;
  error: string | null;
}

export const useConnectModal = create<ConnectModalState>(() => ({ open: false, error: null }));

export const openConnect = () => useConnectModal.setState({ open: true, error: null });
export const closeConnect = () => useConnectModal.setState({ open: false, error: null });
export const setConnectError = (error: string | null) => useConnectModal.setState({ error });

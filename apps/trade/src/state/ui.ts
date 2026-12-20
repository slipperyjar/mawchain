/** Open sheets and the token on screen (for hotkeys); not persisted. */
import type { PulseColumn, TokenAddress } from '@degen/types';
import { create } from 'zustand';

export type WalletDialog =
  | { kind: 'manage' }
  | { kind: 'deposit'; walletId: string }
  | { kind: 'withdraw'; walletId: string }
  | { kind: 'export'; walletId: string }
  | { kind: 'remove'; walletId: string };

export interface CurrentToken {
  ta: TokenAddress;
  symbol: string;
  decimals: number;
}

export interface UiState {
  wallet: WalletDialog | null;
  settings: boolean;
  cheatSheet: boolean;
  connect: boolean;
  /** wallet dialog to return to once the connect dialog closes (one modal at a time) */
  afterConnect: WalletDialog | null;
  filters: PulseColumn | null;
  /** mobile trade sheet on the token page */
  tradeSheet: boolean;
  current: CurrentToken | null;
  openWallet: (d: WalletDialog) => void;
  closeWallet: () => void;
  /** opens the connect dialog in place of a wallet dialog, which comes back afterwards */
  connectFrom: (d: WalletDialog) => void;
  /** closes the connect dialog (connected or not) and returns to the dialog that opened it */
  finishConnect: () => void;
  set: (
    patch: Partial<
      Omit<
        UiState,
        'set' | 'openWallet' | 'closeWallet' | 'connectFrom' | 'finishConnect' | 'closeAll'
      >
    >,
  ) => void;
  /** Esc: closes whatever is open; false when nothing was */
  closeAll: () => boolean;
}

export const useUi = create<UiState>((set, get) => ({
  wallet: null,
  settings: false,
  cheatSheet: false,
  connect: false,
  afterConnect: null,
  filters: null,
  tradeSheet: false,
  current: null,
  openWallet: (d) => set({ wallet: d }),
  closeWallet: () => set({ wallet: null }),
  connectFrom: (d) => set({ wallet: null, connect: true, afterConnect: d }),
  finishConnect: () => {
    const back = get().afterConnect;
    set({ connect: false, afterConnect: null, ...(back ? { wallet: back } : {}) });
  },
  set: (patch) => set(patch),
  closeAll: () => {
    const s = get();
    const open =
      !!s.wallet || s.settings || s.cheatSheet || s.connect || !!s.filters || s.tradeSheet;
    if (open)
      set({
        wallet: null,
        settings: false,
        cheatSheet: false,
        connect: false,
        afterConnect: null,
        filters: null,
        tradeSheet: false,
      });
    return open;
  },
}));

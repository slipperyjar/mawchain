/**
 * Background pieces of the shell: hotkeys (P13 §5), user activity for the auto-lock (P13 §1), the
 * sound switch ↔ synced setting bridge.
 */
import { DENOM } from '@degen/config';
import { useEffect } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { toast, useSound } from '@degen/ui';
import { hotkeyAction } from '../lib/hotkeys';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { useTradeActions } from '../terminal/actions';
import { useTerminal } from '../terminal/context';

export function HotkeysRuntime() {
  const enabled = useSettings((s) => s.terminal.hotkeys);
  const navigate = useNavigate();
  const { buy, sell } = useTradeActions();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = hotkeyAction(e);
      if (!a) return;
      // Esc closes our sheets even with hotkeys off (the kit's dialogs close themselves too)
      if (a.kind === 'close') {
        useUi.getState().closeAll();
        return;
      }
      if (!enabled) return;
      const ui = useUi.getState();
      const token = ui.current;
      switch (a.kind) {
        case 'help':
          e.preventDefault();
          ui.set({ cheatSheet: true });
          return;
        case 'search': {
          e.preventDefault();
          document.querySelector<HTMLButtonElement>('.dg-searchbtn')?.click();
          return;
        }
        case 'pulse':
          void navigate({ to: '/pulse' });
          return;
        case 'preset': {
          const presets = useSettings.getState().terminal.presets.buy;
          useSettings.getState().setPrefs({ presetIdx: a.index });
          toast.info(`Preset ${a.index + 1}: ${presets[a.index] ?? ''} ${DENOM.display}`, {
            duration: 1200,
          });
          return;
        }
        case 'buy': {
          if (!token) return;
          const st = useSettings.getState();
          const preset = st.terminal.presets.buy[st.prefs.presetIdx] ?? st.terminal.presets.buy[0];
          if (preset) buy(token, preset, { source: 'hotkey', t0: e.timeStamp });
          return;
        }
        case 'sell':
          if (!token) return;
          sell(token, a.pct * 100, { source: 'hotkey', t0: e.timeStamp });
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, navigate, buy, sell]);
  return null;
}

/** Pointer and key activity restarts the auto-lock clock; a tab back from the background re-checks it. */
export function ActivityRuntime() {
  const { wallets } = useTerminal();
  useEffect(() => {
    let last = 0;
    const touch = () => {
      const now = Date.now();
      if (now - last < 1000) return;
      last = now;
      wallets.touch();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') wallets.checkIdle();
    };
    window.addEventListener('pointerdown', touch, { passive: true });
    window.addEventListener('keydown', touch);
    window.addEventListener('scroll', touch, { passive: true });
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      window.removeEventListener('scroll', touch);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [wallets]);
  return null;
}

/** The kit's sound switch and the synced `sound` setting stay the same. */
export function SoundBridge() {
  const { enabled } = useSound();
  useEffect(() => {
    const st = useSettings.getState();
    if (st.terminal.sound !== enabled) st.setTerminal({ sound: enabled });
  }, [enabled]);
  return null;
}

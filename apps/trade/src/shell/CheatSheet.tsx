/** `?`: the hotkey list (P13 §5). */
import { Dialog } from '../components/Dialog';
import { HOTKEY_HELP } from '../lib/hotkeys';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';

export function CheatSheet() {
  const open = useUi((s) => s.cheatSheet);
  const set = useUi((s) => s.set);
  const enabled = useSettings((s) => s.terminal.hotkeys);
  return (
    <Dialog
      open={open}
      onClose={() => set({ cheatSheet: false })}
      eyebrow="[ HOTKEYS ]"
      title="Keyboard"
      size="sm"
    >
      {!enabled && (
        <p className="mb-3 text-13 text-wait">Hotkeys are off. Turn them on in Settings.</p>
      )}
      <dl className="grid grid-cols-[96px_1fr] gap-x-gap gap-y-2">
        {HOTKEY_HELP.map((h) => (
          <div key={h.keys} className="contents">
            <dt>
              <kbd className="dg-kbd">{h.keys}</kbd>
            </dt>
            <dd className="text-14 text-bone">{h.action}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-13 text-bone-dim">
        Trading keys act on the token page you are on, with the active trading wallets. Keys typed
        into a field never trade.
      </p>
    </Dialog>
  );
}

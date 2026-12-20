import { useSyncExternalStore } from 'react';
import { isSoundEnabled, playSound, setSoundEnabled, subscribeSound } from '../lib/sound';

/** Sound switch state (03 §5). Default off. */
export function useSound(): {
  enabled: boolean;
  setEnabled: (v: boolean) => void;
  play: typeof playSound;
} {
  const enabled = useSyncExternalStore(subscribeSound, isSoundEnabled, () => false);
  return { enabled, setEnabled: setSoundEnabled, play: playSound };
}

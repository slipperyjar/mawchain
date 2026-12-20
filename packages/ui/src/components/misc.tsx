import { Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useSound } from '../hooks/useSound';
import { cn } from '../lib/cn';
import { formatHeight } from '../lib/format';
import { Lockup } from '../brand/Brand';
import { IconButton } from './Button';
import { Switch } from './fields';

/** Sound switch (03 §5): off by default, persisted in localStorage, plays a tick when enabled. */
export function SoundToggle({
  variant = 'icon',
  className,
}: {
  variant?: 'icon' | 'switch';
  className?: string;
}) {
  const { enabled, setEnabled, play } = useSound();
  const toggle = (next: boolean) => {
    setEnabled(next);
    if (next) play('tick');
  };
  if (variant === 'switch') {
    return <Switch className={className} checked={enabled} onChange={toggle} label="Sound" />;
  }
  return (
    <IconButton
      className={className}
      label={enabled ? 'Mute sounds' : 'Enable sounds'}
      pressed={enabled}
      onClick={() => toggle(!enabled)}
    >
      {enabled ? <Volume2 size={18} strokeWidth={1.5} /> : <VolumeX size={18} strokeWidth={1.5} />}
    </IconButton>
  );
}

export const BOOT_SESSION_KEY = 'degen:boot';
const BOOT_MAX_MS = 3000;

export interface BootSequenceProps {
  /** current block height for the «Syncing block …» line */
  height: number | null;
  /** fires once when the sequence ends or is skipped */
  onDone?: () => void;
  /** ignore the once-per-session flag (stories, tests) */
  force?: boolean;
}

/**
 * Hub-only boot screen (03 §5): «Establishing comms… / Syncing block {height}…», at most 3 s,
 * skippable with any key or tap, shown once per session, skipped under reduced motion.
 */
export function BootSequence({ height, onDone, force = false }: BootSequenceProps) {
  const reduce = useReducedMotion();
  const [visible, setVisible] = useState(() => {
    if (force) return true;
    try {
      return globalThis.sessionStorage?.getItem(BOOT_SESSION_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const [step, setStep] = useState(0);
  const done = useRef(false);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    try {
      globalThis.sessionStorage?.setItem(BOOT_SESSION_KEY, '1');
    } catch {
      // private mode: the sequence may show again next load
    }
    setVisible(false);
    onDone?.();
  };

  useEffect(() => {
    if (!visible) return;
    if (reduce) {
      finish();
      return;
    }
    const t1 = setTimeout(() => setStep(1), 700);
    const t2 = setTimeout(() => setStep(2), 1700);
    const t3 = setTimeout(finish, BOOT_MAX_MS);
    const skip = () => finish();
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
    };
    // finish is stable for the lifetime of the sequence
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reduce]);

  if (!visible) return null;
  const lines = [
    'Establishing comms…',
    `Syncing block ${height === null ? '…' : formatHeight(height)}…`,
    'Comms established.',
  ];
  return (
    <div className="dg-boot" role="status" aria-live="polite">
      <div className="dg-boot__inner">
        <Lockup height={28} />
        <ol className="dg-boot__lines dg-mono">
          {lines.slice(0, step + 1).map((l, i) => (
            <li key={l} className={cn(i === step && 'dg-boot__line--current')}>
              <span className="dg-boot__prompt" aria-hidden>
                &gt;
              </span>{' '}
              {l}
            </li>
          ))}
        </ol>
        <button type="button" className="dg-boot__skip dg-mark" onClick={finish}>
          [ SKIP ]
        </button>
      </div>
    </div>
  );
}

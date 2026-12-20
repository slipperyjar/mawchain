import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface TabItem<T extends string = string> {
  id: T;
  label: ReactNode;
  /** small count or mark next to the label */
  badge?: ReactNode;
  disabled?: boolean;
  /** colour of the active underline: chem by default; up/down for Buy/Sell */
  tone?: 'chem' | 'up' | 'down';
}

/** Roving focus over a row of buttons (Arrow keys, Home, End). Returns the keydown handler. */
function useRoving<T extends string>(
  items: Array<{ id: T; disabled?: boolean }>,
  value: T,
  onChange: (v: T) => void,
  orientation: 'horizontal' | 'vertical' = 'horizontal',
) {
  const refs = useRef(new Map<T, HTMLButtonElement | null>());
  const onKeyDown = (e: KeyboardEvent) => {
    const enabled = items.filter((i) => !i.disabled);
    const idx = enabled.findIndex((i) => i.id === value);
    const next = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
    const prev = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
    let target: T | undefined;
    if (e.key === next) target = enabled[(idx + 1) % enabled.length]?.id;
    else if (e.key === prev) target = enabled[(idx - 1 + enabled.length) % enabled.length]?.id;
    else if (e.key === 'Home') target = enabled[0]?.id;
    else if (e.key === 'End') target = enabled[enabled.length - 1]?.id;
    if (target === undefined) return;
    e.preventDefault();
    onChange(target);
    refs.current.get(target)?.focus();
  };
  const setRef = (id: T) => (el: HTMLButtonElement | null) => {
    refs.current.set(id, el);
  };
  return { onKeyDown, setRef };
}

export interface TabsProps<T extends string> {
  items: Array<TabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  /** accessible name of the tab list */
  label: string;
  /** underline (default) or boxed segments */
  variant?: 'line' | 'boxed';
  /** stretch tabs to the full width */
  fill?: boolean;
  /** renders the active panel with proper aria wiring */
  renderPanel?: (id: T) => ReactNode;
  className?: string;
}

/** WAI-ARIA tabs with roving focus; the active tab gets the chem underline (03 §2). */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  label,
  variant = 'line',
  fill = false,
  renderPanel,
  className,
}: TabsProps<T>) {
  const base = useId().replace(/:/g, '');
  const { onKeyDown, setRef } = useRoving(items, value, onChange);
  return (
    <>
      <div
        role="tablist"
        aria-label={label}
        className={cn('dg-tabs', `dg-tabs--${variant}`, fill && 'dg-tabs--fill', className)}
        onKeyDown={onKeyDown}
      >
        {items.map((t) => {
          const active = t.id === value;
          return (
            <button
              key={t.id}
              ref={setRef(t.id)}
              id={`${base}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={renderPanel ? `${base}-panel-${t.id}` : undefined}
              tabIndex={active ? 0 : -1}
              disabled={t.disabled}
              className={cn('dg-tab', active && 'dg-tab--active', t.tone && `dg-tab--${t.tone}`)}
              onClick={() => onChange(t.id)}
            >
              <span>{t.label}</span>
              {t.badge !== undefined && <span className="dg-tab__badge">{t.badge}</span>}
            </button>
          );
        })}
      </div>
      {renderPanel && (
        <div
          role="tabpanel"
          id={`${base}-panel-${value}`}
          aria-labelledby={`${base}-tab-${value}`}
          tabIndex={0}
          className="dg-tabpanel"
        >
          {renderPanel(value)}
        </div>
      )}
    </>
  );
}

export interface SegmentOption<T extends string = string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  /** accessible label when `label` is an icon */
  ariaLabel?: string;
}

export interface SegmentedControlProps<T extends string> {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: 'sm' | 'md';
  className?: string;
}

/** Radio-group style segmented switch (timeframes, price/mcap, presets). */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
  className,
}: SegmentedControlProps<T>) {
  const items = options.map((o) => ({ id: o.value, disabled: o.disabled }));
  const { onKeyDown, setRef } = useRoving(items, value, onChange);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn('dg-seg', `dg-seg--${size}`, className)}
      onKeyDown={onKeyDown}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            ref={setRef(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.ariaLabel}
            tabIndex={active ? 0 : -1}
            disabled={o.disabled}
            className={cn('dg-seg__item', active && 'dg-seg__item--active')}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

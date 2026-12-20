import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { decToNumber } from '../lib/decimal';

export interface SparklineProps {
  /** series of Dec strings or numbers (display only) */
  values: Array<string | number>;
  width?: number;
  height?: number;
  /** colour by sign of last − first (default) or force a tone */
  tone?: 'auto' | 'up' | 'down' | 'flat';
  /** accessible summary, e.g. "24h price, +12.4%" */
  label?: string;
  className?: string;
}

/** Own SVG sparkline, 1.5px stroke, coloured by the sign of the change (03 §6). */
export function Sparkline({
  values,
  width = 96,
  height = 28,
  tone = 'auto',
  label,
  className,
}: SparklineProps) {
  const { d, dir } = useMemo(() => {
    const nums = values.map((v) => (typeof v === 'number' ? v : decToNumber(v)));
    if (nums.length < 2) return { d: '', dir: 'flat' as const };
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const span = max - min || 1;
    const pad = 1.5;
    const step = (width - pad * 2) / (nums.length - 1);
    const path = nums
      .map((n, i) => {
        const x = pad + i * step;
        const y = max === min ? height / 2 : pad + (1 - (n - min) / span) * (height - pad * 2);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join('');
    const first = nums[0] ?? 0;
    const last = nums[nums.length - 1] ?? first;
    return {
      d: path,
      dir: last > first ? ('up' as const) : last < first ? ('down' as const) : ('flat' as const),
    };
  }, [values, width, height]);
  const t = tone === 'auto' ? dir : tone;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={cn('dg-spark', `dg-spark--${t}`, className)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {d ? (
        <path d={d} fill="none" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      ) : (
        <line
          x1={0}
          x2={width}
          y1={height / 2}
          y2={height / 2}
          strokeWidth={1}
          strokeDasharray="2 3"
          className="dg-spark__none"
        />
      )}
    </svg>
  );
}

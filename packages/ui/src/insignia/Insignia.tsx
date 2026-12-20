import type { SVGProps } from 'react';
import { cn } from '../lib/cn';
import { INSIGNIA, INSIGNIA_DOT_R, INSIGNIA_STROKE, type InsigniaApp } from './paths';

export type InsigniaTone = 'bone' | 'dim' | 'olive' | 'khaki';

export interface InsigniaProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  app: InsigniaApp;
  /** px, default 24 (the drawing grid) */
  size?: number;
  /** stroke colour */
  tone?: InsigniaTone;
  /** pulse the accent dot (live app); disabled under reduced motion via CSS */
  live?: boolean;
  /** accessible name; null renders the glyph as decoration */
  title?: string | null;
}

/** Monochrome app icon with its accent dot (03 §4). */
export function Insignia({
  app,
  size = 24,
  tone = 'bone',
  live = false,
  title,
  className,
  ...rest
}: InsigniaProps) {
  const g = INSIGNIA[app];
  const label = title === undefined ? `${g.label} icon` : title;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={INSIGNIA_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('dg-insignia', `dg-insignia--${tone}`, live && 'dg-insignia--live', className)}
      role={label ? 'img' : undefined}
      aria-label={label ?? undefined}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
    >
      {g.paths.map((d) => (
        <path key={d} d={d} />
      ))}
      <circle
        className="dg-insignia__dot"
        cx={g.dot[0]}
        cy={g.dot[1]}
        r={INSIGNIA_DOT_R}
        stroke="none"
      />
    </svg>
  );
}

/** Factory for the per-app entry points `@degen/ui/insignia/<app>`. */
export function makeInsignia(app: InsigniaApp) {
  function AppInsignia(props: Omit<InsigniaProps, 'app'>) {
    return <Insignia app={app} {...props} />;
  }
  AppInsignia.displayName = `Insignia(${app})`;
  return AppInsignia;
}

import { useId, useMemo } from 'react';
import { cn } from '../lib/cn';
import { generateTopo } from '../lib/topo';

export interface TopoBackgroundProps {
  /** same seed → same terrain (e.g. the app id or a token TA) */
  seed?: string | number;
  /** drawing width/height of the generated field; it is scaled to cover the parent */
  width?: number;
  height?: number;
  /** film grain at 3% (03 §4) */
  grain?: boolean;
  /** chem glow behind the live element, positioned in % of the box */
  glow?: { x: number; y: number } | null;
  className?: string;
}

/**
 * Procedural topographic contour lines + grain (03 §4): hub and Pump hero only — apps stay flat.
 * Absolutely positioned; put it as the first child of a `position: relative` container.
 */
export function TopoBackground({
  seed = 'trench',
  width = 1600,
  height = 900,
  grain = true,
  glow = null,
  className,
}: TopoBackgroundProps) {
  const lines = useMemo(() => generateTopo({ seed, width, height }), [seed, width, height]);
  const id = useId().replace(/:/g, '');
  return (
    <div className={cn('dg-topo', className)} aria-hidden="true">
      {glow && <div className="dg-topo__glow" style={{ left: `${glow.x}%`, top: `${glow.y}%` }} />}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid slice"
        className="dg-topo__svg"
      >
        <g fill="none" strokeLinejoin="round">
          {lines.map((l, i) => (
            <path key={i} d={l.d} className={l.major ? 'dg-topo__major' : 'dg-topo__minor'} />
          ))}
        </g>
      </svg>
      {grain && (
        <svg className="dg-topo__grain" width="100%" height="100%">
          <filter id={`grain-${id}`}>
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.9"
              numOctaves="2"
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter={`url(#grain-${id})`} />
        </svg>
      )}
    </div>
  );
}

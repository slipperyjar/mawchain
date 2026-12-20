import { cn } from '../lib/cn';

export type GlassBackdropVariant = 'hero' | 'page' | 'band';

/**
 * Fluted glass over the cyan field, as on the brand banner (03 §4): vertical ribs, a soft
 * diagonal white light and a slow drift. CSS gradients only. It fills its parent absolutely and
 * sits behind the content: give the parent `position: relative; isolation: isolate` (or the
 * `dg-glass-host` class). `hero` fades out at the bottom, `page` is a lighter header, `band` is a
 * full-strength strip for a closing call to action.
 */
export function GlassBackdrop({
  variant = 'hero',
  className,
}: {
  variant?: GlassBackdropVariant;
  className?: string;
}) {
  return (
    <div className={cn('dg-glass', `dg-glass--${variant}`, className)} aria-hidden>
      <span className="dg-glass__light" />
      <span className="dg-glass__ribs" />
    </div>
  );
}

/** Share → Embed (P12 §3): pick timeframe, scale and height, preview the iframe, copy the code. */
import { useState } from 'react';
import type { Timeframe } from '@degen/types';
import { CopyButton, Modal, SegmentedControl } from '@degen/ui';
import { EMBED_TIMEFRAMES, embedUrl, iframeSnippet, type EmbedMode } from '../../lib/embed';

const HEIGHTS = ['320', '420', '560'] as const;
type Height = (typeof HEIGHTS)[number];

export function EmbedDialog({
  ta,
  symbol,
  open,
  onClose,
}: {
  ta: string;
  symbol: string;
  open: boolean;
  onClose: () => void;
}) {
  const [tf, setTf] = useState<Timeframe>('15m');
  const [mode, setMode] = useState<EmbedMode>('price');
  const [height, setHeight] = useState<Height>('420');
  const snippet = iframeSnippet(ta, symbol, { tf, mode, height: Number(height) });
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow="[ EMBED ]"
      title={`Embed the ${symbol} chart`}
      description="Paste the code into any site. The chart stays live and links back to the screener."
    >
      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2">
          <SegmentedControl<Timeframe>
            label="Timeframe"
            size="sm"
            value={tf}
            onChange={setTf}
            options={EMBED_TIMEFRAMES.map((t) => ({ value: t, label: t }))}
          />
          <SegmentedControl<EmbedMode>
            label="Scale"
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'price', label: 'Price' },
              { value: 'mcap', label: 'MCap' },
            ]}
          />
          <SegmentedControl<Height>
            label="Height"
            size="sm"
            value={height}
            onChange={setHeight}
            options={HEIGHTS.map((h) => ({ value: h, label: `${h}px` }))}
          />
        </div>
        <iframe
          key={`${tf}-${mode}`}
          src={embedUrl(ta, { tf, mode })}
          title={`${symbol} chart preview`}
          width="100%"
          height={Number(height)}
          className="border border-line"
          loading="lazy"
        />
        <div className="relative">
          <pre className="code-block m-0 pr-10" aria-label="Embed code">
            {snippet}
          </pre>
          <span className="absolute right-1 top-1">
            <CopyButton value={snippet} label="Copy embed code" toastText="Embed code copied" />
          </span>
        </div>
      </div>
    </Modal>
  );
}

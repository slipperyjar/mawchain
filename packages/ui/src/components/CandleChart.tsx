import type { Candle, Timeframe } from '@degen/types';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { numberToPlain } from '../lib/decimal';
import { formatCompact, formatPrice } from '../lib/format';
import { FONT_FAMILY, TAG_COLORS, themeColors, withAlpha } from '../tokens';
import { useTheme } from '../hooks/useTheme';
import {
  diffCandles,
  priceLineValue,
  snapMarkers,
  stackMarkers,
  toBars,
  toVolume,
  type ChartMarker,
  type ChartMode,
  type ChartPriceLine,
} from './chart-data';
import { EmptyState, ErrorState, Skeleton } from './feedback';
import { SegmentedControl } from './Tabs';

export type { ChartMarker, ChartMode, ChartPriceLine } from './chart-data';

export const DEFAULT_TIMEFRAMES: Timeframe[] = ['1s', '15s', '1m', '5m', '15m', '1h', '4h', '1d'];

export interface CandleChartProps {
  candles: Candle[];
  timeframe: Timeframe;
  onTimeframe?: (tf: Timeframe) => void;
  timeframes?: Timeframe[];
  /** called when the user scrolls to the left edge: fetch older candles and prepend them */
  onLoadMore?: () => void;
  /** own trades: triangles up/down with the amount; `tag` markers are tracked wallets' trades */
  markers?: ChartMarker[];
  /** horizontal levels, e.g. the average entry price (P13) */
  priceLines?: ChartPriceLine[];
  /** axis/crosshair formatter; default: subscript-zero price or compact mcap */
  priceFormatter?: (value: number) => string;
  mode?: ChartMode;
  onModeChange?: (mode: ChartMode) => void;
  /** total supply in whole tokens (Dec) for mcap mode */
  supply?: string | null;
  height?: number;
  loading?: boolean;
  error?: ReactNode;
  onRetry?: () => void;
  /** toolbar slot (e.g. live dot) */
  toolbarEnd?: ReactNode;
  className?: string;
}

const toTime = (s: number) => s as UTCTimestamp;

const MONO_FACE = "'Geist Mono'";

function monoFontLoaded(): boolean {
  if (typeof document === 'undefined' || !('fonts' in document)) return true;
  try {
    return document.fonts.check(`11px ${MONO_FACE}`);
  } catch {
    return true;
  }
}

/**
 * Lightweight Charts wrapper with the 03 §6 theme: transparent background, --line grid at 50%,
 * Geist Mono 11 axes, up/down fill candles, volume at 35%, a dashed accent crosshair and last-price
 * line, no watermark. Colours follow the page theme (glass or ink) and switch with it. The last
 * candle updates in place; older candles prepend without losing position.
 */
export function CandleChart({
  candles,
  timeframe,
  onTimeframe,
  timeframes = DEFAULT_TIMEFRAMES,
  onLoadMore,
  markers,
  priceLines,
  priceFormatter,
  mode = 'price',
  onModeChange,
  supply = null,
  height = 360,
  loading,
  error,
  onRetry,
  toolbarEnd,
  className,
}: CandleChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candle = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volume = useRef<ISeriesApi<'Histogram'> | null>(null);
  const markerApi = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const lineApi = useRef<IPriceLine[]>([]);
  const prev = useRef<Candle[]>([]);
  // mode/supply change every price: the next data pass redraws fully
  const prevKey = useRef('');
  // Until the user pans or zooms, keep the series fitted when the container size settles or changes.
  const autoFit = useRef(true);
  const loadMore = useRef(onLoadMore);
  loadMore.current = onLoadMore;
  const fmt = useRef<(v: number) => string>(() => '');
  fmt.current =
    priceFormatter ??
    (mode === 'mcap'
      ? (v) => formatCompact(numberToPlain(v))
      : (v) => formatPrice(numberToPlain(v)));

  const showChart = !error && candles.length > 0;
  const theme = useTheme();
  const P = themeColors(theme);

  // Create once per mount of the canvas host.
  // Lightweight Charts measures axis labels once with the font it sees at creation; wait for the
  // self-hosted mono face (cap 1.5 s) so the price scale is not sized with a fallback font.
  const [fontReady, setFontReady] = useState(() => monoFontLoaded());
  useEffect(() => {
    if (fontReady) return;
    let alive = true;
    const done = () => {
      if (alive) setFontReady(true);
    };
    const t = setTimeout(done, 1500);
    document.fonts.load(`11px ${MONO_FACE}`).then(done, done);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [fontReady]);

  useEffect(() => {
    if (!showChart || !fontReady || !host.current) return;
    const c = createChart(host.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: P['bone-faint'],
        fontFamily: FONT_FAMILY.mono,
        fontSize: 11,
        attributionLogo: false, // attribution is the visible link in the chart footer (Apache-2.0 NOTICE)
      },
      grid: {
        vertLines: { color: withAlpha(P.line, 0.5) },
        horzLines: { color: withAlpha(P.line, 0.5) },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: P.chem,
          style: LineStyle.Dashed,
          width: 1,
          labelBackgroundColor: P.chem,
        },
        horzLine: {
          color: P.chem,
          style: LineStyle.Dashed,
          width: 1,
          labelBackgroundColor: P.chem,
        },
      },
      rightPriceScale: { borderColor: P.line },
      timeScale: {
        borderColor: P.line,
        timeVisible: true,
        secondsVisible: timeframe === '1s' || timeframe === '15s',
      },
      // prices and mcap are never negative: the scale margins under a series near zero would
      // otherwise print negative ticks, so those ticks stay blank
      localization: { priceFormatter: (v: number) => (v < 0 ? '' : fmt.current(v)) },
    });
    const s = c.addSeries(CandlestickSeries, {
      upColor: P['up-fill'],
      downColor: P['down-fill'],
      borderUpColor: P['up-fill'],
      borderDownColor: P['down-fill'],
      wickUpColor: P['up-fill'],
      wickDownColor: P['down-fill'],
      priceLineColor: P.chem,
      priceLineStyle: LineStyle.Solid,
      priceFormat: {
        type: 'custom',
        minMove: 1e-12,
        formatter: (v: number) => (v < 0 ? '' : fmt.current(v)),
      },
    });
    const v = c.addSeries(HistogramSeries, {
      priceScaleId: '',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    v.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    s.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.24 } });
    c.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (range && range.from < 8) loadMore.current?.();
    });
    const el = host.current;
    const stopAutoFit = () => {
      autoFit.current = false;
    };
    el.addEventListener('pointerdown', stopAutoFit);
    el.addEventListener('wheel', stopAutoFit, { passive: true });
    el.addEventListener('keydown', stopAutoFit);
    const ro = new ResizeObserver(() => {
      if (autoFit.current) c.timeScale().fitContent();
    });
    ro.observe(el);
    chart.current = c;
    candle.current = s;
    volume.current = v;
    markerApi.current = createSeriesMarkers(s, []);
    prev.current = [];
    prevKey.current = '';
    return () => {
      ro.disconnect();
      el.removeEventListener('pointerdown', stopAutoFit);
      el.removeEventListener('wheel', stopAutoFit);
      el.removeEventListener('keydown', stopAutoFit);
      c.remove();
      chart.current = null;
      candle.current = null;
      volume.current = null;
      markerApi.current = null;
      lineApi.current = [];
      prev.current = [];
    };
    // timeframe affects only seconds visibility (separate effect below); a theme switch rebuilds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showChart, fontReady, theme]);

  useEffect(() => {
    chart.current?.applyOptions({
      timeScale: { secondsVisible: timeframe === '1s' || timeframe === '15s' },
    });
  }, [timeframe]);

  // Data: diff against the previous array → update / append / prepend / reset.
  useEffect(() => {
    const s = candle.current;
    const v = volume.current;
    const c = chart.current;
    if (!s || !v || !c) return;
    const bars = toBars(candles, mode, supply);
    const vols = toVolume(candles).map((x) => ({
      time: toTime(x.time),
      value: x.value,
      color: withAlpha(x.up ? P['up-fill'] : P['down-fill'], 0.35),
    }));
    const key = `${mode}|${supply ?? ''}`;
    const d =
      key === prevKey.current
        ? diffCandles(prev.current, candles)
        : { kind: 'reset' as const, added: 0 };
    prevKey.current = key;
    if (d.kind === 'update-last' || d.kind === 'append') {
      // the previous last candle may have closed with new values, so it is rewritten too
      const tail = d.kind === 'append' ? d.added + 1 : 1;
      for (const b of bars.slice(-tail)) s.update({ ...b, time: toTime(b.time) });
      for (const x of vols.slice(-tail)) v.update(x);
    } else if (d.kind === 'prepend') {
      const range = c.timeScale().getVisibleLogicalRange();
      s.setData(bars.map((b) => ({ ...b, time: toTime(b.time) })));
      v.setData(vols);
      if (range)
        c.timeScale().setVisibleLogicalRange({
          from: range.from + d.added,
          to: range.to + d.added,
        });
    } else if (d.kind === 'reset') {
      s.setData(bars.map((b) => ({ ...b, time: toTime(b.time) })));
      v.setData(vols);
      autoFit.current = true;
      c.timeScale().fitContent();
    }
    prev.current = candles;
    markerApi.current?.setMarkers(
      stackMarkers(snapMarkers(markers ?? [], bars)).map((m) => {
        const tag = m.tag ? TAG_COLORS[(m.tag - 1) % TAG_COLORS.length] : undefined;
        return {
          time: toTime(m.time),
          position: m.side === 'buy' ? 'belowBar' : 'aboveBar',
          shape: tag ? 'circle' : m.side === 'buy' ? 'arrowUp' : 'arrowDown',
          color: tag ?? (m.side === 'buy' ? P['up-fill'] : P['down-fill']),
          text: m.label,
        };
      }),
    );
    // P follows theme
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, markers, mode, supply, showChart, fontReady, theme]);

  // Price levels (average entry): redrawn when the level, mode or supply changes.
  const linesKey = (priceLines ?? []).map((l) => `${l.id}:${l.price}:${l.label}:${l.tone ?? ''}`);
  const linesSig = `${linesKey.join('|')}|${mode}|${supply ?? ''}`;
  useEffect(() => {
    const s = candle.current;
    if (!s) return;
    for (const l of lineApi.current) s.removePriceLine(l);
    lineApi.current = (priceLines ?? []).map((l) =>
      s.createPriceLine({
        price: priceLineValue(l.price, mode, supply),
        color: l.tone === 'wait' ? P['wait-fill'] : l.tone === 'bone' ? P.bone : P.chem,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: l.label,
      }),
    );
    // priceLines identity changes every render; the signature is what matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linesSig, showChart, fontReady, theme]);

  return (
    <div className={cn('dg-chart', className)}>
      <div className="dg-chart__toolbar">
        {onTimeframe && (
          <SegmentedControl
            size="sm"
            label="Timeframe"
            value={timeframe}
            onChange={onTimeframe}
            options={timeframes.map((t) => ({ value: t, label: t }))}
          />
        )}
        {onModeChange && (
          <SegmentedControl
            size="sm"
            label="Chart value"
            value={mode}
            onChange={onModeChange}
            options={[
              { value: 'price', label: 'Price' },
              { value: 'mcap', label: 'MCap' },
            ]}
          />
        )}
        <span className="dg-chart__toolbar-end">{toolbarEnd}</span>
      </div>
      <div className="dg-chart__area" style={{ height }}>
        {error ? (
          <ErrorState compact message={error} onRetry={onRetry} />
        ) : candles.length === 0 ? (
          loading ? (
            <Skeleton height="100%" />
          ) : (
            <EmptyState compact phrase="Quiet for now. Waiting for the first trade." />
          )
        ) : (
          <div
            ref={host}
            className="dg-chart__canvas"
            role="img"
            aria-label={`${mode === 'mcap' ? 'Market cap' : 'Price'} chart, ${timeframe} candles`}
          />
        )}
      </div>
      <div className="dg-chart__foot">
        <a
          href="https://www.tradingview.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="dg-chart__credit"
        >
          Charts by TradingView
        </a>
      </div>
    </div>
  );
}

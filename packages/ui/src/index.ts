/**
 * @degen/ui — the MAW design system (03-design-system.md): cyan fluted glass, ink type, Geist.
 * Import styles once per app: `import '@degen/ui/styles.css'`.
 */

// tokens + helpers
export * from './tokens';
export { cn } from './lib/cn';
export { unbracket } from './lib/label';
export * from './lib/format';
export {
  parseDec,
  compareDec,
  mulDec,
  baseToDec,
  decToNumber,
  numberToPlain,
  signOf,
  toScaled,
  fromScaled,
  type DecParts,
} from './lib/decimal';
export {
  cleanText,
  cleanMultiline,
  hasUnsafeChars,
  safeHttpUrl,
  isPlaceholderUrl,
  urlHost,
} from './lib/sanitize';
export { createLinks, links, type Links } from './lib/links';
export { copyText } from './lib/clipboard';
export {
  playSound,
  isSoundEnabled,
  setSoundEnabled,
  SOUND_STORAGE_KEY,
  type SoundName,
} from './lib/sound';
export { camoFor, type Camo } from './lib/identicon';
export { generateTopo, type TopoLine, type TopoOptions } from './lib/topo';

// hooks
export { useReducedMotion } from './hooks/useReducedMotion';
export { useMediaQuery, useIsMobile, MOBILE_QUERY } from './hooks/useMediaQuery';
export { useNow } from './hooks/useNow';
export { useFlashKeys } from './hooks/useFlashKeys';
export { useSound } from './hooks/useSound';
export { useHotkey } from './hooks/useHotkey';
export { useTheme } from './hooks/useTheme';

// brand + insignia
export * from './brand/index';
export * from './insignia/index';

// components
export * from './components/Button';
export * from './components/fields';
export * from './components/AddressInput';
export * from './components/Tabs';
export * from './components/overlay';
export * from './components/toast';
export * from './components/feedback';
export * from './components/numbers';
export * from './components/labels';
export * from './components/DataTable';
export * from './components/Sparkline';
export * from './components/CandleChart';
export {
  toBars,
  toVolume,
  snapMarkers,
  stackMarkers,
  MAX_MARKERS_PER_BAR,
  diffCandles,
  priceLineValue,
} from './components/chart-data';
export * from './components/icons';
export * from './components/bars';
export * from './components/TradeFeed';
export * from './components/wallet';
export * from './components/tx';
export * from './components/TradePanel';
export * from './components/token';
export * from './components/CommandPalette';
export * from './components/chrome';
export * from './components/misc';

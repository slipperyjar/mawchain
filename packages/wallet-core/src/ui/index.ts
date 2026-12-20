/**
 * Shared wallet screens (P08 §2) for the web wallet and the extension. Import the styles once:
 * `import '@degen/ui/styles.css'; import '@degen/wallet-core/ui/styles.css';`
 */
export {
  WalletApp,
  createWalletRouter,
  type WalletAppProps,
  type WalletHistory,
  type WalletRouter,
} from './App.tsx';
export {
  useAccount,
  useBackend,
  usePlatform,
  useView,
  useWalletUi,
  errorText,
  type WalletPlatform,
  type WalletVariant,
} from './context.tsx';
export { styleNumber, formatDec } from './format.tsx';
export { toReviewMessages, OriginHeader, RiskPanel, TxDetails, QrCode } from './components.tsx';
export { parseScanned } from './scanner.tsx';
export { MAX_SEND_FEE_RESERVE } from './screens/send.tsx';

/**
 * Repository folder of every app that has a dev port (00 §5). Keys match `chain.json → apps`.
 * Repo layout, not a network parameter: it is not renamed by `pnpm rename`.
 */
export const APP_DIRS = {
  hub: 'apps/hub',
  wallet: 'apps/wallet-web',
  swap: 'apps/swap',
  pump: 'apps/pump',
  screener: 'apps/screener',
  trade: 'apps/trade',
  bridge: 'apps/bridge',
  nft: 'apps/nft',
  scan: 'apps/scan',
  faucet: 'apps/faucet',
  quests: 'apps/quests',
  docs: 'apps/docs',
  names: 'apps/names',
  waitlist: 'apps/waitlist',
} as const;

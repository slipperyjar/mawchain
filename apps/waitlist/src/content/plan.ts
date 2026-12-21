/**
 * The roadmap (the /roadmap/ page and the home teaser), how the waitlist works and the FAQ
 * (/waitlist/). The roadmap is the public view of 04-roadmap §2: the engineering blocks are done
 * through "Core build"; what follows is the order the network opens in. No dates: a phase ends
 * when its test passes.
 */
import { BRAND } from '@degen/config';
import { PREFIX } from './chain.ts';
import { PHASE_LABEL, PRODUCTS, type Phase } from './products.ts';

export type StageId = 'build' | 'network' | 'testnet' | 'mainnet';
export type PhaseState = 'done' | 'now' | 'next' | 'later';

export interface PlanStage {
  id: StageId;
  title: string;
  line: string;
}

export const STAGES: PlanStage[] = [
  { id: 'build', title: 'Build', line: 'The chain, its apps and the line to get in.' },
  {
    id: 'network',
    title: 'Network',
    line: 'People run the nodes and validators before anyone trades.',
  },
  {
    id: 'testnet',
    title: 'Testnet',
    line: 'The apps open in waves, then the network is pushed until it breaks.',
  },
  { id: 'mainnet', title: 'Mainnet', line: 'Outside audits, a reviewed genesis, then launch.' },
];

export interface PlanPhase {
  code: string;
  title: string;
  stage: StageId;
  /** what has to be true for the phase to be done, in plain words */
  gate: string;
  items: string[];
  state: PhaseState;
  /** the product milestone that goes live in this phase (products.ts) */
  ships?: Phase;
}

export const PHASES: PlanPhase[] = [
  {
    code: 'PHASE 00',
    title: 'Spec and design',
    stage: 'build',
    gate: 'Done: one spec for the chain, the API and the look of every app.',
    items: [
      'Chain spec: modules, messages, events and errors.',
      'One config names the network, its prefix and its coin.',
      'One design system and one SDK for every app.',
    ],
    state: 'done',
  },
  {
    code: 'PHASE 01',
    title: 'Core build',
    stage: 'build',
    gate: 'Done: the chain and every app run end to end on a local network.',
    items: [
      'Native modules: tokens, bonding curves, pools, NFTs and names.',
      `Indexer, API, SDK and ${PRODUCTS.length} apps in one codebase.`,
      'Property tests and long simulations of the chain.',
    ],
    state: 'done',
  },
  {
    code: 'PHASE 02',
    title: 'Waitlist',
    stage: 'build',
    gate: 'Open now. Early access follows your spot in line.',
    items: [
      'Sign in with X and take the next spot in line.',
      'Post your card and bring your friends in.',
      'Your spot sets the order of early access.',
    ],
    state: 'now',
  },
  {
    code: 'PHASE 03',
    title: 'Private devnet',
    stage: 'network',
    gate: 'Done when the devnet runs for two weeks without a halt.',
    items: [
      'Team validators in several regions, one-second blocks.',
      'Explorer, faucet and RPC endpoints tried in-house.',
      'The first chain upgrade rehearsed on a live network.',
    ],
    state: 'next',
  },
  {
    code: 'PHASE 04',
    title: 'Node runners',
    stage: 'network',
    gate: 'Done when community full nodes stay in sync for a week.',
    items: [
      'Public node guides and a one-command setup.',
      'Community full nodes and RPC endpoints on a public status page.',
      'Snapshots and state sync, so a new node catches up in minutes.',
    ],
    state: 'later',
  },
  {
    code: 'PHASE 05',
    title: 'Validator testnet',
    stage: 'network',
    gate: 'Done when community validators carry the chain through an upgrade without the team.',
    items: [
      'Validators join with a genesis transaction and stake test coins.',
      'Downtime and slashing drills, governance votes.',
      'A live chain upgrade run by the validator set.',
    ],
    state: 'later',
  },
  {
    code: 'PHASE 06',
    title: PHASE_LABEL['α'],
    stage: 'testnet',
    gate: 'Done when a newcomer goes from wallet to a graduated coin without help.',
    items: [
      'Wallet, faucet, launchpad, swap, screener and explorer go live.',
      'Get test coins, launch a coin, trade it through graduation.',
      'Access opens in waves, from the top of the waitlist down.',
    ],
    state: 'later',
    ships: 'α',
  },
  {
    code: 'PHASE 07',
    title: PHASE_LABEL['β'],
    stage: 'testnet',
    gate: 'Done when the terminal, bridge, NFT market and campaign all run.',
    items: [
      'Terminal with Pulse and trading wallets.',
      'Bridge from Solana devnet and Base Sepolia.',
      'NFT drops and market, names, the testnet campaign.',
    ],
    state: 'later',
    ships: 'β',
  },
  {
    code: 'PHASE 08',
    title: 'Stress and chaos',
    stage: 'testnet',
    gate: 'Done after 72 hours under load without an incident.',
    items: [
      'Load tests well above the traffic we expect.',
      'Chaos drills: validators down, a network split, a stuck relayer.',
      'Runbooks proven by drills, not by reading.',
    ],
    state: 'later',
  },
  {
    code: 'PHASE 09',
    title: 'Audits',
    stage: 'mainnet',
    gate: 'Done when every finding is fixed or explained in public.',
    items: [
      'Outside review of the chain modules and the bridge.',
      'A public bug bounty.',
      'Reports published together with the fixes.',
    ],
    state: 'later',
  },
  {
    code: 'PHASE 10',
    title: 'Genesis',
    stage: 'mainnet',
    gate: 'Done when the validator set has reviewed and signed the final genesis.',
    items: [
      'Mainnet parameters published for comment.',
      'Validators gathered, genesis rehearsed end to end.',
      'Testnet balances do not carry over.',
    ],
    state: 'later',
  },
  {
    code: 'PHASE 11',
    title: 'Mainnet',
    stage: 'mainnet',
    gate: 'The network goes live with its validator set.',
    items: [
      'Genesis with the community validator set.',
      'Apps move over one by one, each after its own checks.',
      'The testnet stays up for builders.',
    ],
    state: 'later',
  },
];

/** The home teaser: the last finished phase, the current one and the next two. */
export function teaserPhases(): PlanPhase[] {
  const now = Math.max(
    0,
    PHASES.findIndex((p) => p.state === 'now'),
  );
  const from = Math.max(0, now - 1);
  return PHASES.slice(from, from + 4);
}

export interface Step {
  title: string;
  text: string;
}

/** How the waitlist works (/waitlist/). */
export const STEPS: Step[] = [
  {
    title: 'Sign in with X',
    text: 'One X account, one spot. We read your public profile once and keep no X tokens.',
  },
  {
    title: 'Get your spot',
    text: 'You take the next number in line. It never gets worse: it only moves up when someone ahead leaves.',
  },
  {
    title: 'Post your card',
    text: 'Your card shows your X picture and your number. Save it or copy it, then post it on X.',
  },
];

export interface Faq {
  q: string;
  a: string;
}

export const FAQ: Faq[] = [
  {
    q: `What is ${BRAND.name}?`,
    a: `A layer-1 blockchain for launching and trading coins. Coins, pools and names are built into the chain, trades are final in about a second, and every app runs on one wallet with a ${PREFIX}… address.`,
  },
  {
    q: 'What makes it different?',
    a: 'Markets are part of the chain, not contracts. A launched coin has no mint key, the creator can buy at most 10% of the curve, and the liquidity is burned when the coin graduates.',
  },
  {
    q: 'When does it open?',
    a: 'In waves, once nodes and validators run the network. The roadmap shows every step and the test that ends it.',
  },
  {
    q: 'Is this a token sale or an airdrop?',
    a: 'No. There is nothing to buy and nothing to claim. Your spot only sets the order of early access. Nobody from the team will ever DM you an offer.',
  },
  {
    q: 'How is my spot decided?',
    a: 'By when you signed in: first come, first served. Signing in again keeps your number.',
  },
  {
    q: 'Can I move up?',
    a: 'Only when someone ahead of you leaves the line or is removed as a fake account. There are no tasks and no points.',
  },
  {
    q: 'What is on my card?',
    a: 'Your X picture, name and handle, and your spot. Your browser draws it; nothing is posted for you.',
  },
  {
    q: 'Why sign in with X?',
    a: 'One X account, one spot. It keeps bot farms out of the line. We read your public profile once and keep no X tokens.',
  },
  {
    q: 'Do I need a wallet now?',
    a: 'No. The wallet ships when the network opens. Your spot is tied to your X account, not an address.',
  },
  {
    q: 'How do I leave the waitlist?',
    a: 'Open Privacy and delete your entry. It is gone at once.',
  },
];

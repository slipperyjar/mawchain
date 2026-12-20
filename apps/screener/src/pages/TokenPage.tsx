/**
 * `/t/:ta` — the token page (P12 §2): header with the profile, metrics, chart, tabs, risk with
 * explanations, Trade/Buy links, price alerts, boost, share/embed, report and the profile editor.
 */
import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Code, Flag, Link2, PencilLine, Share2, Zap } from 'lucide-react';
import { useTokenStats, useWallet } from '@degen/react';
import { isTA } from '@degen/sdk/address';
import { ApiError } from '@degen/sdk/errors';
import { links } from '@degen/sdk/links';
import type { Timeframe, TokenWithStats } from '@degen/types';
import {
  Badge,
  Button,
  Compact,
  DEFAULT_TIMEFRAMES,
  EmptyState,
  ErrorState,
  IconButton,
  NotchedCard,
  Popover,
  RiskPanel,
  Skeleton,
  Tabs,
  TokenHeader,
  cleanText,
  copyText,
  formatPrice,
  toast,
  type ChartMode,
} from '@degen/ui';
import { useTokenProfile } from '../data/tokens';
import { useChainToken } from '../data/token';
import { useSocketLive } from '../data/live';
import { WatchStar } from '../components/TokenTable';
import { TokenHero } from '../components/token/TokenHero';
import { TokenMetrics } from '../components/token/TokenMetrics';
import { LinkButton } from '../components/token/LinkButton';
import { AlertsPanel } from '../components/token/AlertsPanel';
import { BoostDialog } from '../components/token/BoostDialog';
import { ReportDialog } from '../components/token/ReportDialog';
import { EmbedDialog } from '../components/token/EmbedDialog';
import { ProfileEditor } from '../components/token/ProfileEditor';
import { HoldersTab, InfoTab, PoolsTab, TradersTab, TradesTab } from '../components/token/tabs';
import { canEditProfile } from '../lib/profile';
import { RISK_HINTS, riskDocsHref } from '../lib/risk';
import { errorText } from '../lib/errors';
import { usePageTitle } from '../lib/title';

const ChartPanel = lazy(() => import('../components/token/ChartPanel'));

type TabId = 'trades' | 'traders' | 'holders' | 'pools' | 'info';
type Dialog = 'boost' | 'report' | 'embed' | 'profile' | null;

export const DEFAULT_TF: Timeframe = '5m';

export function isTimeframe(v: unknown): v is Timeframe {
  return typeof v === 'string' && (DEFAULT_TIMEFRAMES as string[]).includes(v);
}

/** Buy goes to Pump while on the curve, to Swap once a pool exists; nowhere otherwise. */
export function buyHref(t: Pick<TokenWithStats, 'ta' | 'status'>): string | null {
  if (!t.ta) return null;
  if (t.status === 'curve') return links().pump.token(t.ta);
  if (t.status === 'graduated' || t.status === 'amm')
    return links().swap.home({ out: `t/${t.ta}` });
  return null;
}

export default function TokenPage() {
  const { ta } = useParams({ strict: false }) as { ta?: string };
  if (!ta || !isTA(ta)) return <Missing />;
  return <TokenView key={ta} ta={ta} />;
}

function Missing() {
  usePageTitle('Token not found');
  return (
    <div className="page">
      <EmptyState
        phrase="No such token."
        hint="Check the token address (maw1…) and try again."
        action={
          <Link to="/" className="text-chem underline-offset-4 hover:underline">
            Back to trending
          </Link>
        }
      />
    </div>
  );
}

function TokenView({ ta }: { ta: string }) {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const q = useTokenStats(ta);
  const profile = useTokenProfile(ta);
  const chain = useChainToken(ta);
  const wallet = useWallet();
  const live = useSocketLive();
  const [showHidden, setShowHidden] = useState(false);
  const [maker, setMaker] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>('trades');
  const [dialog, setDialog] = useState<Dialog>(null);
  const tf = isTimeframe(search.tf) ? search.tf : DEFAULT_TF;
  const mode: ChartMode = search.mode === 'mcap' ? 'mcap' : 'price';
  const token = q.token;
  const symbol = token ? cleanText(token.symbol, 12) || '???' : null;
  usePageTitle(token && symbol ? `${symbol} ${formatPrice(token.stats.priceQuote)}` : 'Token');

  const setSearch = (patch: Record<string, string>) =>
    void navigate({
      to: '.',
      search: ((prev: Record<string, unknown>) => ({ ...prev, ...patch })) as never,
      replace: true,
    });

  if (q.error && !token) {
    if (q.error instanceof ApiError && q.error.status === 404) return <Missing />;
    return (
      <div className="page">
        <ErrorState message={errorText(q.error)} onRetry={() => void q.refetch()} />
      </div>
    );
  }
  if (!token || !symbol) {
    return (
      <div className="page grid gap-gap" aria-busy>
        <TokenHeader token={null} loading />
        <div className="grid gap-gap lg:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton height={460} />
          <Skeleton height={460} />
        </div>
      </div>
    );
  }

  if (token.hidden && !showHidden) {
    return (
      <div className="page">
        <EmptyState
          phrase="Hidden by moderators."
          hint="This token was reported and hidden from lists. Tokens have no value on testnet; take care."
          action={
            <Button variant="secondary" onClick={() => setShowHidden(true)}>
              Show anyway
            </Button>
          }
        />
      </div>
    );
  }

  const canEdit = canEditProfile(
    wallet.account?.address,
    token.creator,
    chain.data?.metadataAdmin ?? null,
  );
  const buy = buyHref(token);
  const openMaker = (a: string | null) => {
    setMaker(a);
    if (a) setTab('trades');
  };

  const actions = (
    <>
      <WatchStar ta={ta} symbol={symbol} />
      <Popover
        label="Share"
        role="menu"
        trigger={
          <IconButton label="Share">
            <Share2 size={16} strokeWidth={1.5} />
          </IconButton>
        }
      >
        {(close) => (
          <div className="grid min-w-44">
            <button
              type="button"
              role="menuitem"
              className="dg-menu__item"
              onClick={() => {
                void copyText(links().screener.token(ta)).then((ok) =>
                  ok ? toast.success('Link copied') : toast.error('Copy failed'),
                );
                close();
              }}
            >
              <Link2 size={15} strokeWidth={1.5} /> Copy link
            </button>
            <button
              type="button"
              role="menuitem"
              className="dg-menu__item"
              onClick={() => {
                setDialog('embed');
                close();
              }}
            >
              <Code size={15} strokeWidth={1.5} /> Embed chart
            </button>
          </div>
        )}
      </Popover>
      {canEdit && (
        <IconButton label="Edit profile" onClick={() => setDialog('profile')}>
          <PencilLine size={16} strokeWidth={1.5} />
        </IconButton>
      )}
      <IconButton label="Report token" onClick={() => setDialog('report')}>
        <Flag size={16} strokeWidth={1.5} />
      </IconButton>
    </>
  );

  return (
    <div className="page grid gap-gap">
      {token.hidden && (
        <p className="m-0 border border-wait bg-wait-soft px-3 py-2 text-13 text-wait">
          Hidden by moderators. You chose to view it anyway.
        </p>
      )}
      <TokenHero token={token} profile={profile.data} actions={actions} />
      <div className="grid items-start gap-gap lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <Suspense fallback={<Skeleton height={470} />}>
            <ChartPanel
              token={token}
              timeframe={tf}
              mode={mode}
              onTimeframe={(next) => setSearch({ tf: next })}
              onMode={(next) => setSearch({ mode: next })}
              live={live}
            />
          </Suspense>
        </div>
        <aside className="grid content-start gap-gap lg:col-start-2 lg:row-start-1">
          <div className="grid gap-1.5">
            <div className="grid grid-cols-2 gap-2">
              <LinkButton href={links().trade.token(ta)} variant="secondary" block>
                Trade
              </LinkButton>
              {buy && (
                <LinkButton href={buy} variant="buy" block>
                  Buy
                </LinkButton>
              )}
            </div>
            <p className="m-0 text-12 text-bone-faint">
              Trade opens Terminal.{' '}
              {buy
                ? token.status === 'curve'
                  ? 'Buy opens Pump while the token is on the curve.'
                  : 'Buy opens Swap.'
                : 'No pool to buy from yet.'}
            </p>
          </div>
          <TokenMetrics token={token} />
        </aside>
        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <NotchedCard flush>
            <Tabs<TabId>
              label="Token data"
              value={tab}
              onChange={setTab}
              items={[
                { id: 'trades', label: 'Transactions' },
                { id: 'traders', label: 'Top traders' },
                { id: 'holders', label: 'Holders' },
                { id: 'pools', label: 'Pools', disabled: token.status === 'curve' },
                { id: 'info', label: 'Info' },
              ]}
              renderPanel={(id) => (
                <div className="p-3">
                  {id === 'trades' && <TradesTab token={token} maker={maker} onMaker={openMaker} />}
                  {id === 'traders' && <TradersTab token={token} onMaker={openMaker} />}
                  {id === 'holders' && <HoldersTab token={token} />}
                  {id === 'pools' && <PoolsTab token={token} />}
                  {id === 'info' && <InfoTab token={token} />}
                </div>
              )}
            />
          </NotchedCard>
        </div>
        <aside className="grid content-start gap-gap lg:col-start-2 lg:row-start-2">
          <NotchedCard>
            <RiskPanel risk={token.stats.risk} hints={RISK_HINTS} />
            <a
              href={riskDocsHref()}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-block text-12 text-bone-dim underline-offset-4 hover:text-chem hover:underline"
            >
              How the flags are computed
            </a>
          </NotchedCard>
          <AlertsPanel token={token} />
          <NotchedCard
            title={
              <span className="flex items-center gap-2">
                <Badge kind="BOOSTED" />
                <span>Boost</span>
              </span>
            }
          >
            <div className="grid gap-2">
              <div className="flex items-baseline justify-between">
                <span className="mark">Boost score</span>
                <span className="inline-flex items-center gap-1 font-mono text-chem">
                  <Zap size={13} strokeWidth={1.5} aria-hidden />
                  <Compact value={profile.data?.boostScore ?? 0} />
                </span>
              </div>
              <p className="m-0 text-12 text-bone-dim">
                Boosts put the token in the Top boosted strip for up to 24 hours.{' '}
                <span className="text-bone">They never affect trending.</span>
              </p>
              <Button variant="secondary" onClick={() => setDialog('boost')}>
                Boost {symbol}
              </Button>
            </div>
          </NotchedCard>
        </aside>
      </div>
      <BoostDialog token={token} open={dialog === 'boost'} onClose={() => setDialog(null)} />
      <ReportDialog
        ta={ta}
        symbol={symbol}
        open={dialog === 'report'}
        onClose={() => setDialog(null)}
      />
      <EmbedDialog
        ta={ta}
        symbol={symbol}
        open={dialog === 'embed'}
        onClose={() => setDialog(null)}
      />
      {canEdit && (
        <ProfileEditor
          ta={ta}
          symbol={symbol}
          profile={profile.data}
          open={dialog === 'profile'}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

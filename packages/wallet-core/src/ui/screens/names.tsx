/**
 * Names (P08 §2.7): names of the account, set primary, a link to the Names app. Connected sites
 * (§2.8): origins with permissions and revoke.
 */
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useDegen } from '@degen/react';
import { formatName, msgs } from '@degen/sdk';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  SkeletonText,
  TimeAgo,
  cleanText,
  createLinks,
} from '@degen/ui';
import { ScreenHeader } from '../components.tsx';
import { useAccount, useBackend, usePlatform, useView } from '../context.tsx';
import { FlowSteps, useTxFlow } from '../flow.tsx';

export function Names() {
  const account = useAccount();
  const view = useView();
  const platform = usePlatform();
  const { api, names: nameService } = useDegen();
  const flow = useTxFlow();
  const address = account?.address ?? null;
  const list = useQuery({
    queryKey: ['wallet', 'names', address],
    queryFn: ({ signal }) => api.namesByOwner(address as string, signal),
    enabled: !!address,
  });
  const links = createLinks(view.network.env);
  if (!account) return null;
  const now = Date.now();
  return (
    <div className="wl-stack" data-testid="names">
      <ScreenHeader
        back
        mark="Your names"
        title="Names"
        action={
          <Button
            variant="ghost"
            size="sm"
            iconEnd={<ExternalLink size={14} strokeWidth={1.5} />}
            onClick={() => platform.openUrl(links.names())}
          >
            Claim name
          </Button>
        }
      />
      <FlowSteps
        flow={flow}
        confirmLabel="Set primary"
        onDone={() => {
          nameService.invalidate(account.address);
          void list.refetch();
        }}
      >
        {list.isLoading && <SkeletonText lines={3} />}
        {list.isError && (
          <ErrorState
            compact
            message="Names are unavailable right now."
            onRetry={() => void list.refetch()}
          />
        )}
        {list.data && list.data.length === 0 && (
          <EmptyState
            compact
            phrase="No names yet."
            hint="Claim a name so people can send to it instead of an address."
          />
        )}
        <ul className="wl-list">
          {(list.data ?? []).map((n) => {
            const primary = n.primaryFor === account.address;
            const expired = n.expiresAt <= now;
            return (
              <li key={n.name} className="wl-row">
                <div className="wl-row__main">
                  <span className="wl-row__title">
                    {formatName(cleanText(n.name))}
                    {primary && (
                      <Badge tone="chem" className="wl-ml">
                        PRIMARY
                      </Badge>
                    )}
                    {n.inGrace && (
                      <Badge tone="wait" className="wl-ml">
                        GRACE
                      </Badge>
                    )}
                  </span>
                  <span className="wl-row__sub">
                    {expired ? 'Expired ' : 'Expires in '}
                    <TimeAgo ts={n.expiresAt} />
                  </span>
                </div>
                <div className="wl-row__end">
                  {!primary && !expired && !n.inGrace && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={flow.state.step === 'preparing'}
                      onClick={() =>
                        void flow.prepare([
                          msgs.names.setPrimary({ owner: account.address, name: n.name }),
                        ])
                      }
                    >
                      Set primary
                    </Button>
                  )}
                  <a
                    className="wl-link"
                    href={links.names(n.name)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Manage
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      </FlowSteps>
    </div>
  );
}

export function Sites() {
  const view = useView();
  const backend = useBackend();
  const sites = [...view.sites].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  return (
    <div className="wl-stack" data-testid="sites">
      <ScreenHeader back mark="Permissions" title="Connected sites" />
      <p className="wl-muted">
        Connected sites can see your address and ask for signatures. Each signature still needs your
        approval.
      </p>
      {sites.length === 0 && (
        <EmptyState
          compact
          phrase="No sites connected."
          hint="Sites show up here after you approve a connection."
        />
      )}
      <ul className="wl-list">
        {sites.map((s) => (
          <li key={s.origin} className="wl-row" data-testid="site-row">
            <div className="wl-row__main">
              <span className="wl-row__title dg-mono wl-break">{cleanText(s.origin)}</span>
              <span className="wl-row__sub">
                {s.permissions
                  .map((p) => (p === 'account' ? 'see address' : 'request signatures'))
                  .join(' · ')}{' '}
                · used <TimeAgo ts={s.lastUsedAt} suffix=" ago" />
              </span>
            </div>
            <Button
              size="sm"
              variant="danger"
              onClick={() => void backend.revokeSite(s.origin)}
              data-testid="site-revoke"
            >
              Revoke
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

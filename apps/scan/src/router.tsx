/**
 * Routes of Scan (P09 §1, canonical paths of 02 §8): `/tx/{hash}`, `/address/{addr}`,
 * `/token/{ta}`, `/block/{h}`, `/validators`, `/name/{name}`, `/pool/{id}` plus the explorer's own
 * pages. `createScanRouter(history)` lets tests start at any URL.
 */
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { NotFound } from './components/kit';
import { AddressPage, isActivityKind } from './routes/address';
import { CollectionPage, NamePage, PoolPage, TokenPage } from './routes/assets';
import { ProposalPage, ProposalsPage, ValidatorPage, ValidatorsPage } from './routes/chain';
import { BlockPage, BlocksPage, HomePage, SearchPage, TxPage } from './routes/network';
import { ScanShell } from './shell';

const root = createRootRoute({
  component: ScanShell,
  notFoundComponent: () => (
    <NotFound what="page" hint="Use the search to find a tx, block, address or token." />
  ),
});

const home = createRoute({ getParentRoute: () => root, path: '/', component: HomePage });
const blocks = createRoute({ getParentRoute: () => root, path: '/blocks', component: BlocksPage });

const block = createRoute({
  getParentRoute: () => root,
  path: '/block/$height',
  component: function BlockRoute() {
    const { height } = block.useParams();
    return <BlockPage height={/^\d+$/.test(height) ? Number(height) : -1} key={height} />;
  },
});

const tx = createRoute({
  getParentRoute: () => root,
  path: '/tx/$hash',
  component: function TxRoute() {
    const { hash } = tx.useParams();
    return <TxPage hash={hash} key={hash} />;
  },
});

const address = createRoute({
  getParentRoute: () => root,
  path: '/address/$address',
  validateSearch: (s: Record<string, unknown>) => ({
    kind: isActivityKind(s.kind) ? s.kind : undefined,
  }),
  component: function AddressRoute() {
    const { address: addr } = address.useParams();
    const { kind } = address.useSearch();
    const navigate = address.useNavigate();
    return (
      <AddressPage
        key={addr}
        address={addr.toLowerCase()}
        kind={kind}
        onKind={(k) => void navigate({ search: { kind: k }, replace: true })}
      />
    );
  },
});

const token = createRoute({
  getParentRoute: () => root,
  path: '/token/$ta',
  component: function TokenRoute() {
    const { ta } = token.useParams();
    return <TokenPage ta={ta.toLowerCase()} key={ta} />;
  },
});

const pool = createRoute({
  getParentRoute: () => root,
  path: '/pool/$id',
  component: function PoolRoute() {
    const { id } = pool.useParams();
    return <PoolPage id={/^\d+$/.test(id) ? Number(id) : -1} key={id} />;
  },
});

const collection = createRoute({
  getParentRoute: () => root,
  path: '/collection/$address',
  component: function CollectionRoute() {
    const { address: addr } = collection.useParams();
    return <CollectionPage address={addr.toLowerCase()} key={addr} />;
  },
});

const name = createRoute({
  getParentRoute: () => root,
  path: '/name/$name',
  component: function NameRoute() {
    const { name: n } = name.useParams();
    return <NamePage name={n} key={n} />;
  },
});

const validators = createRoute({
  getParentRoute: () => root,
  path: '/validators',
  component: ValidatorsPage,
});

const validator = createRoute({
  getParentRoute: () => root,
  path: '/validator/$operator',
  component: function ValidatorRoute() {
    const { operator } = validator.useParams();
    return <ValidatorPage operator={operator.toLowerCase()} key={operator} />;
  },
});

const proposals = createRoute({
  getParentRoute: () => root,
  path: '/proposals',
  component: ProposalsPage,
});

const proposal = createRoute({
  getParentRoute: () => root,
  path: '/proposal/$id',
  component: function ProposalRoute() {
    const { id } = proposal.useParams();
    return <ProposalPage id={id} key={id} />;
  },
});

const search = createRoute({
  getParentRoute: () => root,
  path: '/search',
  validateSearch: (s: Record<string, unknown>) => ({
    q: typeof s.q === 'string' ? s.q.slice(0, 200) : '',
  }),
  component: function SearchRoute() {
    const { q } = search.useSearch();
    return <SearchPage q={q} />;
  },
});

export const routeTree = root.addChildren([
  home,
  blocks,
  block,
  tx,
  address,
  token,
  pool,
  collection,
  name,
  validators,
  validator,
  proposals,
  proposal,
  search,
]);

export function createScanRouter(history: RouterHistory = createBrowserHistory()) {
  return createRouter({ routeTree, history, defaultPreload: false, scrollRestoration: false });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createScanRouter>;
  }
}

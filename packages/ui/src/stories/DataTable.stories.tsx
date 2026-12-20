import type { Meta, StoryObj } from '@storybook/react-vite';
import type { TokenWithStats } from '@degen/types';
import { useEffect, useState } from 'react';
import { demoToken, fakeTa } from '../../fixtures/demo';
import { DataTable, type Column } from '../components/DataTable';
import { Badge } from '../components/feedback';
import { TokenLabel } from '../components/labels';
import { Change, Compact, Price, TimeAgo } from '../components/numbers';
import { Sparkline } from '../components/Sparkline';
import { compareDec } from '../lib/decimal';
import { mulberry32 } from '../lib/hash';

const meta: Meta = { title: 'Data/DataTable', tags: ['visual'] };
export default meta;

const NAMES = [
  'Trench Rat',
  'Mud Crawler',
  'Sandbag',
  'Flare Gun',
  'Night Watch',
  'Field Radio',
  'Canteen',
  'Dog Tag',
];

function makeRows(n: number, seed = 1): TokenWithStats[] {
  const r = mulberry32(seed);
  return Array.from({ length: n }, (_, i) => {
    const ta = fakeTa(1000 + i);
    const name = `${NAMES[i % NAMES.length]} ${Math.floor(i / NAMES.length) || ''}`.trim();
    return {
      ...demoToken,
      ta,
      denom: `t/${ta}`,
      name,
      symbol: name
        .replace(/[^A-Z]/gi, '')
        .slice(0, 5)
        .toUpperCase(),
      createdAt: demoToken.createdAt - i * 600_000,
      stats: {
        ...demoToken.stats,
        ta,
        priceQuote: (r() * 0.00002).toFixed(12),
        mcapQuote: (r() * 90000).toFixed(2),
        volumeQuote: { ...demoToken.stats.volumeQuote, h24: (r() * 50000).toFixed(2) },
        change: { ...demoToken.stats.change, h24: ((r() - 0.4) * 200).toFixed(2) },
        holders: Math.floor(r() * 2000),
      },
    };
  });
}

const rowKey = (t: TokenWithStats) => t.ta ?? t.denom;

const columns: Array<Column<TokenWithStats>> = [
  {
    id: 'token',
    header: 'Token',
    width: 'minmax(180px, 2fr)',
    cell: (t) => <TokenLabel token={t} size="sm" showName={false} />,
  },
  {
    id: 'price',
    header: 'Price',
    align: 'right',
    sort: (a, b) => compareDec(a.stats.priceQuote, b.stats.priceQuote),
    sortDescFirst: true,
    cell: (t) => <Price value={t.stats.priceQuote} unit={null} tooltip={false} />,
  },
  {
    id: 'chg',
    header: '24h',
    align: 'right',
    width: '84px',
    sort: (a, b) => compareDec(a.stats.change.h24, b.stats.change.h24),
    sortDescFirst: true,
    cell: (t) => <Change value={t.stats.change.h24} />,
  },
  {
    id: 'mcap',
    header: 'MCap',
    align: 'right',
    sort: (a, b) => compareDec(a.stats.mcapQuote, b.stats.mcapQuote),
    sortDescFirst: true,
    cell: (t) => <Compact value={t.stats.mcapQuote} />,
  },
  {
    id: 'vol',
    header: 'Vol 24h',
    align: 'right',
    hideOnMobile: true,
    sort: (a, b) => compareDec(a.stats.volumeQuote.h24, b.stats.volumeQuote.h24),
    sortDescFirst: true,
    cell: (t) => <Compact value={t.stats.volumeQuote.h24} />,
  },
  {
    id: 'spark',
    header: 'Trend',
    width: '108px',
    hideOnMobile: true,
    cell: (t, i) => (
      <Sparkline
        values={[1, 1.1 + (i % 3) / 10, 0.9, Number(t.stats.change.h24) > 0 ? 1.6 : 0.6]}
      />
    ),
  },
  {
    id: 'age',
    header: 'Age',
    align: 'right',
    width: '64px',
    sort: (a, b) => b.createdAt - a.createdAt,
    cell: (t) => <TimeAgo ts={t.createdAt} />,
  },
];

function Live() {
  const [rows, setRows] = useState(() => makeRows(60));
  useEffect(() => {
    let n = 0;
    const id = setInterval(
      () =>
        setRows((r) => [
          ...makeRows(1, 99 + ++n).map((x) => ({
            ...x,
            ta: fakeTa(5000 + n),
            createdAt: Date.now(),
          })),
          ...r,
        ]),
      2000,
    );
    return () => clearInterval(id);
  }, []);
  return (
    <DataTable
      label="New tokens"
      columns={columns}
      rows={rows}
      rowKey={rowKey}
      height={420}
      onRowClick={() => undefined}
    />
  );
}

export const Comfort: StoryObj = {
  parameters: { density: 'comfort' },
  render: () => (
    <>
      <Badge kind="DEMO" />
      <DataTable
        label="Tokens"
        columns={columns}
        rows={makeRows(500)}
        rowKey={rowKey}
        height={420}
        defaultSort={{ id: 'mcap', dir: 'desc' }}
        onRowClick={() => undefined}
      />
    </>
  ),
};
export const Dense: StoryObj = {
  parameters: { density: 'dense' },
  render: () => (
    <DataTable label="Tokens" columns={columns} rows={makeRows(500)} rowKey={rowKey} height={420} />
  ),
};
export const LiveRows: StoryObj = { tags: ['!visual'], render: () => <Live /> };
export const Loading: StoryObj = {
  render: () => <DataTable label="Tokens" columns={columns} rows={null} rowKey={rowKey} loading />,
};
export const Empty: StoryObj = {
  render: () => <DataTable label="Tokens" columns={columns} rows={[]} rowKey={rowKey} />,
};
export const Errored: StoryObj = {
  name: 'Error',
  render: () => (
    <DataTable
      label="Tokens"
      columns={columns}
      rows={null}
      rowKey={rowKey}
      error="Indexer API timed out."
      onRetry={() => undefined}
    />
  ),
};

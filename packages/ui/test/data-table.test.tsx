import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DataTable, type Column } from '../src/components/DataTable';
import { compareDec } from '../src/lib/decimal';

interface Row {
  id: string;
  sym: string;
  mcap: string;
}

const rows: Row[] = [
  { id: 'a', sym: 'MUD', mcap: '900.5' },
  { id: 'b', sym: 'TRNCH', mcap: '4231.55' },
  { id: 'c', sym: 'FLARE', mcap: '12.1' },
];

const columns: Array<Column<Row>> = [
  { id: 'sym', header: 'Token', sort: (a, b) => a.sym.localeCompare(b.sym), cell: (r) => r.sym },
  {
    id: 'mcap',
    header: 'MCap',
    align: 'right',
    sortDescFirst: true,
    sort: (a, b) => compareDec(a.mcap, b.mcap),
    cell: (r) => r.mcap,
  },
];

const order = () =>
  within(screen.getByRole('grid'))
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('gridcell')[0]?.textContent);

function setup(extra: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) {
  const user = userEvent.setup();
  render(
    <DataTable
      label="Tokens"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      rowHeight={40}
      flash={false}
      {...extra}
    />,
  );
  return { user };
}

describe('<DataTable/>', () => {
  it('renders rows in input order with grid semantics', () => {
    setup();
    expect(screen.getByRole('grid', { name: 'Tokens' })).toHaveAttribute('aria-rowcount', '4');
    expect(order()).toEqual(['MUD', 'TRNCH', 'FLARE']);
  });

  it('cycles sort: first direction → reverse → off; numeric columns start descending', async () => {
    const { user } = setup();
    const mcap = screen.getByRole('button', { name: /MCap/ });
    await user.click(mcap);
    expect(order()).toEqual(['TRNCH', 'MUD', 'FLARE']);
    expect(screen.getByRole('columnheader', { name: /MCap/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await user.click(mcap);
    expect(order()).toEqual(['FLARE', 'MUD', 'TRNCH']);
    await user.click(mcap);
    expect(order()).toEqual(['MUD', 'TRNCH', 'FLARE']);
    expect(screen.getByRole('columnheader', { name: /MCap/ })).toHaveAttribute('aria-sort', 'none');
  });

  it('sorts text columns ascending first and reports controlled changes', async () => {
    const onSortChange = vi.fn();
    const { user } = setup({ onSortChange });
    await user.click(screen.getByRole('button', { name: /Token/ }));
    expect(order()).toEqual(['FLARE', 'MUD', 'TRNCH']);
    expect(onSortChange).toHaveBeenLastCalledWith({ id: 'sym', dir: 'asc' });
  });

  it('keeps server order with manualSort', async () => {
    const { user } = setup({ manualSort: true });
    await user.click(screen.getByRole('button', { name: /MCap/ }));
    expect(order()).toEqual(['MUD', 'TRNCH', 'FLARE']);
  });

  it('moves between rows with the keyboard and opens with Enter', async () => {
    const onRowClick = vi.fn();
    const { user } = setup({ onRowClick });
    const [, first] = within(screen.getByRole('grid')).getAllByRole('row');
    first?.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(onRowClick).toHaveBeenLastCalledWith(rows[2]);
    await user.keyboard('{Home}{Enter}');
    expect(onRowClick).toHaveBeenLastCalledWith(rows[0]);
  });

  it('shows loading, empty and error states', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <DataTable label="T" columns={columns} rows={null} rowKey={(r) => r.id} loading />,
    );
    expect(screen.getByRole('grid', { name: 'T' })).toHaveAttribute('aria-busy', 'true');
    rerender(<DataTable label="T" columns={columns} rows={[]} rowKey={(r) => r.id} />);
    expect(screen.getByRole('grid', { name: 'T' }).textContent).not.toBe('');
    rerender(
      <DataTable
        label="T"
        columns={columns}
        rows={null}
        rowKey={(r) => r.id}
        error="Indexer down"
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('Indexer down')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('flashes live rows, reports rendered keys and glides on reorder', () => {
    const onVisibleKeysChange = vi.fn();
    const { rerender } = render(
      <DataTable
        label="Live"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        rowHeight={40}
        flash={false}
        animateReorder
        flashRows={new Map([['b', 'up']])}
        onVisibleKeysChange={onVisibleKeysChange}
      />,
    );
    const grid = screen.getByRole('grid', { name: 'Live' });
    expect(grid).toHaveClass('dg-table--reorder');
    const rowOf = (sym: string) =>
      within(grid)
        .getAllByRole('row')
        .find((r) => within(r).queryAllByRole('gridcell')[0]?.textContent === sym);
    expect(rowOf('TRNCH')).toHaveClass('dg-flash--up');
    expect(rowOf('MUD')).not.toHaveClass('dg-flash--up');
    expect(onVisibleKeysChange).toHaveBeenLastCalledWith(['a', 'b', 'c']);
    rerender(
      <DataTable
        label="Live"
        columns={columns}
        rows={[rows[2]!, rows[0]!, rows[1]!]}
        rowKey={(r) => r.id}
        rowHeight={40}
        flash={false}
        animateReorder
        flashRows={new Map([['c', 'down']])}
        onVisibleKeysChange={onVisibleKeysChange}
      />,
    );
    expect(rowOf('FLARE')).toHaveClass('dg-flash--down');
    expect(rowOf('TRNCH')).not.toHaveClass('dg-flash--up');
    expect(onVisibleKeysChange).toHaveBeenLastCalledWith(['c', 'a', 'b']);
    // the same row keeps its DOM node and moves by transform
    expect(rowOf('FLARE')?.style.transform).toBe('translateY(0px)');
  });

  it('re-renders only the rows whose data changed and keeps handlers current', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    const tracked: Array<Column<Row>> = [
      {
        id: 'sym',
        header: 'Token',
        cell: (r) => {
          seen.push(r.id);
          return r.sym;
        },
      },
    ];
    const first = vi.fn();
    const second = vi.fn();
    const props = { label: 'Memo', columns: tracked, rowKey: (r: Row) => r.id, rowHeight: 40 };
    const { rerender } = render(<DataTable {...props} rows={rows} onRowClick={first} />);
    expect(seen).toEqual(['a', 'b', 'c']);
    seen.length = 0;
    const updated = { ...rows[1]!, mcap: '5000' };
    rerender(<DataTable {...props} rows={[rows[0]!, updated, rows[2]!]} onRowClick={second} />);
    expect(seen).toEqual(['b']);
    await user.click(screen.getByText('MUD'));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(rows[0]);
  });
});

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AddressInput } from '../src/components/AddressInput';
import { GlassCard, NotchedCard, SectionHead, StencilLabel } from '../src/components/feedback';
import { GlassBackdrop } from '../src/brand/GlassBackdrop';
import { useTheme } from '../src/hooks/useTheme';
import { unbracket } from '../src/lib/label';

const ADDR = 'maw1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqhv7s5d';
const EMOJI = '🐳🌊🔥';

/** Stand-in for SDK `parseAccountInput`: maw1… passes, the three test emoji map to ADDR. */
function parse(input: string): string {
  const v = input.trim();
  if (v === EMOJI) return ADDR;
  if (v.startsWith('maw1')) return v;
  throw new Error('Not an account address');
}

function Harness({ onResolved }: { onResolved?: (a: string | null) => void }) {
  const [value, setValue] = useState('');
  return (
    <AddressInput value={value} onValueChange={setValue} parse={parse} onResolved={onResolved} />
  );
}

describe('unbracket', () => {
  it('drops stencil brackets from plain strings only', () => {
    expect(unbracket('[ LIVE ]')).toBe('LIVE');
    expect(unbracket('[TX]')).toBe('TX');
    expect(unbracket('LIVE')).toBe('LIVE');
    expect(unbracket('a [b] c')).toBe('a [b] c');
    const node = <b>x</b>;
    expect(unbracket(node)).toBe(node);
  });

  it('labels render without brackets', () => {
    render(<StencilLabel>[ ON CURVE ]</StencilLabel>);
    expect(screen.getByText('ON CURVE')).toBeInTheDocument();
  });
});

describe('GlassCard', () => {
  it('NotchedCard is the same component', () => {
    expect(NotchedCard).toBe(GlassCard);
    render(
      <GlassCard title="Pools" marking="[ LIVE ]">
        body
      </GlassCard>,
    );
    expect(screen.getByRole('heading', { name: 'Pools' })).toBeInTheDocument();
    expect(screen.getByText('LIVE')).toBeInTheDocument();
  });
});

describe('SectionHead and GlassBackdrop', () => {
  it('renders an eyebrow, a heading at the asked level and a lead', () => {
    render(
      <SectionHead index="01" mark="Network" title="One block a second" sub="Fast." as="h1" />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'One block a second' })).toBeTruthy();
    expect(screen.getByText('Network')).toBeInTheDocument();
    expect(screen.getByText('Fast.')).toBeInTheDocument();
  });

  it('the backdrop is decorative', () => {
    const { container } = render(<GlassBackdrop variant="band" />);
    const el = container.firstElementChild as HTMLElement;
    expect(el.className).toContain('dg-glass--band');
    expect(el.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('AddressInput', () => {
  it('shows the resolved maw1 address under an emoji address', () => {
    const onResolved = vi.fn();
    render(<Harness onResolved={onResolved} />);
    const input = screen.getByLabelText('Address');
    fireEvent.change(input, { target: { value: EMOJI } });
    expect(onResolved).toHaveBeenLastCalledWith(ADDR);
    expect(screen.getByText(ADDR)).toBeInTheDocument();
    expect(input.className).toContain('dg-addrin__control--emoji');
  });

  it('reports a plain maw1 address without the resolved line', () => {
    const onResolved = vi.fn();
    render(<Harness onResolved={onResolved} />);
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: ADDR } });
    expect(onResolved).toHaveBeenLastCalledWith(ADDR);
    expect(screen.queryByText('→')).toBeNull();
  });

  it('shows the parser error only after blur', () => {
    const onResolved = vi.fn();
    render(<Harness onResolved={onResolved} />);
    const input = screen.getByLabelText('Address');
    fireEvent.change(input, { target: { value: 'nope' } });
    expect(onResolved).toHaveBeenLastCalledWith(null);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.blur(input);
    expect(screen.getByRole('alert')).toHaveTextContent('Not an account address');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('useTheme', () => {
  it('reads glass by default, ink for data-theme ink and its alias dark, and follows changes', async () => {
    const html = document.documentElement;
    delete html.dataset.theme;
    const { result } = renderHook(() => useTheme());
    expect(result.current).toBe('glass');
    for (const [attr, want] of [
      ['ink', 'ink'],
      ['dark', 'ink'],
      ['light', 'glass'],
      ['maw', 'glass'],
    ] as const) {
      await act(async () => {
        html.dataset.theme = attr;
        await Promise.resolve();
      });
      expect(result.current).toBe(want);
    }
    delete html.dataset.theme;
  });
});

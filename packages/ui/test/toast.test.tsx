import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { CopyButton } from '../src/components/labels';
import { Toaster, toast } from '../src/components/toast';
import { txToast } from '../src/components/tx';

afterEach(() => {
  act(() => toast.dismiss());
});

describe('toasts and tx feedback', () => {
  it('announces tx progress in a polite live region and resolves the same toast', async () => {
    render(<Toaster />);
    let handle!: ReturnType<typeof txToast.pending>;
    act(() => {
      handle = txToast.pending();
    });
    const region = screen.getByRole('region', { name: /notifications/i });
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText('Pending…')).toBeInTheDocument();
    act(() => handle.confirmed({ height: 1204332, hash: 'ABCDEF0123456789ABCDEF0123456789' }));
    expect(screen.getByText('Confirmed in block 1,204,332')).toBeInTheDocument();
    expect(screen.queryByText('Pending…')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /in Scan/ })).toHaveAttribute(
      'href',
      expect.stringContaining('/tx/ABCDEF0123456789ABCDEF0123456789'),
    );
  });

  it('errors use role=alert', () => {
    render(<Toaster />);
    act(() => {
      toast.error('Failed: out of gas');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Failed: out of gas');
  });

  it('CopyButton copies and confirms', async () => {
    const user = userEvent.setup();
    render(
      <>
        <CopyButton value="maw1abc" label="Copy address" />
        <Toaster />
      </>,
    );
    await user.click(screen.getByRole('button', { name: 'Copy address' }));
    expect(await navigator.clipboard.readText()).toBe('maw1abc');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });
});

import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { StrictMode } from 'react';
import type { DegenSocket } from '@degen/sdk';
import { DegenProvider, useDegen } from '../src/index.ts';

const tick = () => new Promise((r) => setTimeout(r, 5));

function Probe({ onSocket }: { onSocket: (ws: DegenSocket) => void }) {
  onSocket(useDegen().ws);
  return null;
}

describe('DegenProvider socket lifecycle', () => {
  it('keeps its own socket usable through the StrictMode effect replay, closes it on unmount', async () => {
    let ws: DegenSocket | null = null;
    const view = render(
      <StrictMode>
        <DegenProvider network="local">
          <Probe onSocket={(s) => (ws = s)} />
        </DegenProvider>
      </StrictMode>,
    );
    await tick();
    expect(ws).not.toBeNull();
    expect(ws!.status).not.toBe('closed');
    view.unmount();
    await tick();
    expect(ws!.status).toBe('closed');
  });
});

import { DegenProvider } from '@degen/react';
import type { Signer } from '@degen/sdk';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { makeRouter } from './router.tsx';
import './styles/names.css';

const router = makeRouter();
const root = document.getElementById('root');
if (!root) throw new Error('#root is missing');

// Statically false in every build without VITE_NAMES_E2E=1: the e2e signer is tree-shaken.
const signer: Signer | undefined =
  import.meta.env.VITE_NAMES_E2E === '1'
    ? await (await import('./e2e-signer.ts')).e2eSigner()
    : undefined;

createRoot(root).render(
  <StrictMode>
    <DegenProvider appId="names" autoConnect signer={signer}>
      <RouterProvider router={router} />
    </DegenProvider>
  </StrictMode>,
);

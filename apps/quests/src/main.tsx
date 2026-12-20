import './app.css';
import type { Signer } from '@degen/sdk';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QuestsApp } from './App.tsx';

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing');

// Statically false in every build without VITE_QUESTS_E2E=1: the e2e signer is tree-shaken.
const signer: Signer | undefined =
  import.meta.env.VITE_QUESTS_E2E === '1'
    ? await (await import('./e2e-signer.ts')).e2eSigner()
    : undefined;

createRoot(root).render(
  <StrictMode>
    <QuestsApp signer={signer} />
  </StrictMode>,
);

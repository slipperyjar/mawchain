/**
 * Fake token page built only from @degen/ui components (P07 DoD). Every number here is DEMO data
 * from `fixtures/demo.ts` and the page says so: the DEMO badge sits next to the token and the trade
 * panel, and the wallet connection is simulated.
 */
import './demo.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DemoPage } from './DemoPage';

const el = document.getElementById('root');
if (el) {
  createRoot(el).render(
    <StrictMode>
      <DemoPage />
    </StrictMode>,
  );
}

/** Embed entry (P12 §3): a separate, small bundle (no router, query client or wallet stack). */
import './embed.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { parseEmbedUrl } from '../lib/embed';
import { EmbedApp } from './EmbedApp';

const el = document.getElementById('root');
if (el) {
  const params = parseEmbedUrl(window.location.pathname, window.location.search);
  createRoot(el).render(
    <StrictMode>
      <EmbedApp params={params} />
    </StrictMode>,
  );
}

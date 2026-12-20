import './app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { FaucetApp } from './App';

const el = document.getElementById('root');
if (el) {
  createRoot(el).render(
    <StrictMode>
      <FaucetApp />
    </StrictMode>,
  );
}

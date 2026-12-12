import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyInitialTheme } from './hooks/useTheme.ts';
import App from './App.tsx';
import './index.css';

// Apply stored or OS-detected theme before React mounts (CSP-safe, zero FOUC)
applyInitialTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

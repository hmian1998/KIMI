import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';

const PRELOAD_RECOVERY_KEY = 'bmp_preload_recovery';

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();

  try {
    const currentPath = `${window.location.pathname}${window.location.search}`;
    const previousAttemptRaw = sessionStorage.getItem(PRELOAD_RECOVERY_KEY);
    const previousAttempt = previousAttemptRaw ? JSON.parse(previousAttemptRaw) as { path?: string; at?: number } : null;
    const now = Date.now();

    if (previousAttempt?.path === currentPath && typeof previousAttempt.at === 'number' && now - previousAttempt.at < 15000) {
      console.error('Skipped repeated preload recovery for the same route', event);
      return;
    }

    sessionStorage.setItem(
      PRELOAD_RECOVERY_KEY,
      JSON.stringify({
        path: currentPath,
        at: now
      })
    );
  } catch {
    // Ignore sessionStorage parse/write issues and still attempt a reload.
  }

  window.location.reload();
});

window.addEventListener('load', () => {
  try {
    sessionStorage.removeItem(PRELOAD_RECOVERY_KEY);
  } catch {
    // Ignore sessionStorage cleanup issues.
  }
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);

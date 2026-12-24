import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/mukta/devanagari-400.css';
import '@fontsource/mukta/latin-400.css';
import '@fontsource/mukta/devanagari-500.css';
import '@fontsource/mukta/latin-500.css';
import '@fontsource/mukta/devanagari-600.css';
import '@fontsource/mukta/latin-600.css';
// SPEC-M17: Eczar (drawn for Devanagari and Latin together) for page titles and the unit name.
import '@fontsource/eczar/devanagari-500.css';
import '@fontsource/eczar/latin-500.css';
import './index.css';
try { const th = localStorage.getItem('bunkar.theme'); if (th === 'light' || th === 'dark') document.documentElement.dataset.theme = th; } catch { /* ignore */ }
import App from './App.tsx';
import { registerSW } from 'virtual:pwa-register';
import { onNewVersionActive } from './app/update';

// Service worker: auto-update. A new build's worker installs and takes control by itself; a long-open tab also checks
// for a new version every hour. #24: the page is never reloaded by that. `onNeedReload` replaces the plugin's own
// reload and shows the update banner; the page reloads only when the user taps Update and confirms.
registerSW({
  immediate: true,
  onNeedReload: onNewVersionActive,
  onRegisteredSW(_url, registration) {
    if (registration) setInterval(() => { void registration.update(); }, 60 * 60 * 1000);
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

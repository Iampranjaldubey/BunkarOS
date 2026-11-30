import { useEffect, useState } from 'react';
import { RouterProvider } from 'react-router-dom';
import { LangProvider } from './i18n';
import { SessionProvider } from './app/session';
import { ToastProvider } from './components/ui/Toast';
import { router } from './app/router';
import { PackBridge } from './industries/ui';
import { startAutoSync, scrubPinHashes } from './sync/client';

/** The public landing page (route `/`) opens in English; every other entry point keeps the Hindi-first default. */
const landingFirst = () => typeof window !== 'undefined' && window.location.pathname === '/';

export default function App() {
  const [defaultLang] = useState(() => (landingFirst() ? 'en' as const : undefined));
  useEffect(() => {
    let stop: (() => void) | undefined; let cancelled = false;
    // SPEC-M11: drop PIN hashes an older build pulled onto this phone, then start syncing.
    void scrubPinHashes().catch(() => 0).finally(() => { if (!cancelled) stop = startAutoSync(); });
    return () => { cancelled = true; stop?.(); };
  }, []);
  return (
    <LangProvider defaultLang={defaultLang}>
      <PackBridge />
      <SessionProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </SessionProvider>
    </LangProvider>
  );
}

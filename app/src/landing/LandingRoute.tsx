import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { useT } from '../i18n';
import { useSession } from '../app/session';
import LandingPage from './LandingPage';

const isInstalledApp = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

/**
 * SPEC-M19: `/` is the public landing page. A device that is logged in, or an installed app (a munshi's home-screen icon),
 * goes straight to the app home, so nobody who works in 1ERP ever sees the front page by accident.
 */
export default function LandingRoute() {
  const { ready, user } = useSession();
  const { setFallbackLang } = useT();
  const toApp = ready && Boolean(user || isInstalledApp());
  // The front page reads English unless this device chose a language; the app keeps its Hindi-first default.
  // Leaving the front page (Log in, or the redirect to /home) hands the app back its Hindi default.
  useEffect(() => {
    if (!ready) return;
    setFallbackLang(toApp ? 'hi' : 'en');
    return () => setFallbackLang('hi');
  }, [ready, toApp, setFallbackLang]);
  if (!ready) return null;
  if (toApp) return <Navigate to="/home" replace />;
  return <LandingPage />;
}

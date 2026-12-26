import { Suspense, useEffect, useMemo } from 'react';
import { Outlet, useLocation, useMatches, useNavigate } from 'react-router-dom';
import { CalendarDays } from 'lucide-react';
import { SyncBadge } from '../components/ui/SyncBadge';
import { LanguageSwitch } from '../components/ui/LanguageSwitch';
import { BottomNav } from '../components/ui/BottomNav';
import { SideNav, useNavCollapsed } from '../components/ui/SideNav';
import { useIsDesktop } from '../components/ui/useIsDesktop';
import { Skeleton } from '../components/ui/Feedback';
import { useDeviceQueue, useRecords } from '../db/hooks';
import { addRecord, HistoryLockedError, LocalSaveError, StaleTabError, WriteBlockedError } from '../db/repo';
import { markRefusedSeen } from '../db/queue';
import { Button } from '../components/ui/Button';
import { LogoutGuard } from './LogoutGuard';
import { useRequestLogout } from './logout';
import { useSyncState } from '../sync/client';
import { useToast } from '../components/ui/Toast';
import { UpdateBanner } from '../components/ui/UpdateBanner';
import { getSettings } from '../domain/masters';
import { formatDay } from '../domain/dates';
import { todayIST } from '../domain/ids';
import { cn } from '../lib/utils';
import { BrandMark } from '../components/carpet/Carpet';
import { PauseCircle } from 'lucide-react';
import { useOrg } from './useCan';
import { useT } from '../i18n';
import { useSession } from './session';
import { getUnitName, setUnitName } from './unit-name';
import type { UsageP } from '../db/types';

/** App chrome. ≥ lg (SPEC-M12): collapsible side menu, top bar with today's date, content up to 88rem. Below lg: header + bottom bar as before. */
export function AppLayout() {
  return <LogoutGuard><Layout /></LogoutGuard>;
}

function Layout() {
  const { role, user, unitId, refreshUnit } = useSession();
  const requestLogout = useRequestLogout();
  const { t, lang } = useT();
  const isDesktop = useIsDesktop();
  const [collapsed, setCollapsed] = useNavCollapsed();
  const navigate = useNavigate();
  const recs = useRecords();
  const org = useOrg();
  const location = useLocation();
  // SPEC-M17: each page rises in once (CSS). Keyed by route, so a param change keeps the page mounted. React <ViewTransition>
  // was tried and dropped: it delays commits, and e2e 12 then failed 3 of 4 runs after a settings change.
  const matches = useMatches();
  const routeKey = matches[matches.length - 1]?.id ?? location.pathname;
  const liveName = useMemo(() => getSettings(recs)?.unitName ?? '', [recs]);
  useEffect(() => { if (liveName) setUnitName(liveName); }, [liveName]);
  const unitName = liveName || getUnitName();

  // D13: owner opens of the home and log screens are evidence for the pilot.
  useEffect(() => {
    if (role !== 'owner') return;
    if (location.pathname === '/home' || location.pathname === '/log') {
      void addRecord<UsageP>('usage', { screen: location.pathname }).catch(() => undefined);
    }
  }, [location.pathname, role]);

  // #24: what the sync client knows about this device's data (also offline), and writes refused at the write boundary.
  const { recovery, held = 0 } = useSyncState();
  const queue = useDeviceQueue(); // #27: refusals this login may see (its own; every one for the owner)
  const toast = useToast();
  useEffect(() => {
    const onRejection = (ev: PromiseRejectionEvent) => {
      if (ev.reason instanceof WriteBlockedError) { ev.preventDefault(); toast.show(t('recovery.blocked'), 'error'); }
      else if (ev.reason instanceof StaleTabError) { ev.preventDefault(); toast.show(t('session.switched'), 'error'); void refreshUnit(); }
      else if (ev.reason instanceof LocalSaveError) { ev.preventDefault(); toast.show(t('save.failed'), 'error'); } // #28: the form keeps what was typed
      else if (ev.reason instanceof HistoryLockedError) { ev.preventDefault(); toast.show(t(`history.${ev.reason.reason}`), 'error'); } // Sprint 3: nothing stored
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [t, toast, refreshUnit]);

  const desktopNav = Boolean(role && isDesktop);
  const offset = desktopNav ? (collapsed ? 'pl-[76px]' : 'pl-64') : '';
  return (
    <div className="min-h-dvh bg-bg pb-20 lg:pb-0">
      <a href="#main" className="visually-hidden focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-xl focus:bg-primary focus:px-4 focus:py-2 focus:text-on-fill">{t('nav.home')}</a>
      {desktopNav && role && (
        <div className={cn('no-print fixed inset-y-0 left-0 z-40 border-r border-line bg-surface', collapsed ? 'w-[76px]' : 'w-64')}>
          <SideNav role={role} unitName={unitName || t('app.name')} userName={user?.name ?? ''} collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)}
            onLogout={requestLogout} />
        </div>
      )}
      <div className={offset}>
        <header className="no-print sticky top-0 z-30 border-b border-line bg-bg">
          <div className="mx-auto flex min-h-16 max-w-md items-center gap-2 px-4 py-2 md:max-w-3xl lg:max-w-[88rem] lg:px-8">
            {isDesktop ? (
              <span className="flex flex-1 items-center gap-2 truncate text-base text-ink-2" data-testid="topbar-date"><CalendarDays aria-hidden="true" size={18} strokeWidth={1.75} className="text-muted" />{formatDay(todayIST(), lang, 'long')}</span>
            ) : (
              <span className="flex min-w-0 flex-1 items-center gap-2.5"><BrandMark size={30} /><span className="truncate font-display text-lg font-medium text-ink">{unitName || t('app.name')}</span></span>
            )}
            <SyncBadge />
            <LanguageSwitch />
          </div>
        </header>
        <UpdateBanner />
        {recovery && (
          <div role="status" className="no-print border-b border-primary/30 bg-primary-soft" data-testid="recovery-banner" data-recovery={recovery}>
            <p className="mx-auto flex max-w-md items-center gap-2 px-4 py-2.5 text-sm font-medium text-primary md:max-w-3xl lg:max-w-[88rem] lg:px-8">{t(recovery === 'prices' ? 'recovery.prices' : 'recovery.incomplete')}</p>
          </div>
        )}
        {queue.unseen > 0 && (
          <div role="status" className="no-print border-b border-given/30 bg-given-soft" data-testid="refused-banner">
            <div className="mx-auto flex max-w-md flex-wrap items-center gap-3 px-4 py-2.5 md:max-w-3xl lg:max-w-[88rem] lg:px-8">
              <p className="min-w-0 flex-1 text-sm font-medium text-given">{t('refused.banner', { n: queue.unseen })}</p>
              <span className="flex flex-wrap gap-2">
                <Button size="md" variant="secondary" onClick={() => navigate('/log?show=refused')} data-testid="refused-view">{t('refused.view')}</Button>
                <Button size="md" variant="secondary" onClick={() => { if (unitId && user) void markRefusedSeen(unitId, user.id, queue.refused); }} data-testid="refused-seen">{t('refused.seen')}</Button>
              </span>
            </div>
          </div>
        )}
        {held > 0 && (
          <div role="status" className="no-print border-b border-warn/30 bg-warn-soft" data-testid="held-banner">
            <p className="mx-auto flex max-w-md items-center gap-2 px-4 py-2.5 text-sm font-medium text-warn md:max-w-3xl lg:max-w-[88rem] lg:px-8">{t('recovery.held')}</p>
          </div>
        )}
        {org.status === 'paused' && (
          <div role="status" className="no-print border-b border-warn/30 bg-warn-soft" data-testid="paused-banner">
            <p className="mx-auto flex max-w-md items-center gap-2 px-4 py-2.5 text-sm font-medium text-warn md:max-w-3xl lg:max-w-[88rem] lg:px-8"><PauseCircle aria-hidden="true" size={18} className="shrink-0" />{t('m18.pausedBanner')}</p>
          </div>
        )}
        <main id="main" className="mx-auto max-w-md px-4 py-5 md:max-w-3xl lg:max-w-[88rem] lg:px-8 lg:py-8">
          <Suspense fallback={<Skeleton className="h-40 w-full" />}><div key={routeKey} className="page-in rise-in"><Outlet /></div></Suspense>
        </main>
      </div>
      {role && !isDesktop && <BottomNav role={role} />}
    </div>
  );
}

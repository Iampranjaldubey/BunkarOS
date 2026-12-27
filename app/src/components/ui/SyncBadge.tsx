import { CloudOff, Hourglass, LogIn, RefreshCw } from 'lucide-react';
import { useSyncState, syncNow } from '../../sync/client';
import { useT } from '../../i18n';
import { usePendingCount } from '../../db/hooks';
import { cn } from '../../lib/utils';

const base = 'inline-flex min-h-9 items-center gap-2 rounded-lg px-2.5 text-sm font-medium whitespace-nowrap';

/**
 * Header sync status: offline / sign in / n pending (tap to sync) / synced. SPEC-M17: quiet text with a status dot;
 * only the states that need the user get a tinted ground. The icon spins only while a resync is running (it is live).
 * #24: a data check or price refresh is shown also offline (R3-03), and entries held for a permission apart.
 */
export function SyncBadge() {
  const { t } = useT();
  const { online, authState, recovery, held, outdated } = useSyncState();
  const pending = usePendingCount(); // live: shows a just-saved entry immediately
  const checking = recovery ? <span className={cn(base, 'text-primary')} aria-live="polite" data-testid="sync-resyncing" data-recovery={recovery}><RefreshCw aria-hidden="true" size={16} className={online ? 'animate-spin' : undefined} />{t(recovery === 'prices' ? 'sync.resyncing' : 'sync.recovery')}</span> : null;
  const waiting = held ? <span className={cn(base, 'bg-warn-soft text-warn')} aria-live="polite" data-testid="sync-held"><Hourglass aria-hidden="true" size={16} /><span className="num">{t('sync.held', { n: held })}</span></span> : null;
  if (outdated) return <span className="inline-flex items-center gap-1"><span className={cn(base, 'bg-warn-soft text-warn')} aria-live="polite" data-testid="sync-outdated"><RefreshCw aria-hidden="true" size={16} />{t('sync.outdated')}</span>{checking}{waiting}</span>;
  if (!online) return <span className="inline-flex items-center gap-1"><span className={cn(base, 'bg-warn-soft text-warn')} aria-live="polite"><CloudOff aria-hidden="true" size={16} />{t('sync.offline')}</span>{checking}{waiting}</span>;
  if (authState === 'needs_login') return <span className="inline-flex items-center gap-1"><span className={cn(base, 'bg-warn-soft text-warn')} aria-live="polite"><LogIn aria-hidden="true" size={16} />{t('sync.login')}</span>{waiting}</span>;
  if (checking) return <span className="inline-flex items-center gap-1">{checking}{waiting}</span>;
  if (pending > 0) {
    return (
      <span className="inline-flex items-center gap-1">
        <button type="button" onClick={() => void syncNow()} aria-label={t('sync.pending', { n: pending })} className="tap-48 inline-flex items-center justify-center rounded-lg">
          <span className={cn(base, 'bg-primary-soft text-primary')} aria-live="polite"><RefreshCw aria-hidden="true" size={16} /><span className="num">{t('sync.pending', { n: pending })}</span></span>
        </button>
        {waiting}
      </span>
    );
  }
  if (waiting) return waiting;
  // Phones: the dot alone (room for the unit name); the words stay for screen readers.
  return <span className={cn(base, 'text-ink-2 max-md:px-1.5')} aria-live="polite" title={t('sync.synced')}><span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-received" /><span className="max-md:sr-only">{t('sync.synced')}</span></span>;
}

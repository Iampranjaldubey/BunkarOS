import { Link } from 'react-router-dom';
import { AlertTriangle, CloudOff, Hourglass, LogIn, PauseCircle, RefreshCw, Users } from 'lucide-react';
import { useSyncState, syncNow } from '../../sync/client';
import { syncStatus, type StatusChip } from '../../sync/status';
import { useT } from '../../i18n';
import { useDeviceQueue, useSession } from '../../db/hooks';
import { formatDay, formatTime } from '../../domain/dates';
import { istDay, todayIST } from '../../domain/ids';
import { cn } from '../../lib/utils';

const base = 'inline-flex min-h-9 items-center gap-2 rounded-lg px-2.5 text-sm font-medium whitespace-nowrap';

/**
 * Header sync status (#27): one pure function (sync/status.ts) decides what is shown. "Synced" only after a sync of
 * this unit finished in this tab with nothing of this device waiting or refused for this login. A failed sync says so
 * with the last finished time. Counts are entries on this device (the tooltip says so), never other devices.
 * SPEC-M17: quiet text with a status dot; only the states that need the user get a tinted ground.
 */
export function SyncBadge() {
  const { t, lang } = useT();
  const s = useSyncState();
  const { unitId } = useSession();
  const q = useDeviceQueue(); // live: shows a just-saved entry immediately
  const status = syncStatus({
    online: s.online, outdated: Boolean(s.outdated), authState: s.authState, error: s.outdated ? null : s.error,
    syncedNow: Boolean(unitId && s.syncedUnit === unitId), lastSyncAt: s.lastSyncAt, recovery: s.recovery ?? null,
    own: q.own, held: q.held, paused: q.paused, refused: q.refused.length, unseen: q.unseen, others: q.others,
  });
  const when = (iso: string) => (istDay(iso) === todayIST() ? formatTime(iso, lang) : `${formatDay(istDay(iso), lang, 'short')} ${formatTime(iso, lang)}`);
  const ok = s.online && !s.outdated && s.authState === 'ok' && !s.error && Boolean(unitId && s.syncedUnit === unitId);
  const warn = cn(base, 'bg-warn-soft text-warn');
  const chip = (c: StatusChip, i: number) => {
    switch (c.kind) {
      case 'outdated': return <span key={i} className={warn} aria-live="polite" data-testid="sync-outdated"><RefreshCw aria-hidden="true" size={16} />{t('sync.outdated')}</span>;
      case 'offline': return <span key={i} className={warn} aria-live="polite"><CloudOff aria-hidden="true" size={16} />{t('sync.offline')}</span>;
      case 'login': return <span key={i} className={warn} aria-live="polite"><LogIn aria-hidden="true" size={16} />{t('sync.login')}</span>;
      case 'error': {
        const label = c.lastSyncAt ? t('sync.errorAt', { time: when(c.lastSyncAt) }) : t('sync.error');
        const hint = c.lastSyncAt ? t('sync.errorHint', { time: when(c.lastSyncAt) }) : t('sync.errorHintNever');
        return (
          <button key={i} type="button" onClick={() => void syncNow()} title={hint} aria-label={hint} data-testid="sync-error" className="tap-48 inline-flex items-center justify-center rounded-lg">
            <span className={cn(base, 'bg-given-soft text-given')} aria-live="polite"><AlertTriangle aria-hidden="true" size={16} /><span className="num">{label}</span></span>
          </button>
        );
      }
      case 'syncing': return <span key={i} className={cn(base, 'text-muted')} aria-live="polite" data-testid="sync-syncing"><RefreshCw aria-hidden="true" size={16} className="animate-spin" /><span className="max-md:sr-only">{t('sync.syncing')}</span></span>;
      case 'checking': return <span key={i} className={cn(base, 'text-primary')} aria-live="polite" data-testid="sync-resyncing" data-recovery={c.recovery}><RefreshCw aria-hidden="true" size={16} className={s.online ? 'animate-spin' : undefined} />{t(c.recovery === 'prices' ? 'sync.resyncing' : 'sync.recovery')}</span>;
      case 'pending': return (
        <button key={i} type="button" onClick={() => void syncNow()} title={t('sync.pendingHint', { n: c.n })} aria-label={t('sync.pendingHint', { n: c.n })} className="tap-48 inline-flex items-center justify-center rounded-lg">
          <span className={cn(base, 'bg-primary-soft text-primary')} aria-live="polite"><RefreshCw aria-hidden="true" size={16} /><span className="num">{t('sync.pending', { n: c.n })}</span></span>
        </button>
      );
      case 'refused': return (
        <Link key={i} to="/log?show=refused" title={t('sync.refusedHint', { n: c.n })} aria-label={t('sync.refusedHint', { n: c.n })} data-testid="sync-refused" data-unseen={c.unseen} className="tap-48 inline-flex items-center justify-center rounded-lg">
          <span className={cn(base, c.unseen > 0 ? 'bg-given-soft text-given' : 'border border-given/40 text-given')} aria-live="polite"><AlertTriangle aria-hidden="true" size={16} /><span className="num max-md:sr-only">{t('sync.refused', { n: c.n })}</span><span aria-hidden="true" className="num md:hidden">{c.n}</span></span>
        </Link>
      );
      case 'paused': return <span key={i} className={warn} aria-live="polite" title={t('sync.pausedHint', { n: c.n })} data-testid="sync-paused"><PauseCircle aria-hidden="true" size={16} /><span className="num max-md:sr-only">{t('sync.paused', { n: c.n })}</span><span aria-hidden="true" className="num md:hidden">{c.n}</span></span>;
      case 'held': return <span key={i} className={warn} aria-live="polite" data-testid="sync-held"><Hourglass aria-hidden="true" size={16} /><span className="num max-md:sr-only">{t('sync.held', { n: c.n })}</span><span aria-hidden="true" className="num md:hidden">{c.n}</span></span>;
      case 'others': {
        const names = c.names.join(', ');
        return <span key={i} className={cn(base, 'text-ink-2')} aria-live="polite" title={t('sync.othersHint', { n: c.n, names })} data-testid="sync-others"><Users aria-hidden="true" size={16} /><span className="num max-md:sr-only">{t('sync.others', { n: c.n, names })}</span><span aria-hidden="true" className="num md:hidden">{c.n}</span></span>;
      }
      case 'synced':
        // Phones: the dot alone (room for the unit name); the words stay for screen readers.
        return <span key={i} className={cn(base, 'text-ink-2 max-md:px-1.5')} aria-live="polite" title={t('sync.synced')}><span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-received" /><span className="max-md:sr-only">{t('sync.synced')}</span></span>;
    }
  };
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center justify-end gap-1" data-testid="sync-badge" data-ok={ok ? '1' : '0'} data-synced={status.synced ? '1' : '0'}>
      {status.chips.map(chip)}
    </span>
  );
}

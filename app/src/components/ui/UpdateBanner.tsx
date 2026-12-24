import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useSyncState } from '../../sync/client';
import { reloadForUpdate } from '../../app/update';
import { useT } from '../../i18n';
import { Button } from './Button';

/**
 * #24 (review rounds 4 and 5): the server refused this app version (426), or a newer version controls this page.
 * Stays until a sync succeeds or the page is reloaded. Update always asks first; only "Yes, reload" reloads, once.
 * Cancel changes nothing on the page. Entries already saved on this device are kept by a reload.
 */
export function UpdateBanner() {
  const { t } = useT();
  const { outdated, updateReady } = useSyncState();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const updateRef = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (confirm) cancelRef.current?.focus();
    else if (asked.current) updateRef.current?.focus();
  }, [confirm]);
  if (!outdated && !updateReady) return null;
  const ask = () => { asked.current = true; setConfirm(true); };
  const reload = () => { setBusy(true); void reloadForUpdate(); };
  return (
    <div role="alert" className="no-print border-b border-warn/30 bg-warn-soft" data-testid="update-banner" data-state={outdated ? 'outdated' : 'ready'} data-confirm={confirm || undefined}>
      <div className="mx-auto flex max-w-md flex-wrap items-center gap-3 px-4 py-2.5 md:max-w-3xl lg:max-w-[88rem] lg:px-8">
        <p className="min-w-0 flex-1 text-sm font-medium text-warn">{t(confirm ? 'update.confirm' : outdated ? 'update.outdated' : 'update.ready')}</p>
        {confirm ? (
          <span className="flex flex-wrap gap-2">
            <Button ref={cancelRef} size="md" variant="secondary" disabled={busy} onClick={() => setConfirm(false)} data-testid="update-cancel">{t('action.cancel')}</Button>
            <Button size="md" disabled={busy} onClick={reload} data-testid="update-confirm"><RefreshCw aria-hidden="true" size={16} />{t('update.reload')}</Button>
          </span>
        ) : (
          <Button ref={updateRef} size="md" onClick={ask} data-testid="update-now"><RefreshCw aria-hidden="true" size={16} />{t('update.action')}</Button>
        )}
      </div>
    </div>
  );
}

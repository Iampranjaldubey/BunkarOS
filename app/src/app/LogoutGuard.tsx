import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sheet } from '../components/ui/Sheet';
import { Button } from '../components/ui/Button';
import { syncNow } from '../sync/client';
import { unsentOf } from '../db/queue';
import { useT } from '../i18n';
import { useSession } from './session';
import { RequestLogout } from './logout';

/**
 * #27: before logging out, try once more to send this login's entries (bounded, as before). If some are still not on
 * the server, say so: only this login can send them, they stay on this device either way, and they go at its next
 * login here. Logout deletes nothing.
 */
export function LogoutGuard({ children }: { children: ReactNode }) {
  const { t } = useT();
  const { user, unitId, logout } = useSession();
  const navigate = useNavigate();
  const [unsent, setUnsent] = useState(0);
  const busy = useRef(false);
  const leave = useCallback(async () => {
    setUnsent(0);
    await logout({ skipSync: true });
    navigate('/login', { replace: true });
  }, [logout, navigate]);
  const request = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    void (async () => {
      try {
        if (typeof navigator === 'undefined' || navigator.onLine) {
          await Promise.race([syncNow().catch(() => undefined), new Promise((r) => setTimeout(r, 4000))]);
        }
        const n = user && unitId ? await unsentOf(unitId, user.id) : 0;
        if (n > 0) { setUnsent(n); return; }
        await leave();
      } finally { busy.current = false; }
    })();
  }, [user, unitId, leave]);
  return (
    <RequestLogout.Provider value={request}>
      {children}
      <Sheet open={unsent > 0} onClose={() => setUnsent(0)} title={t('logout.unsentTitle')}
        footer={(
          <div className="flex flex-col gap-2">
            <Button block onClick={() => setUnsent(0)} data-testid="logout-stay">{t('logout.stay')}</Button>
            <Button block variant="secondary" onClick={() => void leave()} data-testid="logout-anyway">{t('logout.anyway')}</Button>
          </div>
        )}>
        <p className="text-base text-ink" data-testid="logout-unsent">{t('logout.unsent', { n: unsent })}</p>
      </Sheet>
    </RequestLogout.Provider>
  );
}

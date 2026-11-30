import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Sheet } from '../components/ui/Sheet';
import { RugArt } from '../components/carpet/RugArt';
import { BagArt } from '../industries/bags/art';
import { CHOOSER_INDUSTRIES } from '../industries/auth-industry';
import type { IndustryId } from '../industries';
import { useSession } from '../app/session';
import { useT } from '../i18n';

const ART: Record<IndustryId, ReactNode> = {
  carpet: <RugArt design="Kashan medallion" length={3} width={2} seed="chooser" floor={false} className="h-full w-full" />,
  bags: <BagArt design="Backpack" seed="chooser" floor={false} fabric="#2f3f91" className="h-full w-full" />,
};

/**
 * SPEC-M20 §2: "Log in" on the landing page. A device that already belongs to a unit goes straight to its login
 * (the unit's industry sets the look). Otherwise it asks which industry, then opens `/login?industry=<id>`.
 * The choice only sets the look; joining a unit and checking the PIN are unchanged.
 */
export function LoginEntry({ className, children, testId }: { className?: string; children: ReactNode; testId?: string }) {
  const { t } = useT();
  const { hasUnit } = useSession();
  const [open, setOpen] = useState(false);
  if (hasUnit) return <Link to="/login" className={className} data-testid={testId}>{children}</Link>;
  return (
    <>
      <button type="button" className={className} data-testid={testId} aria-haspopup="dialog" onClick={() => setOpen(true)}>{children}</button>
      {open && <Sheet open onClose={() => setOpen(false)} title={t('land.chooser.title')}>
        <p className="mb-4 text-base text-ink-2">{t('land.chooser.lead')}</p>
        <ul className="m-0 grid list-none gap-3 p-0" data-testid="industry-chooser">
          {CHOOSER_INDUSTRIES.map((id) => (
            <li key={id}>
              <Link to={`/login?industry=${id}`} data-testid={`choose-${id}`}
                className="card-hover flex min-h-14 items-center gap-4 rounded-2xl border border-line bg-surface p-3">
                <span aria-hidden="true" className="h-16 w-20 shrink-0 overflow-hidden rounded-xl bg-surface-2">{ART[id]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-semibold text-ink">{t(`land.ind.${id}.t`)}</span>
                  <span className="block text-sm text-ink-2">{t('land.chooser.hint')}</span>
                </span>
                <ChevronRight aria-hidden="true" size={20} className="shrink-0 text-muted" />
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-ink-2">{t('land.chooser.other')}</p>
      </Sheet>}
    </>
  );
}

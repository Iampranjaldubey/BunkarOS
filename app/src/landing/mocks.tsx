import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/utils';
import { formatINR } from '../domain/money';
import { useT } from '../i18n';

// SPEC-M19: demo screens drawn in code, with made-up names and figures. Every one carries the "Demo data" badge.
// They use the same theme tokens as the app, so dark mode follows, and their words come from the landing dictionary,
// so they change with the language switch.

const rs = (rupees: number) => formatINR(rupees * 100);

export function DemoBadge() {
  const { t } = useT();
  return <span className="shrink-0 rounded-md border border-line-strong bg-surface-2 px-2 py-0.5 text-xs font-medium text-ink-2">{t('land.mock.demo')}</span>;
}

/** The frame of a demo screen: a title, the badge, then the content. */
export function MockFrame({ title, children, className, testId }: { title: string; children: ReactNode; className?: string; testId?: string }) {
  return (
    <figure data-testid={testId} className={cn('m-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-float)]', className)}>
      <figcaption className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <span className="min-w-0 truncate text-base font-semibold text-ink">{title}</span>
        <DemoBadge />
      </figcaption>
      <div className="p-4">{children}</div>
    </figure>
  );
}

type Mark = 'p' | 'h' | 'a';
const ROWS: { name: string; today: Mark; week: Mark[] }[] = [
  { name: 'Rafiq', today: 'p', week: ['p', 'p', 'p', 'h', 'p', 'p'] },
  { name: 'Sunita', today: 'p', week: ['p', 'p', 'p', 'p', 'p', 'p'] },
  { name: 'Imran', today: 'h', week: ['p', 'a', 'p', 'p', 'h', 'p'] },
  { name: 'Meena', today: 'a', week: ['p', 'p', 'a', 'p', 'p', 'a'] },
];
const MARK_CLASS: Record<Mark, string> = { p: 'knot-p', h: 'knot-h', a: 'knot-a' };

export function MockAttendance({ className }: { className?: string }) {
  const { t } = useT();
  const label: Record<Mark, string> = { p: t('land.mock.present'), h: t('land.mock.half'), a: t('land.mock.absent') };
  const chip: Record<Mark, string> = { p: 'bg-received-soft text-received', h: 'bg-accent-soft text-accent-ink', a: 'bg-given-soft text-given' };
  return (
    <MockFrame title={t('land.mock.attTitle')} className={className} testId="mock-attendance">
      <ul className="ruled">
        {ROWS.map((r) => (
          <li key={r.name} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0 truncate text-base text-ink">{r.name}</span>
            <span aria-hidden="true" className="hidden items-center gap-1 sm:flex">
              {r.week.map((m, i) => <span key={i} className={cn('knot h-5 w-5', MARK_CLASS[m])} />)}
            </span>
            <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-sm font-medium', chip[r.today])}>{label[r.today]}</span>
          </li>
        ))}
      </ul>
    </MockFrame>
  );
}

function Line({ label, value, strong, muted }: { label: ReactNode; value: ReactNode; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-3 py-2', strong && 'font-semibold text-ink', muted && 'text-ink-2')}>
      <dt className="min-w-0">{label}</dt>
      <dd className="num m-0 shrink-0 text-right">{value}</dd>
    </div>
  );
}

/** One worker's month. With `override`, the paid-off-days line shows the owner's change and the reason. */
export function MockWage({ override = false, className }: { override?: boolean; className?: string }) {
  const { t } = useT();
  const off = override ? 1350 : 1800;
  const gross = 10800 + off;
  const net = gross - 2000;
  return (
    <MockFrame title={`${t('land.mock.wageTitle')} · Sunita`} className={className} testId={override ? 'mock-override' : 'mock-wage'}>
      <dl className="m-0 divide-y divide-line text-base text-ink-2">
        <Line label={`${t('land.mock.daysPresent')} (24 × ${rs(450)})`} value={rs(10800)} />
        <Line label={`${t('land.mock.offDays')} (4 × ${rs(450)})`}
          value={override
            ? <span className="inline-flex flex-col items-end"><span className="text-sm text-muted line-through">{rs(1800)}</span><span className="font-semibold text-ink">{rs(off)}</span></span>
            : rs(off)} />
        {override && (
          <div className="py-2 text-sm">
            <span className="inline-flex items-center rounded-md bg-accent-soft px-2 py-0.5 font-medium text-accent-ink">{t('land.mock.changedByOwner')}</span>
            <p className="mt-1.5 text-ink-2">{t('land.mock.calculated')} {rs(1800)} → {t('land.mock.changedTo')} {rs(off)}</p>
            <p className="text-ink-2">{t('land.mock.reason')}: {t('land.mock.reasonText')}</p>
          </div>
        )}
        <Line label={t('land.mock.gross')} value={rs(gross)} />
        <Line label={t('land.mock.advance')} value={<span className="text-given">−{rs(2000)}</span>} />
        <Line label={t('land.mock.net')} value={<span className="text-lg">{rs(net)}</span>} strong />
      </dl>
    </MockFrame>
  );
}

/** The A4 wage slip with the default sections and a locked month: the same month as step 3, after the owner changed a line. */
export function MockSlip({ className }: { className?: string }) {
  const { t } = useT();
  return (
    <MockFrame title={t('land.mock.slipTitle')} className={className} testId="mock-slip">
      <p className="font-display text-lg text-ink">{t('land.mock.unit')}</p>
      <p className="text-sm text-ink-2">Sunita · 10 / 2026</p>
      <dl className="m-0 mt-3 divide-y divide-line text-base text-ink-2">
        <Line label={t('land.mock.gross')} value={rs(12150)} />
        <Line label={t('land.mock.advance')} value={<span className="text-given">−{rs(2000)}</span>} />
        <Line label={t('land.mock.deductions')} value={rs(0)} />
        <Line label={t('land.mock.net')} value={<span className="text-lg">{rs(10150)}</span>} strong />
      </dl>
      <div className="mt-6 flex items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="h-px w-full bg-line-strong" />
          <p className="mt-1 text-sm text-muted">{t('land.mock.signature')}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary-soft px-2 py-1 text-sm font-medium text-primary">
          <Lock aria-hidden="true" size={14} />{t('land.mock.locked')}
        </span>
      </div>
    </MockFrame>
  );
}

/** What the munshi may do: the owner's four switches. Drawn, not interactive. */
export function MockPermissions({ className }: { className?: string }) {
  const { t } = useT();
  const rows: [string, boolean][] = [
    [t('land.mock.permAdd'), true], [t('land.mock.permEdit'), false], [t('land.mock.permPrices'), true], [t('land.mock.permExport'), false],
  ];
  return (
    <MockFrame title={t('land.mock.permTitle')} className={className} testId="mock-permissions">
      <ul className="ruled">
        {rows.map(([label, on]) => (
          <li key={label} className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0 text-base text-ink">{label}</span>
            <span className="flex shrink-0 items-center gap-2 text-sm font-medium text-ink-2">
              {on ? t('land.mock.on') : t('land.mock.off')}
              <span aria-hidden="true" className={cn('relative inline-block h-6 w-11 rounded-full border transition-colors', on ? 'border-primary bg-primary' : 'border-line-strong bg-surface-2')}>
                <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow-sm', on ? 'left-[22px]' : 'left-0.5')} />
              </span>
            </span>
          </li>
        ))}
      </ul>
    </MockFrame>
  );
}

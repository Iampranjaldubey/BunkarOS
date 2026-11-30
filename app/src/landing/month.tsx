import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../lib/utils';
import { useT } from '../i18n';
import { Section, SectionHead } from './kit';
import { MockAttendance, MockSlip, MockWage } from './mocks';

const STEPS = ['s1', 's2', 's3', 's4'] as const;
type Step = (typeof STEPS)[number];

function StepMock({ step }: { step: Step }): ReactNode {
  if (step === 's1') return <MockAttendance />;
  if (step === 's2') return <MockWage />;
  if (step === 's3') return <MockWage override />;
  return <MockSlip />;
}

/** Four steps as tabs on the left, the screen of the chosen step on the right. The first step shows on load. */
function Tabs() {
  const { t } = useT();
  const [step, setStep] = useState<Step>('s1');
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (e: KeyboardEvent, i: number) => {
    const next = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (i + 1) % STEPS.length
      : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? (i + STEPS.length - 1) % STEPS.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? STEPS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault(); setStep(STEPS[next]); refs.current[STEPS[next]]?.focus();
  };
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-12">
      <div role="tablist" aria-label={t('land.month.tabs')} className="flex flex-col gap-2">
        {STEPS.map((s, i) => (
          <button key={s} ref={(el) => { refs.current[s] = el; }} type="button" role="tab" id={`month-tab-${s}`} aria-selected={step === s} aria-controls="month-panel"
            tabIndex={step === s ? 0 : -1} onClick={() => setStep(s)} onKeyDown={(e) => move(e, i)} data-testid={`month-tab-${s}`}
            className={cn('flex min-h-14 items-start gap-4 rounded-2xl border p-4 text-left transition-colors',
              step === s ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:bg-surface-2')}>
            <span aria-hidden="true" className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg font-display text-lg', step === s ? 'bg-primary text-on-fill' : 'bg-surface-2 text-ink-2')}>{i + 1}</span>
            <span className="min-w-0">
              <span className="block text-lg font-semibold text-ink">{t(`land.month.${s}.t`)}</span>
              <span className={cn('mt-1 text-base text-ink-2', step === s ? 'block' : 'hidden lg:block')}>{t(`land.month.${s}.d`)}</span>
            </span>
          </button>
        ))}
      </div>
      <div id="month-panel" role="tabpanel" aria-labelledby={`month-tab-${step}`} tabIndex={0} className="mx-auto w-full max-w-xl rounded-3xl border border-line bg-surface-2 p-4 sm:p-6 lg:sticky lg:top-24 lg:max-w-none lg:self-start">
        <div className="mx-auto max-w-lg"><StepMock step={step} /></div>
      </div>
    </div>
  );
}

export function Month() {
  const { t } = useT();
  return (
    <Section id="month">
      <SectionHead title={t('land.month.title')} lead={t('land.month.lead')} />
      <Tabs />
    </Section>
  );
}

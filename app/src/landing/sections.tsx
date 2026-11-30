import { ChevronDown, ClipboardX, Languages, MessageCircle, Smartphone, WifiOff, Scale, Package, HandCoins, type LucideIcon } from 'lucide-react';
import { Badge } from '../components/ui/Badge';
import { buttonVariants } from '../components/ui/Button';
import { cn } from '../lib/utils';
import { useT } from '../i18n';
import { Container, DemoLink, Section, SectionHead } from './kit';
import { LoginEntry } from './LoginEntry';
import { Photo } from './Photo';
import type { PhotoId } from './photos';

/** The four problems from the Bhadohi conversations. Words only; no numbers. */
const PROBLEMS: { id: 'p1' | 'p2' | 'p3' | 'p4'; icon: LucideIcon }[] = [
  { id: 'p1', icon: Scale }, { id: 'p2', icon: HandCoins }, { id: 'p3', icon: Package }, { id: 'p4', icon: ClipboardX },
];

export function Problem() {
  const { t } = useT();
  return (
    <Section id="problem">
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
        <figure className="relative m-0 lg:sticky lg:top-24">
          <div className="aspect-[4/3] overflow-hidden rounded-3xl border border-line lg:aspect-[4/5]">
            <Photo id="paperLoom" sizes="(min-width: 1024px) 40vw, 100vw" />
          </div>
        </figure>
        <div>
          <SectionHead title={t('land.problem.title')} lead={t('land.problem.lead')} />
          <ul className="m-0 grid list-none gap-x-8 gap-y-8 p-0 sm:grid-cols-2">
            {PROBLEMS.map(({ id, icon: Icon }) => (
              <li key={id} className="border-t-2 border-line-strong pt-5">
                <Icon aria-hidden="true" size={26} strokeWidth={1.6} className="text-given" />
                <h3 className="mt-3 text-xl">{t(`land.problem.${id}.t`)}</h3>
                <p className="mt-2 text-base text-ink-2">{t(`land.problem.${id}.d`)}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}

const WORKS: { id: 'offline' | 'devices' | 'langs' | 'worker'; icon: LucideIcon }[] = [
  { id: 'offline', icon: WifiOff }, { id: 'devices', icon: Smartphone }, { id: 'langs', icon: Languages }, { id: 'worker', icon: MessageCircle },
];

export function Works() {
  const { t } = useT();
  return (
    <Section id="works">
      <SectionHead title={t('land.works.title')} />
      <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">
        {WORKS.map(({ id, icon: Icon }) => (
          <li key={id} className="rounded-2xl border border-line bg-surface p-5">
            <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-xl bg-primary-soft text-primary"><Icon size={24} strokeWidth={1.8} /></span>
            <h3 className="mt-4 text-xl">{t(`land.works.${id}.t`)}</h3>
            <p className="mt-2 text-base text-ink-2">{t(`land.works.${id}.d`)}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const INDUSTRIES: { id: 'carpet' | 'bags' | 'more'; tone: 'received' | 'warn' | 'neutral'; photo: PhotoId }[] = [
  { id: 'carpet', tone: 'received', photo: 'loomWide' }, { id: 'bags', tone: 'received', photo: 'bagWorkshop' }, { id: 'more', tone: 'neutral', photo: 'woodWorkshop' },
];

export function Industries() {
  const { t } = useT();
  return (
    <Section id="industries" tone="band">
      <SectionHead title={t('land.ind.title')} lead={t('land.ind.lead')} />
      <ul className="m-0 grid list-none gap-5 p-0 md:grid-cols-3">
        {INDUSTRIES.map(({ id, tone, photo }) => (
          <li key={id} className={cn('flex flex-col overflow-hidden rounded-2xl border bg-surface', id === 'more' ? 'border-dashed border-line-strong' : 'border-line')} data-testid={`industry-${id}`}>
            <div className={cn('aspect-[3/2] overflow-hidden', id === 'more' && 'opacity-60 grayscale')}>
              <Photo id={photo} sizes="(min-width: 768px) 30vw, 100vw" />
            </div>
            <div className="flex flex-1 flex-col gap-3 p-6">
              <Badge tone={tone} className="w-fit whitespace-normal">{t(`land.ind.${id}.badge`)}</Badge>
              <h3 className="font-display text-2xl font-medium">{t(`land.ind.${id}.t`)}</h3>
              <p className="text-base text-ink-2">{t(`land.ind.${id}.d`)}</p>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

const STEPS = ['s1', 's2', 's3', 's4'] as const;

export function Start() {
  const { t } = useT();
  return (
    <Section id="start">
      <SectionHead title={t('land.start.title')} lead={t('land.start.lead')} />
      <ol className="m-0 grid list-none gap-6 p-0 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s} className="flex flex-col gap-3 border-t-2 border-primary pt-5">
            <span aria-hidden="true" className="font-display text-4xl text-primary">{i + 1}</span>
            <h3 className="text-xl">{t(`land.start.${s}.t`)}</h3>
            <p className="text-base text-ink-2">{t(`land.start.${s}.d`)}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

const FAQS = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'] as const;

/** Native <details>: the answers are in the page before anyone opens them, and they work without scripts. */
export function Faq() {
  const { t } = useT();
  return (
    <Section id="faq" tone="band">
      <SectionHead title={t('land.faq.title')} />
      <div className="max-w-3xl divide-y divide-line rounded-2xl border border-line bg-surface">
        {FAQS.map((q) => (
          <details key={q} className="group px-5" data-testid={`faq-${q}`}>
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-lg font-semibold text-ink [&::-webkit-details-marker]:hidden">
              <h3 className="m-0 text-lg">{t(`land.faq.${q}.q`)}</h3>
              <ChevronDown aria-hidden="true" size={22} className="shrink-0 text-ink-2 transition-transform duration-200 group-open:rotate-180" />
            </summary>
            <p className="pb-5 text-base text-ink-2">{t(`land.faq.${q}.a`)}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}

/** The last ask: an indigo band split with a photo of dyed yarn. */
export function FinalCta() {
  const { t } = useT();
  const body = (
    <>
      <h2 className="max-w-3xl font-display text-3xl font-medium leading-tight text-on-fill md:text-4xl">{t('land.final.title')}</h2>
      <p className="max-w-2xl text-lg text-on-fill">{t('land.final.lead')}</p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <DemoLink variant="secondary" className="focus-visible:outline-on-fill" />
        <LoginEntry className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }), 'text-on-fill hover:bg-on-fill/10 hover:text-on-fill focus-visible:outline-on-fill')}>{t('land.final.login')}</LoginEntry>
      </div>
    </>
  );
  return (
    <section id="contact" className="py-16 md:py-20">
      <Container>
        <div className="grid overflow-hidden rounded-3xl bg-primary lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div className="flex flex-col items-start gap-6 p-8 md:p-12">{body}</div>
          <div className="aspect-[16/9] lg:aspect-auto"><Photo id="yarnBright" sizes="(min-width: 1024px) 40vw, 100vw" /></div>
        </div>
      </Container>
    </section>
  );
}

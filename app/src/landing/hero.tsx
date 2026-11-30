import { buttonVariants } from '../components/ui/Button';
import { cn } from '../lib/utils';
import { formatINR } from '../domain/money';
import { useT } from '../i18n';
import { Container, DemoLink } from './kit';
import { DemoBadge } from './mocks';
import { Photo } from './Photo';

function HeroText({ onPhoto = false }: { onPhoto?: boolean }) {
  const { t } = useT();
  return (
    <div className="rise-in">
      <h1 className="text-4xl font-medium leading-[1.15] sm:text-5xl lg:text-6xl">{t('land.hero.title')}</h1>
      <p className="mt-5 max-w-2xl text-lg text-ink-2 md:text-xl">{t('land.hero.lead')}</p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <DemoLink />
        <a href="#month" className={cn(buttonVariants({ variant: 'secondary', size: 'lg' }), 'whitespace-normal text-center')}>{t('land.hero.see')}</a>
      </div>
      <p className={cn('mt-4 text-base', onPhoto ? 'text-ink-2' : 'text-muted')}>{t('land.hero.note')}</p>
    </div>
  );
}

/** A small demo card that sits on a photo: the shop floor and the register in one picture. */
function FloatingPay({ className }: { className?: string }) {
  const { t } = useT();
  return (
    <div className={cn('rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-float)]', className)} data-testid="mock-floating-pay">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-ink-2">{t('land.mock.net')} · Sunita</span>
        <DemoBadge />
      </div>
      <p className="num mt-1 font-display text-3xl text-ink">{formatINR(1060000)}</p>
      <div className="mt-3 flex items-center gap-1" aria-hidden="true">
        {['p', 'p', 'p', 'h', 'p', 'p', 'p', 'a', 'p', 'p', 'p', 'p'].map((m, i) => <span key={i} className={cn('knot h-3.5 w-3.5', m === 'p' ? 'knot-p' : m === 'h' ? 'knot-h' : 'knot-a')} />)}
      </div>
    </div>
  );
}

/** One wide photo of a loom across the page; the headline sits on a solid card over it, so contrast never depends on the photo. */
function HeroWide() {
  return (
    <div className="relative">
      <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
        <Photo id="loomWide" priority decorative sizes="100vw" />
      </div>
      <Container className="relative py-10 md:py-20 lg:py-28">
        <div className="max-w-3xl rounded-3xl border border-line bg-surface/95 p-6 shadow-[var(--shadow-float)] md:p-10">
          <HeroText onPhoto />
        </div>
        <FloatingPay className="relative mt-6 w-full max-w-xs md:absolute md:bottom-12 md:right-12 md:mt-0 lg:right-20" />
      </Container>
    </div>
  );
}

export function Hero() {
  return <div id="top"><HeroWide /></div>;
}

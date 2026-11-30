import type { ReactNode } from 'react';
import { buttonVariants } from '../components/ui/Button';
import { cn } from '../lib/utils';
import { useT } from '../i18n';

/** SPEC-M19: the one page frame of the landing page. Section backgrounds run edge to edge; content sits in this. */
export const CONTAINER = 'mx-auto w-full max-w-[90rem] px-5 sm:px-8 lg:px-12 2xl:px-20';

export function Container({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn(CONTAINER, className)}>{children}</div>;
}

/** The founders' WhatsApp number for demo requests (country code 91 + 8604550510). */
export const WHATSAPP_NUMBER = '918604550510';

export function useWhatsAppHref(): string {
  const { t } = useT();
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(t('land.wa.message'))}`;
}

/** "Request a demo": a link to WhatsApp, styled as the primary button. */
export function DemoLink({ className, variant = 'primary' }: { className?: string; variant?: 'primary' | 'secondary' }) {
  const { t } = useT();
  const href = useWhatsAppHref();
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" data-testid="demo-link"
      className={cn(buttonVariants({ variant, size: 'lg' }), 'whitespace-normal text-center', className)}>
      {t('land.cta.demo')}
    </a>
  );
}

/** A section: optional id for anchors, one h2, an optional lead line. `tone` picks the band behind it. */
export function Section({ id, tone = 'plain', className, children }: { id?: string; tone?: 'plain' | 'band'; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={cn('py-16 md:py-20 lg:py-24', tone === 'band' && 'border-y border-line bg-surface-2', className)}>
      <Container>{children}</Container>
    </section>
  );
}

export function SectionHead({ title, lead, align = 'left', id }: { title: string; lead?: string; align?: 'left' | 'center'; id?: string }) {
  return (
    <div className={cn('mb-10 max-w-3xl md:mb-12', align === 'center' && 'mx-auto text-center')}>
      <h2 id={id} className="font-display text-3xl font-medium leading-tight text-ink md:text-4xl">{title}</h2>
      {lead && <p className="mt-3 text-lg text-ink-2">{lead}</p>}
    </div>
  );
}

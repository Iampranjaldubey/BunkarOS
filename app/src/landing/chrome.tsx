import { Link } from 'react-router-dom';
import { BrandMark } from '../components/carpet/Carpet';
import { LanguageSwitch } from '../components/ui/LanguageSwitch';
import { buttonVariants } from '../components/ui/Button';
import { GuardBorder } from '../components/carpet/Carpet';
import { cn } from '../lib/utils';
import { useT } from '../i18n';
import { Container, DemoLink } from './kit';
import { LICENSE, PHOTOS } from './photos';

const NAV = [
  ['#modules', 'land.nav.modules'], ['#month', 'land.nav.month'], ['#start', 'land.nav.start'], ['#faq', 'land.nav.faq'],
] as const;

export function Header() {
  const { t } = useT();
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg">
      <Container className="flex min-h-16 items-center justify-between gap-3">
        <a href="#top" className="flex min-h-12 items-center gap-3 rounded-lg" aria-label="1ERP">
          <BrandMark size={36} />
          <span className="font-display text-xl font-medium text-ink">1ERP</span>
        </a>
        <nav aria-label={t('land.nav.label')} className="hidden items-center gap-1 lg:flex">
          {NAV.map(([href, key]) => (
            <a key={href} href={href} className="inline-flex min-h-11 items-center rounded-xl px-3 text-base text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink">{t(key)}</a>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-2">
          <LanguageSwitch />
          <Link to="/login" className={cn(buttonVariants({ variant: 'ghost', size: 'md' }), 'px-3')} data-testid="login-link">{t('land.nav.login')}</Link>
          <DemoLink className="hidden min-h-12 px-4 text-base md:inline-flex" />
        </div>
      </Container>
    </header>
  );
}

export function Footer() {
  const { t } = useT();
  return (
    <footer className="border-t border-line bg-surface-2 pb-24 pt-10 lg:pb-10">
      <Container>
        <GuardBorder className="mb-8" />
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <BrandMark size={32} />
            <p className="max-w-xl text-base text-ink-2">{t('land.footer.line')}</p>
          </div>
          <nav aria-label={t('land.nav.label')} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link to="/login" className="inline-flex min-h-12 items-center rounded-lg px-3 text-base text-ink-2 hover:text-ink">{t('land.nav.login')}</Link>
            <a href="#top" className="inline-flex min-h-12 items-center rounded-lg px-3 text-base text-ink-2 hover:text-ink">{t('land.footer.top')}</a>
          </nav>
        </div>
        <details className="mt-8 border-t border-line pt-4" data-testid="photo-credits">
          <summary className="inline-flex min-h-12 cursor-pointer items-center text-base font-medium text-ink-2 hover:text-ink">{t('land.photos.credits')}</summary>
          <p className="mt-2 text-base text-ink-2">{t('land.photos.note')}</p>
          <ul className="mt-3 grid list-none gap-x-8 gap-y-0 p-0 text-sm text-ink-2 md:grid-cols-2">
            {Object.entries(PHOTOS).map(([id, p]) => (
              <li key={id} className="flex flex-wrap items-center gap-x-2">
                <a href={p.page} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 min-w-11 items-center text-ink underline underline-offset-2 hover:text-primary">{p.title}</a>
                <span>{p.creator}</span>
                <a href={LICENSE[p.license].url(p.version)} target="_blank" rel="noopener noreferrer license" className="inline-flex min-h-11 min-w-11 items-center justify-center underline underline-offset-2 hover:text-primary">{LICENSE[p.license].name(p.version)}</a>
              </li>
            ))}
          </ul>
        </details>
      </Container>
    </footer>
  );
}

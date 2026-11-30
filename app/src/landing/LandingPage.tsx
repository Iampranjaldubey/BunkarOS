import { useEffect } from 'react';
import { useT } from '../i18n';
import { Footer, Header } from './chrome';
import { Hero } from './hero';
import { Modules } from './modules';
import { Month } from './month';
import { Roles } from './roles';
import { Faq, FinalCta, Industries, Problem, Start, Works } from './sections';

/** Title and description follow the chosen language; the app's own title is put back when the page closes. */
function useDocumentMeta() {
  const { t } = useT();
  useEffect(() => {
    const prevTitle = document.title;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const prevDesc = meta?.content;
    document.title = t('land.meta.title');
    if (meta) meta.content = t('land.meta.description');
    return () => { document.title = prevTitle; if (meta && prevDesc !== undefined) meta.content = prevDesc; };
  }, [t]);
}

/** SPEC-M19: the public 1ERP front page. One h1 (the hero), one h2 per section. */
export default function LandingPage() {
  const { t } = useT();
  useDocumentMeta();
  return (
    <div className="min-h-dvh bg-bg" data-testid="landing">
      <a href="#main" className="visually-hidden focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-xl focus:bg-primary focus:px-4 focus:py-2 focus:text-on-fill">{t('land.skip')}</a>
      <Header />
      <main id="main">
        <Hero />
        <Problem />
        <Modules />
        <Month />
        <Roles />
        <Works />
        <Industries />
        <Start />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </div>
  );
}

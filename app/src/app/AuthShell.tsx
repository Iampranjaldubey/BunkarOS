import { createContext, useContext, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { LanguageSwitch } from '../components/ui/LanguageSwitch';
import { BrandMark } from '../components/carpet/Carpet';
import { GuardBorder } from '../components/carpet/Carpet';
import { RugArt } from '../components/carpet/RugArt';
import { BrandBand, PlatformArt } from '../components/brand/PlatformArt';
import { BagArt, StitchLine } from '../industries/bags/art';
import { PACKS, type IndustryId } from '../industries';
import { authIndustry, industryFromQuery } from '../industries/auth-industry';
import { useSyncState } from '../sync/client';
import { useT } from '../i18n';
import { UpdateBanner } from '../components/ui/UpdateBanner';

/** The industry this screen is themed for; the card reads it for its band. */
const AuthIndustry = createContext<IndustryId | null>(null);

/** An industry's own word for a key (bags overrides carpet's), without needing an organisation yet. */
function useIndustryWord(industry: IndustryId | null) {
  const { lang, t } = useT();
  return (key: string) => (industry && PACKS[industry].words[lang]?.[key]) ?? t(key);
}

/**
 * Setup + login, the 1ERP front door (SPEC-M20). Themed for an industry when one is known: the unit this device
 * belongs to, else the invite being opened (`industry`), else `?industry=` from the landing page's chooser.
 * Otherwise the neutral 1ERP look. Phone = the brand, then the card; desktop = a split, the picture on the left.
 */
export function AuthShell({ title, subtitle, industry: invite, children }: { title?: string; subtitle?: string; industry?: string; children: ReactNode }) {
  const { t } = useT();
  const { org } = useSyncState();
  const { search } = useLocation();
  const industry = authIndustry({ unit: org?.industry, invite, chosen: industryFromQuery(search) });
  const word = useIndustryWord(industry);
  return (
    <AuthIndustry.Provider value={industry}>
      <div className="relative min-h-dvh bg-bg lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(28rem,36rem)]" data-industry={industry ?? 'none'}>
        <aside className="relative hidden overflow-hidden border-r border-line bg-surface-2 lg:flex lg:flex-col lg:justify-between lg:p-12" aria-hidden="true">
          <div className="flex items-center gap-3">
            <BrandMark size={36} />
            <span className="font-display text-xl font-medium text-ink">{t('app.name')}</span>
          </div>
          <div className="mx-auto w-full max-w-xl">
            {industry === 'bags' ? <BagArt design="Backpack" seed="login" floor={false} fabric="#2f3f91" className="rise-in aspect-[4/3]" />
              : industry === 'carpet' ? <RugArt design="Kashan medallion" length={3} width={2} seed="login" weave floor={false} className="aspect-[4/3]" />
              : <PlatformArt className="rise-in" />}
          </div>
          <div className="max-w-md">
            <p className="font-display text-3xl font-medium leading-tight text-ink">{industry ? word('m17.loginTitle') : t('m17.platformTitle')}</p>
            <p className="mt-2 text-base text-ink-2">{industry ? word('m17.loginLine') : t('m17.platformLine')}</p>
          </div>
        </aside>

        <div className="relative">
          <div className="absolute right-4 top-3 z-10 md:right-8 md:top-6"><LanguageSwitch /></div>
          <main className="relative mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-5 pb-10 pt-20 md:max-w-lg">
            <UpdateBanner />
            <div className="rise-in text-center">
              <BrandMark size={56} className="mx-auto mb-4" />
              <h1 className="text-4xl">{title ?? t('app.name')}</h1>
              <p className="mt-1 text-ink-2">{subtitle ?? t('app.tagline')}</p>
            </div>
            <div className="rise-in flex flex-col gap-6" style={{ ['--i' as string]: 1 }}>{children}</div>
          </main>
        </div>
      </div>
    </AuthIndustry.Provider>
  );
}

/** The auth card: the industry's signature along its top edge (knotted border or stitch line), else the brand band. */
export function AuthCard({ children, className }: { children: ReactNode; className?: string }) {
  const industry = useContext(AuthIndustry);
  return (
    <div className={`overflow-hidden rounded-3xl border border-line bg-surface ${className ?? ''}`}>
      {industry === 'bags' ? <StitchLine className="h-2.5" /> : industry === 'carpet' ? <GuardBorder className="h-2.5" /> : <BrandBand />}
      <div className="p-5 md:p-6">{children}</div>
    </div>
  );
}

import { Boxes, CalendarCheck, ClipboardList, HandCoins, Images, Wallet, type LucideIcon } from 'lucide-react';
import { useT } from '../i18n';
import { Section, SectionHead } from './kit';
import { Photo } from './Photo';
import type { PhotoId } from './photos';

const MODULES: { id: string; icon: LucideIcon; photo: PhotoId }[] = [
  { id: 'attendance', icon: CalendarCheck, photo: 'weaversRow' },
  { id: 'wages', icon: Wallet, photo: 'banaras' },
  { id: 'advances', icon: HandCoins, photo: 'stitching' },
  { id: 'stock', icon: Boxes, photo: 'yarnBalls' },
  { id: 'orders', icon: ClipboardList, photo: 'brassWorkshop' },
  { id: 'catalogue', icon: Images, photo: 'potterWheel' },
];

/** Six cards, each with a photo of the shop floor and the module's icon resting on the photo's edge. */
export function Modules() {
  const { t } = useT();
  return (
    <Section id="modules" tone="band">
      <SectionHead title={t('land.modules.title')} lead={t('land.modules.lead')} />
      <ul className="m-0 grid list-none gap-5 p-0 md:grid-cols-2 xl:grid-cols-3">
        {MODULES.map(({ id, icon: Icon, photo }) => (
          <li key={id} className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface" data-testid={`module-${id}`}>
            <div className="aspect-[16/9] overflow-hidden">
              <Photo id={photo} sizes="(min-width: 1280px) 30vw, (min-width: 768px) 45vw, 100vw"
                className="transition-transform duration-[600ms] ease-[var(--ease-out)] group-hover:scale-[1.03]" />
            </div>
            <div className="relative flex flex-1 flex-col px-5 pb-6 pt-9">
              <span aria-hidden="true" className="absolute -top-6 left-5 grid h-12 w-12 place-items-center rounded-xl border-4 border-surface bg-primary text-on-fill">
                <Icon size={22} strokeWidth={1.9} />
              </span>
              <h3 className="text-xl">{t(`land.modules.${id}.t`)}</h3>
              <p className="mt-2 text-base text-ink-2">{t(`land.modules.${id}.d`)}</p>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

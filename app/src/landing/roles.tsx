import { Eye, History, ShieldCheck, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { useT } from '../i18n';
import { Section, SectionHead } from './kit';
import { MockPermissions } from './mocks';

const POINTS: { id: 'b1' | 'b2' | 'b3' | 'b4'; icon: LucideIcon }[] = [
  { id: 'b1', icon: Eye }, { id: 'b2', icon: SlidersHorizontal }, { id: 'b3', icon: ShieldCheck }, { id: 'b4', icon: History },
];

/** The owner's control: four points as cards, then the owner's switches as a demo screen. */
export function Roles() {
  const { t } = useT();
  return (
    <Section id="roles" tone="band">
      <SectionHead title={t('land.roles.title')} lead={t('land.roles.lead')} />
      <div className="flex flex-col gap-8">
        <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">
          {POINTS.map(({ id, icon: Icon }) => (
            <li key={id} className="rounded-2xl border border-line bg-surface p-5">
              <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-xl bg-primary-soft text-primary"><Icon size={24} strokeWidth={1.8} /></span>
              <p className="mt-4 text-lg text-ink">{t(`land.roles.${id}`)}</p>
            </li>
          ))}
        </ul>
        <MockPermissions className="mx-auto w-full max-w-md" />
      </div>
    </Section>
  );
}

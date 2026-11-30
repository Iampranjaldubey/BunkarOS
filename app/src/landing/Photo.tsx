import { cn } from '../lib/utils';
import { useT } from '../i18n';
import { PHOTOS, type PhotoId } from './photos';

/**
 * A landing photo. Width and height are set so nothing jumps while it loads; below-the-fold photos load lazily.
 * `alt` comes from the landing dictionary (land.photo.<id>), so it follows the language switch.
 */
export function Photo({ id, className, sizes = '(min-width: 1024px) 50vw, 100vw', priority = false, decorative = false }: {
  id: PhotoId; className?: string; sizes?: string; priority?: boolean; decorative?: boolean;
}) {
  const { t } = useT();
  const p = PHOTOS[id];
  const srcSet = 'src1600' in p && p.src1600 ? `${p.src800} 800w, ${p.src1600} 1600w` : undefined;
  return (
    <img src={p.src800} srcSet={srcSet} sizes={srcSet ? sizes : undefined} width={p.w} height={p.h}
      alt={decorative ? '' : t(`land.photo.${id}`)} loading={priority ? 'eager' : 'lazy'} decoding="async"
      fetchPriority={priority ? 'high' : undefined} data-photo={id}
      className={cn('block h-full w-full object-cover', className)} />
  );
}

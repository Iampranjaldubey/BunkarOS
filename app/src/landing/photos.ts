// SPEC-M19: the landing page photos. Openly licensed photos from Wikimedia Commons and rawpixel (CC0, CC BY, CC BY-SA),
// resized to WebP at 800 and 1600 px wide. They illustrate the trades; they do not show 1ERP customers.
// Every photo is credited in the footer, as CC BY and CC BY-SA require.
import weaversRow800 from './img/weavers-row-800.webp';
import weaversRow1600 from './img/weavers-row-1600.webp';
import paperLoom800 from './img/paper-loom-800.webp';
import paperLoom1600 from './img/paper-loom-1600.webp';
import yarnBalls800 from './img/yarn-balls-800.webp';
import loomWide800 from './img/loom-wide-800.webp';
import loomWide1600 from './img/loom-wide-1600.webp';
import banaras800 from './img/banaras-weaver-800.webp';
import banaras1600 from './img/banaras-weaver-1600.webp';
import bagWorkshop800 from './img/bag-workshop-800.webp';
import bagWorkshop1600 from './img/bag-workshop-1600.webp';
import yarnBright800 from './img/yarn-bright-800.webp';
import stitching800 from './img/stitching-800.webp';
import brassWorkshop800 from './img/brass-workshop-800.webp';
import woodWorkshop800 from './img/wood-workshop-800.webp';
import potterWheel800 from './img/potter-wheel-800.webp';

export type License = 'cc0' | 'by' | 'by-sa';

export interface PhotoInfo {
  /** 800 px wide, and 1600 px when the original was large enough. */
  src800: string; src1600?: string;
  /** Intrinsic width / height, so the page does not jump while photos load. */
  w: number; h: number;
  /** Credit line, exactly as the source names it. */
  title: string; creator: string; license: License; version: string; page: string;
}

export const PHOTOS = {
  weaversRow: { src800: weaversRow800, src1600: weaversRow1600, w: 2304, h: 3136, title: 'Carpet weavers, near Jaipur, Rajasthan, India', creator: 'Yann Forget', license: 'by-sa', version: '4.0', page: 'https://commons.wikimedia.org/w/index.php?curid=36837156' },
  paperLoom: { src800: paperLoom800, src1600: paperLoom1600, w: 3840, h: 2560, title: 'Carpet Loom, Dempsey Hill, Singapore', creator: 'yeowatzup', license: 'by', version: '2.0', page: 'https://commons.wikimedia.org/w/index.php?curid=24520585' },
  yarnBalls: { src800: yarnBalls800, w: 1300, h: 867, title: 'Colorful yarns', creator: 'Peace Corps', license: 'cc0', version: '1.0', page: 'https://www.rawpixel.com/image/3387963/free-photo-image-yarn-peru-weaving' },
  loomWide: { src800: loomWide800, src1600: loomWide1600, w: 3158, h: 2247, title: 'Tissage de tapis, près de Jaipur, Rajasthan, Inde', creator: 'Yann Forget', license: 'by-sa', version: '4.0', page: 'https://commons.wikimedia.org/w/index.php?curid=36829354' },
  banaras: { src800: banaras800, src1600: banaras1600, w: 3840, h: 5120, title: 'Banaras weavers from handloom looms, Bharatsthali', creator: 'Learningleaders', license: 'by-sa', version: '4.0', page: 'https://commons.wikimedia.org/w/index.php?curid=94761230' },
  bagWorkshop: { src800: bagWorkshop800, src1600: bagWorkshop1600, w: 3840, h: 2560, title: 'Inside a Leather Workshop', creator: 'AmiraAdel93', license: 'by-sa', version: '4.0', page: 'https://commons.wikimedia.org/w/index.php?curid=162594696' },
  yarnBright: { src800: yarnBright800, w: 1024, h: 683, title: 'Colorful yarn', creator: 'rawpixel', license: 'cc0', version: '1.0', page: 'https://www.rawpixel.com/image/6037904/colorful-yarn-free-public-domain-cc0-photo' },
  stitching: { src800: stitching800, w: 1024, h: 683, title: 'Untitled (hands at a sewing table)', creator: 'rawpixel', license: 'cc0', version: '1.0', page: 'https://www.rawpixel.com/image/5946341/free-public-domain-cc0-photo' },
  brassWorkshop: { src800: brassWorkshop800, w: 4032, h: 3024, title: 'Tools of brass utensil making in workshop of Thathera market of Jandiala Guru', creator: 'Harvinder Chandigarh', license: 'by', version: '4.0', page: 'https://commons.wikimedia.org/w/index.php?curid=154801414' },
  woodWorkshop: { src800: woodWorkshop800, w: 3872, h: 2482, title: "Well-equipped woodworker's workshop", creator: 'rawpixel', license: 'cc0', version: '1.0', page: 'https://www.rawpixel.com/image/3294315/free-photo-image-architecture-altar-art' },
  potterWheel: { src800: potterWheel800, w: 4000, h: 6000, title: 'Potter shaping clay on a traditional manual potter’s wheel in India', creator: 'Gannu03', license: 'by-sa', version: '4.0', page: 'https://commons.wikimedia.org/w/index.php?curid=179653281' },
} satisfies Record<string, PhotoInfo>;

export type PhotoId = keyof typeof PHOTOS;

export const LICENSE: Record<License, { name: (v: string) => string; url: (v: string) => string }> = {
  cc0: { name: () => 'CC0', url: () => 'https://creativecommons.org/publicdomain/zero/1.0/' },
  by: { name: (v) => `CC BY ${v}`, url: (v) => `https://creativecommons.org/licenses/by/${v}/` },
  'by-sa': { name: (v) => `CC BY-SA ${v}`, url: (v) => `https://creativecommons.org/licenses/by-sa/${v}/` },
};

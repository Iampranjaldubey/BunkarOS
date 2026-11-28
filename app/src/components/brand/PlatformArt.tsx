import { cn } from '../../lib/utils';

/**
 * The 1ERP landing picture: four module tiles (attendance, wages, stock, orders) drawn in SVG, no words,
 * so it reads the same for every industry and language. Colours come from the theme, so dark mode follows.
 */
const ATTENDANCE: ('in' | 'half' | 'off')[] = ['in', 'in', 'half', 'in', 'off', 'in', 'in', 'in', 'half', 'in', 'in', 'off'];
const BARS = [34, 52, 44, 68, 58, 80];

export function PlatformArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 300" role="img" aria-label="1ERP" className={cn('block h-auto w-full', className)} data-testid="platform-art">
      {/* Attendance: a register of knots, filled, half and empty. */}
      <rect x="8" y="8" width="186" height="136" rx="18" fill="var(--color-surface)" stroke="var(--color-line)" />
      <rect x="28" y="28" width="58" height="8" rx="4" fill="var(--color-line-strong)" />
      {ATTENDANCE.map((s, i) => {
        const x = 28 + (i % 4) * 38; const y = 54 + Math.floor(i / 4) * 28;
        if (s === 'in') return <rect key={i} x={x} y={y} width="22" height="18" rx="5" fill="var(--color-dye-sage)" />;
        if (s === 'half') return <g key={i}><rect x={x} y={y} width="22" height="18" rx="5" fill="var(--color-surface)" stroke="var(--color-dye-turmeric)" strokeWidth="2" /><path d={`M${x + 1} ${y + 17} L${x + 21} ${y + 1} L${x + 21} ${y + 13} Q${x + 21} ${y + 17} ${x + 17} ${y + 17} Z`} fill="var(--color-dye-turmeric)" /></g>;
        return <rect key={i} x={x} y={y} width="22" height="18" rx="5" fill="none" stroke="var(--color-line-strong)" strokeWidth="2" strokeDasharray="3 3" />;
      })}

      {/* Wages: rising bars and a rupee coin. */}
      <rect x="206" y="8" width="186" height="136" rx="18" fill="var(--color-dye-indigo)" />
      <rect x="226" y="28" width="58" height="8" rx="4" fill="var(--color-dye-ivory)" opacity="0.55" />
      {BARS.map((h, i) => <rect key={i} x={226 + i * 22} y={126 - h} width="14" height={h} rx="4" fill="var(--color-dye-ivory)" opacity={0.45 + i * 0.1} />)}
      <circle cx="368" cy="40" r="16" fill="var(--color-dye-turmeric)" />
      <path d="M361 33 h14 M361 39 h14 M364 33 q10 0 0 12 l9 7" fill="none" stroke="var(--color-dye-indigo-deep)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />

      {/* Stock: stacked boxes. */}
      <rect x="8" y="156" width="186" height="136" rx="18" fill="var(--color-surface-2)" stroke="var(--color-line)" />
      <rect x="28" y="176" width="58" height="8" rx="4" fill="var(--color-line-strong)" />
      <rect x="40" y="226" width="52" height="44" rx="6" fill="var(--color-dye-walnut)" />
      <rect x="96" y="226" width="52" height="44" rx="6" fill="var(--color-dye-madder)" />
      <rect x="68" y="196" width="52" height="34" rx="6" fill="var(--color-dye-turmeric)" />
      <path d="M58 226 v12 M114 226 v12 M86 196 v10" stroke="var(--color-surface)" strokeWidth="3" strokeLinecap="round" opacity="0.7" />

      {/* Orders: a checklist with one item late. */}
      <rect x="206" y="156" width="186" height="136" rx="18" fill="var(--color-surface)" stroke="var(--color-line)" />
      <rect x="226" y="176" width="58" height="8" rx="4" fill="var(--color-line-strong)" />
      {[0, 1, 2].map((i) => {
        const y = 202 + i * 28; const late = i === 2;
        return (
          <g key={i}>
            <rect x="226" y={y} width="18" height="18" rx="5" fill={late ? 'var(--color-dye-madder)' : 'var(--color-dye-sage)'} />
            {!late && <path d={`M230 ${y + 9} l4 4 l7 -8`} fill="none" stroke="var(--color-surface)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />}
            {late && <path d={`M235 ${y + 4} v6 M235 ${y + 14} v0.5`} stroke="var(--color-surface)" strokeWidth="2.6" strokeLinecap="round" />}
            <rect x="254" y={y + 5} width={[96, 78, 104][i]} height="8" rx="4" fill="var(--color-line-strong)" />
          </g>
        );
      })}
    </svg>
  );
}

/** A plain band in the brand colours for the top of the login card, the same for every industry. */
export function BrandBand({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn('flex h-1.5 w-full', className)}>
      <span className="flex-[5] bg-dye-indigo" /><span className="flex-[2] bg-dye-madder" /><span className="flex-1 bg-dye-turmeric" />
    </div>
  );
}

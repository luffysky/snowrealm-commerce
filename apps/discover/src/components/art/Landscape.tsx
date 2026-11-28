/**
 * Original SVG mountain-and-pine landscape (no photos, no third-party art).
 * `hero` = warm daylight, `band` = deep forest green for header/search bands, `footer` = night.
 */
export type Variant = 'hero' | 'band' | 'footer';
export const LANDSCAPE_VARIANTS: Variant[] = ['hero', 'band', 'footer'];
const r1 = (n: number) => Math.round(n * 10) / 10;

const PALETTE: Record<Variant, { sky: [string, string, string]; far: string; farSnow: string; mid: string; midSnow: string; near: string; trees: string; mist: string; glow: string }> = {
  hero: { sky: ['#F6EBD9', '#DCE6E4', '#A9C1C9'], far: '#9CB2BD', farSnow: '#F7F7F2', mid: '#6E8A86', midSnow: '#EEF1EC', near: '#2F4A3F', trees: '#1E352C', mist: '#F3EEE4', glow: '#FFE7B8' },
  band: { sky: ['#2B4A3E', '#203D33', '#162E26'], far: '#3D5C50', farSnow: '#B9C9C0', mid: '#2A4639', midSnow: '#8FA79A', near: '#18302A', trees: '#10241E', mist: '#1A3329', glow: '#4D6B5A' },
  footer: { sky: ['#1C3329', '#152A22', '#0F211B'], far: '#2B4539', farSnow: '#6F897C', mid: '#1F382E', midSnow: '#4E6A5C', near: '#132820', trees: '#0C1C16', mist: '#0F211B', glow: '#2E4A3D' },
};

// deterministic PRNG so server and client render identically
function rng(seed: number) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

function ridge(points: Array<[number, number]>, bottom = 600) {
  return `M0 ${bottom} ` + points.map(([x, y]) => `L${x} ${y}`).join(' ') + ` L1600 ${bottom} Z`;
}

function snowCaps(points: Array<[number, number]>, depth: number) {
  // small cap under each local peak
  const caps: string[] = [];
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i]!;
    const [px, py] = points[i - 1]!;
    const [nx, ny] = points[i + 1]!;
    if (y < py && y < ny) {
      const l = [x - (x - px) * (depth / (py - y + depth)), y + depth];
      const r = [x + (nx - x) * (depth / (ny - y + depth)), y + depth];
      caps.push(`M${x} ${y} L${r1(r[0]!)} ${r1(r[1]!)} L${r1(x + (r[0]! - x) * 0.45)} ${r1(y + depth * 0.7)} L${x} ${r1(y + depth * 0.95)} L${r1(x - (x - l[0]!) * 0.4)} ${r1(y + depth * 0.65)} L${r1(l[0]!)} ${r1(l[1]!)} Z`);
    }
  }
  return caps.join(' ');
}

function pines(seed: number, count: number, baseY: number, minH: number, maxH: number) {
  const r = rng(seed);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const x = r() * 1640 - 20;
    const h = minH + r() * (maxH - minH);
    const w = h * 0.36;
    const y = baseY + r() * 30;
    // three stacked tiers
    for (let t = 0; t < 3; t++) {
      const ty = y - h + t * h * 0.28;
      const tw = w * (0.55 + t * 0.25);
      parts.push(`M${r1(x)} ${r1(ty)} l${r1(tw / 2)} ${r1(h * 0.42)} h${r1(-tw)} Z`);
    }
    parts.push(`M${r1(x - w * 0.05)} ${r1(y)} h${r1(w * 0.1)} v${r1(h * 0.12)} h${r1(-w * 0.1)} Z`);
  }
  return parts.join(' ');
}

const FAR: Array<[number, number]> = [[0, 330], [120, 260], [210, 300], [330, 190], [430, 270], [520, 230], [640, 300], [760, 170], [880, 280], [990, 220], [1100, 290], [1230, 160], [1360, 270], [1480, 210], [1600, 280]];
const MID: Array<[number, number]> = [[0, 400], [140, 330], [260, 380], [400, 300], [540, 390], [700, 320], [860, 400], [1000, 330], [1150, 390], [1300, 310], [1450, 380], [1600, 340]];
const NEAR: Array<[number, number]> = [[0, 470], [200, 430], [420, 470], [640, 440], [900, 480], [1150, 445], [1400, 470], [1600, 450]];

/**
 * The landscape as a standalone SVG document. Served once as a static, cacheable file
 * (/art/landscape-<variant>.svg) instead of being inlined — inlining put ~50 KB per copy into the
 * HTML and the same again into the React payload on every page.
 */
export function landscapeSvg(variant: Variant): string {
  const c = PALETTE[variant];
  const g = `ls-${variant}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 600" preserveAspectRatio="xMidYMid slice">`
    + `<defs><linearGradient id="${g}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.sky[2]}"/><stop offset=".55" stop-color="${c.sky[1]}"/><stop offset="1" stop-color="${c.sky[0]}"/></linearGradient>`
    + `<radialGradient id="${g}-glow" cx=".72" cy=".28" r=".45"><stop offset="0" stop-color="${c.glow}" stop-opacity=".9"/><stop offset="1" stop-color="${c.glow}" stop-opacity="0"/></radialGradient>`
    + `<linearGradient id="${g}-mist" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.mist}" stop-opacity="0"/><stop offset="1" stop-color="${c.mist}" stop-opacity=".85"/></linearGradient></defs>`
    + `<rect width="1600" height="600" fill="url(#${g}-sky)"/><rect width="1600" height="600" fill="url(#${g}-glow)"/>`
    + `<path d="${ridge(FAR)}" fill="${c.far}"/><path d="${snowCaps(FAR, 46)}" fill="${c.farSnow}" opacity=".95"/>`
    + `<rect y="250" width="1600" height="200" fill="url(#${g}-mist)" opacity=".55"/>`
    + `<path d="${ridge(MID)}" fill="${c.mid}"/><path d="${snowCaps(MID, 30)}" fill="${c.midSnow}" opacity=".8"/>`
    + `<path d="${pines(7, 70, 420, 40, 80)}" fill="${c.near}" opacity=".9"/><path d="${ridge(NEAR)}" fill="${c.near}"/>`
    + `<path d="${pines(11, 46, 520, 90, 170)}" fill="${c.trees}"/><rect y="480" width="1600" height="120" fill="${c.trees}"/></svg>`;
}

/** Bump when the drawing changes so browsers fetch the new file. */
export const LANDSCAPE_VERSION = 2;

export function Landscape({ variant = 'hero', className }: { variant?: Variant; className?: string }) {
  // decorative: empty alt; the footer copy is below the fold, so it loads lazily
  return <img className={`landscape ${className ?? ''}`} src={`/art/landscape-${variant}.svg?v=${LANDSCAPE_VERSION}`} alt="" aria-hidden="true"
    decoding="async" loading={variant === 'footer' ? 'lazy' : undefined} />;
}

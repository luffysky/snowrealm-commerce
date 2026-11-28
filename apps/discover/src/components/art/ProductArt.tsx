/**
 * Original illustrated product renders (synthetic catalog has no photos).
 * Deterministic gradient ids per (kind, accent) so duplicate instances share identical defs.
 */
import type { ReactNode } from 'react';

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = Math.min(255, Math.max(0, ((n >> 16) & 255) + amt));
  const g = Math.min(255, Math.max(0, ((n >> 8) & 255) + amt));
  const b = Math.min(255, Math.max(0, (n & 255) + amt));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

type Draw = (a: string, id: string) => ReactNode;

const metal = (id: string) => `url(#${id}-metal)`;
const dark = (id: string) => `url(#${id}-dark)`;
const acc = (id: string) => `url(#${id}-acc)`;

const KINDS: Record<string, Draw> = {
  laptop: (a, id) => (
    <g>
      <rect x="92" y="48" width="216" height="142" rx="10" fill={dark(id)} />
      <rect x="100" y="56" width="200" height="124" rx="4" fill={acc(id)} />
      <path d="M100 180 L100 142 L140 112 L170 136 L214 92 L262 140 L300 118 L300 180 Z" fill="#fff" opacity=".18" />
      <path d="M100 180 L100 158 L150 132 L196 160 L240 128 L300 162 L300 180 Z" fill="#000" opacity=".22" />
      <circle cx="252" cy="84" r="12" fill="#fff" opacity=".35" />
      <path d="M62 196 L338 196 L352 214 Q352 220 344 220 L56 220 Q48 220 48 214 Z" fill={metal(id)} />
      <rect x="170" y="196" width="60" height="5" rx="2.5" fill="#000" opacity=".15" />
    </g>
  ),
  gpu: (a, id) => (
    <g>
      <rect x="48" y="92" width="304" height="112" rx="14" fill={dark(id)} />
      <rect x="48" y="92" width="304" height="10" rx="5" fill={a} opacity=".9" />
      {[118, 200, 282].map((cx) => (
        <g key={cx}>
          <circle cx={cx} cy="150" r="40" fill="#111" />
          <circle cx={cx} cy="150" r="36" fill="#1f1f1f" stroke={shade(a, 40)} strokeOpacity=".5" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((r) => (
            <ellipse key={r} cx={cx} cy="132" rx="7" ry="17" fill="#3a3a3a" transform={`rotate(${r} ${cx} 150)`} />
          ))}
          <circle cx={cx} cy="150" r="10" fill={a} />
        </g>
      ))}
      <rect x="96" y="204" width="150" height="10" fill="#C9A44C" />
      {Array.from({ length: 18 }, (_, i) => <rect key={i} x={98 + i * 8.2} y="205" width="5" height="8" fill="#E8C766" />)}
    </g>
  ),
  headphones: (a, id) => (
    <g>
      <path d="M110 170 C110 70 290 70 290 170" fill="none" stroke={dark(id)} strokeWidth="16" strokeLinecap="round" />
      <path d="M118 160 C122 92 278 92 282 160" fill="none" stroke={a} strokeWidth="5" opacity=".6" />
      <rect x="84" y="148" width="58" height="86" rx="26" fill={metal(id)} />
      <rect x="258" y="148" width="58" height="86" rx="26" fill={metal(id)} />
      <rect x="96" y="158" width="36" height="66" rx="18" fill={a} opacity=".35" />
      <rect x="268" y="158" width="36" height="66" rx="18" fill={a} opacity=".35" />
    </g>
  ),
  earbuds: (a, id) => (
    <g>
      <rect x="120" y="120" width="160" height="100" rx="44" fill={metal(id)} />
      <path d="M120 150 Q120 98 200 98 Q280 98 280 150 Z" fill="#fff" opacity=".9" />
      <rect x="120" y="148" width="160" height="4" fill="#000" opacity=".12" />
      <ellipse cx="170" cy="138" rx="18" ry="14" fill={a} /><ellipse cx="230" cy="138" rx="18" ry="14" fill={a} />
      <circle cx="200" cy="196" r="4" fill={a} />
    </g>
  ),
  camera: (a, id) => (
    <g>
      <path d="M110 108 L150 108 L162 86 L230 86 L242 108 L300 108 Q318 108 318 126 L318 222 Q318 238 300 238 L100 238 Q82 238 82 222 L82 126 Q82 108 100 108 Z" fill={dark(id)} />
      <rect x="82" y="128" width="40" height="110" rx="12" fill="#000" opacity=".25" />
      <circle cx="210" cy="170" r="62" fill="#1a1a1a" />
      <circle cx="210" cy="170" r="54" fill={metal(id)} />
      <circle cx="210" cy="170" r="44" fill="#111" />
      <circle cx="210" cy="170" r="30" fill={acc(id)} opacity=".9" />
      <circle cx="198" cy="158" r="9" fill="#fff" opacity=".5" />
      <circle cx="210" cy="170" r="56" fill="none" stroke={a} strokeWidth="3" />
      <rect x="268" y="96" width="26" height="10" rx="3" fill={metal(id)} />
    </g>
  ),
  controller: (a, id) => (
    <g>
      <path d="M120 120 Q200 100 280 120 Q330 130 340 190 Q348 236 312 238 Q290 240 270 206 L130 206 Q110 240 88 238 Q52 236 60 190 Q70 130 120 120 Z" fill={dark(id)} />
      <rect x="112" y="150" width="34" height="11" rx="3" fill="#444" /><rect x="123.5" y="138.5" width="11" height="34" rx="3" fill="#444" />
      {[[270, 140, '#E57373'], [292, 160, '#81C784'], [248, 160, '#64B5F6'], [270, 180, '#FFD54F']].map(([x, y, c]) => (
        <circle key={`${x}${y}`} cx={x as number} cy={y as number} r="9" fill={c as string} />
      ))}
      <circle cx="170" cy="190" r="15" fill="#2a2a2a" /><circle cx="230" cy="190" r="15" fill="#2a2a2a" />
      <rect x="182" y="130" width="36" height="8" rx="4" fill={a} />
    </g>
  ),
  keyboard: (a, id) => (
    <g>
      <path d="M60 140 L340 140 L360 222 L40 222 Z" fill={dark(id)} />
      {Array.from({ length: 4 }, (_, r) => Array.from({ length: 12 }, (_, c) => {
        const t = r / 4;
        const x0 = 62 - 20 * t, w = (276 + 40 * t) / 12;
        return <rect key={`${r}-${c}`} x={x0 + c * w + 2 + 6} y={146 + r * 19} width={w - 4} height="15" rx="2.5" fill={(r + c) % 7 === 0 ? a : '#EDE7DE'} />;
      }))}
    </g>
  ),
  pot: (a, id) => (
    <g>
      <rect x="110" y="120" width="180" height="120" rx="40" fill={metal(id)} />
      <ellipse cx="200" cy="122" rx="92" ry="26" fill="#fff" />
      <ellipse cx="200" cy="118" rx="70" ry="16" fill={a} opacity=".3" />
      <rect x="185" y="98" width="30" height="12" rx="6" fill={dark(id)} />
      <rect x="160" y="178" width="80" height="34" rx="8" fill={dark(id)} />
      <circle cx="178" cy="195" r="5" fill={a} /><rect x="192" y="190" width="36" height="9" rx="3" fill="#8BC34A" opacity=".8" />
    </g>
  ),
  lamp: (a, id) => (
    <g>
      <path d="M250 96 L320 240 L180 240 Z" fill="#FFE9B0" opacity=".35" />
      <ellipse cx="160" cy="236" rx="54" ry="10" fill={dark(id)} />
      <path d="M160 230 L196 140 L260 96" fill="none" stroke={metal(id)} strokeWidth="9" strokeLinecap="round" />
      <path d="M232 76 L298 100 L284 122 L220 98 Z" fill={a} />
      <circle cx="196" cy="140" r="7" fill={dark(id)} />
    </g>
  ),
  speaker: (a, id) => (
    <g>
      <rect x="92" y="92" width="216" height="146" rx="14" fill={acc(id)} />
      <rect x="106" y="104" width="188" height="104" rx="6" fill="#2b2420" />
      {Array.from({ length: 9 }, (_, r) => <line key={r} x1="110" x2="290" y1={112 + r * 11} y2={112 + r * 11} stroke="#5a4b40" strokeWidth="2" />)}
      <rect x="106" y="214" width="188" height="16" rx="3" fill="#C9A44C" />
      {[130, 160, 190].map((x) => <circle key={x} cx={x} cy="222" r="5" fill="#2b2420" />)}
    </g>
  ),
  coffee: (a, id) => (
    <g>
      <rect x="160" y="64" width="80" height="170" rx="16" fill={dark(id)} />
      <rect x="160" y="86" width="80" height="8" fill={a} opacity=".7" />
      <rect x="170" y="110" width="60" height="70" rx="6" fill="#fff" opacity=".08" />
      <path d="M240 168 L268 168 Q284 168 284 184 L284 200 Q284 214 268 214 L240 214" fill="none" stroke={metal(id)} strokeWidth="7" />
      <path d="M92 196 L148 196 L142 238 L98 238 Z" fill="#fff" />
      <ellipse cx="120" cy="196" rx="28" ry="6" fill="#6D4C41" />
    </g>
  ),
  tent: (a, id) => (
    <g>
      <path d="M60 238 L200 70 L340 238 Z" fill={acc(id)} />
      <path d="M200 70 L340 238 L250 238 Z" fill="#000" opacity=".14" />
      <path d="M160 238 L200 140 L240 238 Z" fill="#2E2A25" />
      <path d="M200 140 L240 238 L214 238 Z" fill="#fff" opacity=".15" />
      <line x1="200" y1="58" x2="200" y2="72" stroke={dark(id)} strokeWidth="4" />
    </g>
  ),
  backpack: (a, id) => (
    <g>
      <path d="M150 98 Q150 66 200 66 Q250 66 250 98" fill="none" stroke={dark(id)} strokeWidth="10" />
      <rect x="124" y="92" width="152" height="148" rx="40" fill={acc(id)} />
      <rect x="146" y="160" width="108" height="64" rx="18" fill="#000" opacity=".18" />
      <rect x="160" y="112" width="80" height="10" rx="5" fill={dark(id)} opacity=".6" />
      <rect x="194" y="160" width="12" height="18" rx="3" fill={metal(id)} />
    </g>
  ),
  dumbbell: (_a, id) => (
    <g>
      <rect x="132" y="158" width="136" height="16" rx="6" fill={metal(id)} />
      {[76, 98, 120].map((x, i) => <rect key={x} x={x} y={120 + i * 6} width="20" height={92 - i * 12} rx="4" fill={dark(id)} />)}
      {[260, 282, 304].map((x, i) => <rect key={x} x={x} y={132 - i * 6} width="20" height={68 + i * 12} rx="4" fill={dark(id)} />)}
    </g>
  ),
  bottle: (a, id) => (
    <g>
      <rect x="160" y="118" width="80" height="120" rx="14" fill={acc(id)} opacity=".9" />
      <rect x="170" y="150" width="60" height="50" rx="4" fill="#fff" opacity=".85" />
      <rect x="182" y="160" width="36" height="5" rx="2" fill={a} /><rect x="186" y="172" width="28" height="3" rx="1.5" fill="#999" />
      <rect x="182" y="96" width="36" height="24" rx="4" fill={dark(id)} />
      <path d="M190 96 Q190 58 200 58 Q210 58 210 96 Z" fill={dark(id)} />
    </g>
  ),
  jacket: (a, id) => (
    <g>
      <path d="M160 70 L200 86 L240 70 L300 96 L330 196 L298 204 L284 150 L284 240 L116 240 L116 150 L102 204 L70 196 L100 96 Z" fill={acc(id)} />
      <path d="M160 70 L200 86 L240 70 L232 96 L200 110 L168 96 Z" fill={dark(id)} />
      <line x1="200" y1="110" x2="200" y2="240" stroke={dark(id)} strokeWidth="3" />
      <rect x="134" y="170" width="40" height="6" rx="3" fill="#000" opacity=".2" /><rect x="226" y="170" width="40" height="6" rx="3" fill="#000" opacity=".2" />
    </g>
  ),
  feeder: (a, id) => (
    <g>
      <rect x="140" y="74" width="120" height="130" rx="22" fill={metal(id)} />
      <rect x="152" y="88" width="96" height="60" rx="12" fill={a} opacity=".35" />
      <path d="M108 204 L292 204 L280 240 L120 240 Z" fill={dark(id)} />
      <ellipse cx="200" cy="208" rx="60" ry="10" fill="#C08A4B" />
      <circle cx="200" cy="168" r="6" fill={a} />
    </g>
  ),
  cpu: (a, id) => (
    <g>
      <rect x="120" y="70" width="160" height="160" rx="12" fill="#2E7D32" opacity=".25" />
      {Array.from({ length: 14 }, (_, i) => <rect key={i} x={128 + i * 11} y="72" width="4" height="156" fill="#C9A44C" opacity=".55" />)}
      <rect x="140" y="90" width="120" height="120" rx="10" fill={metal(id)} />
      <rect x="152" y="102" width="96" height="96" rx="6" fill="#E9ECEF" stroke="#B0B6BC" />
      <text x="200" y="150" textAnchor="middle" fontSize="16" fontWeight="700" fill={a} fontFamily="sans-serif">SR</text>
      <text x="200" y="172" textAnchor="middle" fontSize="10" fill="#6B7280" fontFamily="sans-serif">CORE</text>
    </g>
  ),
  board: (a, id) => (
    <g>
      <rect x="80" y="60" width="240" height="190" rx="8" fill={acc(id)} />
      <rect x="108" y="84" width="70" height="70" rx="6" fill={metal(id)} />
      {[200, 216, 232, 248].map((x) => <rect key={x} x={x} y="80" width="9" height="110" rx="2" fill="#1f1f1f" />)}
      <rect x="100" y="196" width="190" height="10" rx="2" fill="#1f1f1f" />
      <rect x="100" y="218" width="150" height="10" rx="2" fill="#1f1f1f" opacity=".7" />
      <rect x="276" y="84" width="28" height="60" rx="3" fill="#C9A44C" opacity=".8" />
    </g>
  ),
  ram: (a, id) => (
    <g>
      {[0, 1].map((i) => (
        <g key={i} transform={`translate(0 ${i * 56})`}>
          <rect x="70" y="96" width="260" height="44" rx="5" fill={dark(id)} />
          <rect x="70" y="96" width="260" height="8" rx="4" fill={a} />
          {Array.from({ length: 8 }, (_, k) => <rect key={k} x={86 + k * 30} y="110" width="22" height="18" rx="2" fill="#3f3f46" />)}
          {Array.from({ length: 26 }, (_, k) => <rect key={k} x={74 + k * 10} y="140" width="6" height="6" fill="#E8C766" />)}
        </g>
      ))}
    </g>
  ),
  ssd: (a, id) => (
    <g>
      <rect x="60" y="128" width="280" height="56" rx="6" fill="#1B5E20" opacity=".9" />
      <rect x="90" y="136" width="200" height="40" rx="4" fill={dark(id)} />
      <rect x="98" y="144" width="70" height="24" rx="2" fill={a} />
      <text x="230" y="161" textAnchor="middle" fontSize="12" fill="#ddd" fontFamily="sans-serif">NVMe</text>
      {Array.from({ length: 6 }, (_, k) => <rect key={k} x={300 + k * 6} y="140" width="3" height="32" fill="#E8C766" />)}
      <circle cx="70" cy="156" r="6" fill="#ECE7DD" />
    </g>
  ),
  psu: (_a, id) => (
    <g>
      <rect x="90" y="80" width="220" height="160" rx="10" fill={dark(id)} />
      <circle cx="200" cy="160" r="58" fill="#111" />
      {[0, 30, 60, 90, 120, 150].map((r) => <line key={r} x1="142" y1="160" x2="258" y2="160" stroke="#3a3a3a" strokeWidth="3" transform={`rotate(${r} 200 160)`} />)}
      <circle cx="200" cy="160" r="14" fill="#C9A44C" />
      <rect x="104" y="92" width="40" height="14" rx="3" fill="#C9A44C" opacity=".8" />
    </g>
  ),
  pccase: (a, id) => (
    <g>
      <rect x="120" y="50" width="160" height="200" rx="10" fill={dark(id)} />
      <rect x="132" y="62" width="104" height="176" rx="6" fill={acc(id)} opacity=".55" />
      <rect x="140" y="140" width="88" height="20" rx="3" fill="#111" opacity=".6" />
      {[0, 1, 2].map((i) => <circle key={i} cx="258" cy={90 + i * 50} r="14" fill="#111" stroke={a} strokeWidth="2" />)}
      <rect x="248" y="226" width="20" height="6" rx="3" fill={a} />
    </g>
  ),
  cooler: (a, id) => (
    <g>
      {Array.from({ length: 14 }, (_, i) => <rect key={i} x={130 + i * 10} y="60" width="6" height="140" rx="2" fill={metal(id)} />)}
      <rect x="116" y="76" width="44" height="112" rx="8" fill={dark(id)} />
      <circle cx="138" cy="132" r="18" fill="#111" stroke={a} strokeWidth="3" />
      {[160, 176, 192].map((x) => <rect key={x} x={x} y="200" width="6" height="36" rx="3" fill="#B87333" />)}
      <rect x="150" y="230" width="100" height="14" rx="3" fill={metal(id)} />
    </g>
  ),
  box: (a, id) => (
    <g>
      <path d="M200 80 L300 120 L300 220 L200 260 L100 220 L100 120 Z" fill={acc(id)} />
      <path d="M200 80 L300 120 L200 160 L100 120 Z" fill="#fff" opacity=".3" />
      <path d="M200 160 L200 260 L100 220 L100 120 Z" fill="#000" opacity=".1" />
    </g>
  ),
};

export const ART_KINDS = Object.keys(KINDS);
/** Bump when drawings change so browsers fetch the new files. */
export const ART_VERSION = 1;

/** The drawing as a standalone SVG element; rendered once per (kind, accent) by /art/p/[file]. */
export function ProductArtSvg({ kind, accent }: { kind: string; accent: string }) {
  const a = /^#[0-9a-f]{6}$/i.test(accent) ? accent : '#62756B';
  const id = `pa-${kind}-${a.slice(1)}`;
  const draw = KINDS[kind] ?? KINDS.box!;
  const backdrop = true;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">
      <defs>
        <radialGradient id={`${id}-bg`} cx=".5" cy=".42" r=".75">
          <stop offset="0" stopColor={shade(a, 150)} stopOpacity=".55" />
          <stop offset=".7" stopColor="#F4F1EA" stopOpacity="1" />
          <stop offset="1" stopColor="#ECE7DD" />
        </radialGradient>
        <linearGradient id={`${id}-acc`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={shade(a, 50)} /><stop offset="1" stopColor={shade(a, -40)} />
        </linearGradient>
        <linearGradient id={`${id}-metal`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F2F2F0" /><stop offset=".5" stopColor="#C9CCCF" /><stop offset="1" stopColor="#9EA3A8" />
        </linearGradient>
        <linearGradient id={`${id}-dark`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3A3F44" /><stop offset="1" stopColor="#1C1F22" />
        </linearGradient>
      </defs>
      {backdrop && <rect width="400" height="300" fill={`url(#${id}-bg)`} />}
      <ellipse cx="200" cy="246" rx="150" ry="14" fill="#000" opacity=".12" />
      {draw(a, id)}
    </svg>
  );
}

/**
 * Product illustration as a cached image (one static SVG per kind + accent) instead of inline SVG —
 * inline copies were repeated in the HTML and again in the React payload on every listing page.
 * Lazy by default; pass `priority` for the art that is the main image above the fold.
 */
export function ProductArt({ kind, accent, className, label, priority = false }: {
  kind: string; accent: string; className?: string; label?: string; priority?: boolean;
}) {
  const k = KINDS[kind] ? kind : 'box';
  const a = /^#[0-9a-f]{6}$/i.test(accent) ? accent.slice(1).toLowerCase() : '62756b';
  return (
    <img className={`art ${className ?? ''}`} src={`/art/p/${k}-${a}.svg?v=${ART_VERSION}`} alt={label ?? ''} aria-hidden={label ? undefined : true}
      width={400} height={300} decoding="async" loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : undefined} />
  );
}

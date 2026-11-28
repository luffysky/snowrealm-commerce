/** Brand mark for generated PNG icons (PWA, Apple touch icon). Same shapes as app/icon.svg. */
export function BrandMark({ size, maskable = false }: { size: number; maskable?: boolean }) {
  const pad = maskable ? size * 0.18 : 0; // maskable icons need a safe zone
  const inner = size - pad * 2;
  return (
    <div style={{ width: size, height: size, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#182F28', borderRadius: maskable ? 0 : size * 0.22 }}>
      <svg width={inner} height={inner} viewBox="0 0 64 64">
        <path d="M6 50 L24 20 L32 32 L41 16 L58 50 Z" fill="#B58A50" />
        <path d="M24 20 L29 28 L26.5 27 L24 30 L21.6 26.6 L19.5 27.8 Z" fill="#FAF9F6" />
        <path d="M41 16 L46.6 25.4 L43.6 24.2 L41.2 27.6 L38.6 24 L36 25 Z" fill="#FAF9F6" />
      </svg>
    </div>
  );
}

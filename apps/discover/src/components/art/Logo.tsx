import Link from 'next/link';

export function LogoMark({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size * 0.62} viewBox="0 0 64 40" aria-hidden="true">
      <path d="M2 38 L22 8 L31 21 L40 6 L62 38 Z" fill="#B58A50" />
      <path d="M22 8 L27.5 16.2 L24.5 15 L22 18 L19.6 14.6 L17.5 15.8 Z" fill="#FAF9F6" />
      <path d="M40 6 L46.2 15.4 L43 14.2 L40.4 17.6 L37.6 14 L35 15 Z" fill="#FAF9F6" />
      <path d="M2 38 L22 8 L31 21 L24 38 Z" fill="#000" opacity=".12" />
    </svg>
  );
}

export function Logo({ light = true }: { light?: boolean }) {
  return (
    <Link href="/" className={`logo ${light ? 'logo-light' : ''}`} aria-label="SnowRealm Commerce 首頁">
      <LogoMark />
      <span className="logo-text">
        <span className="logo-name">SnowRealm</span>
        <span className="logo-sub">Commerce</span>
      </span>
    </Link>
  );
}

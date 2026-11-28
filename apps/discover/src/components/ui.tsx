import {
  Aperture, Battery, Box, Camera, CookingPot, Cpu, Droplet, Dumbbell, Fan, Gamepad2, Gauge, Grid2x2, Headphones,
  CircuitBoard, HardDrive, Keyboard, Laptop, MemoryStick, Monitor, PawPrint, Ruler, Shield, Shirt, Sofa, Sparkles, Tent, Users, Video, Weight, Wifi, Zap,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  laptop: Laptop, cpu: Cpu, gpu: Cpu, sofa: Sofa, headphones: Headphones, camera: Camera, gamepad: Gamepad2, cooking: CookingPot,
  tent: Tent, dumbbell: Dumbbell, sparkles: Sparkles, shirt: Shirt, paw: PawPrint, grid: Grid2x2, monitor: Monitor, battery: Battery,
  weight: Weight, memory: MemoryStick, zap: Zap, ruler: Ruler, fan: Fan, shield: Shield, aperture: Aperture, video: Video, wifi: Wifi,
  keyboard: Keyboard, gauge: Gauge, users: Users, droplet: Droplet, box: Box, circuit: CircuitBoard, harddrive: HardDrive,
};

export function Icon({ name, size = 20, className }: { name: string; size?: number; className?: string }) {
  const C = ICONS[name] ?? Box;
  return <C size={size} className={className} aria-hidden="true" strokeWidth={1.75} />;
}

/** Editorial merchandising tags. These are editor labels, not ratings or reviews. */
export const TAGS: Record<string, { label: string; tone: string }> = {
  editor_pick: { label: '編輯推薦', tone: 'gold' },
  value: { label: '高 CP 值', tone: 'green' },
  new: { label: '新品上市', tone: 'ink' },
  lightweight: { label: '超輕薄', tone: 'sage' },
  student: { label: '學生推薦', tone: 'sage' },
  creator: { label: '創作者推薦', tone: 'gold' },
  business: { label: '商務首選', tone: 'ink' },
};

export function TagBadge({ tag }: { tag: string }) {
  const t = TAGS[tag];
  if (!t) return null;
  return <span className={`tag tag-${t.tone}`}>{t.label}</span>;
}

const MERCHANT_COLORS: Record<string, string> = {
  'mock-mall-a': '#C0392B', 'mock-mall-b': '#D9822B', 'mock-mall-c': '#2F6FB2', 'mock-mall-d': '#2B2B2B', 'mock-mall-e': '#2A8C7A',
};

/** Fictional merchant wordmark (no real platform logos). */
export function MerchantMark({ provider, name }: { provider: string; name: string }) {
  const short = name.replace('合成', '').trim();
  return (
    <span className="merchant" style={{ ['--m' as string]: MERCHANT_COLORS[provider] ?? '#555' }}>
      <span className="merchant-dot" aria-hidden="true" />{short}
    </span>
  );
}

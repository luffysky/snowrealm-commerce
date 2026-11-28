import { ImageResponse } from 'next/og';
import { BrandMark } from './icons/brand.tsx';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(<BrandMark size={180} maskable />, size);
}

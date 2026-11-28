import { isValidElement, type ReactNode } from 'react';

/**
 * Minimal serializer for static SVG drawings built with JSX (intrinsic elements only: no components,
 * hooks or events). Lets a route handler return the art as a file without react-dom/server, which
 * Next does not allow in route handlers.
 */
const KEEP_CAMEL = new Set(['viewBox', 'preserveAspectRatio', 'gradientTransform', 'gradientUnits', 'patternUnits', 'patternTransform', 'stdDeviation', 'textLength', 'lengthAdjust']);
const attrName = (k: string) => (k === 'className' ? 'class' : KEEP_CAMEL.has(k) ? k : k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function svgToString(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return esc(String(node));
  if (Array.isArray(node)) return node.map(svgToString).join('');
  if (!isValidElement(node)) return '';
  const { type } = node;
  const props = (node.props ?? {}) as Record<string, unknown>;
  if (typeof type === 'function') return svgToString((type as (p: unknown) => ReactNode)(props)); // plain function components only
  if (typeof type !== 'string') return svgToString(props.children as ReactNode); // fragments
  let attrs = '';
  for (const [k, v] of Object.entries(props)) {
    if (k === 'children' || k === 'key' || v === undefined || v === null || v === false || typeof v === 'function' || typeof v === 'object') continue;
    attrs += ` ${attrName(k)}="${esc(String(v))}"`;
  }
  const inner = svgToString(props.children as ReactNode);
  return inner ? `<${type}${attrs}>${inner}</${type}>` : `<${type}${attrs}/>`;
}

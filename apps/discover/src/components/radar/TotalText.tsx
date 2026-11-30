import { formatMinor } from '@sr/contracts/money';
import type { Total } from '@sr/product-radar';

/** Total cost: exact, "at least" (shipping unknown) or unknown — never a guessed 0. */
export function TotalText({ t }: { t: Total }) {
  if (t.kind === 'unknown') return <span className="unknown">未知</span>;
  return <>{t.kind === 'at_least' && <span className="tiny">至少 </span>}{formatMinor(t.minor, t.currency)}{t.kind === 'at_least' && <span className="tiny muted">（運費未知）</span>}</>;
}

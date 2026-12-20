import type { AuditEvent } from '../../../../amplify/functions/lib/types';
import { remaining, type Workspace } from './workflow';
export function forecast(w: Pick<Workspace, 'requests' | 'stock'>, events: AuditEvent[], days: number) {
  const groups = new Map<string, { item: string; available: number; open: number; increases: number }>();
  function group(category: unknown, size: unknown) {
    const item = String(category).replaceAll('_', ' ') + ' · ' + size;
    if (!groups.has(item)) groups.set(item, { item, available: 0, open: 0, increases: 0 });
    return groups.get(item)!;
  }
  for (const n of w.requests) group(n.category, n.size).open += remaining(n);
  for (const b of w.stock) if (b.status === 'AVAILABLE') group(b.category, b.size).available += b.qty;
  for (const e of events)
    if (e.action === 'REQUEST' && e.after?.category) {
      group(e.after.category, e.after.size).increases += Math.max(
        0,
        Number(e.after.openQty) - Number(e.before?.openQty ?? 0),
      );
    }
  return [...groups.values()]
    .map((g) => {
      const expected = Math.ceil((g.increases * 7) / Math.max(1, days));
      return { ...g, expected, gap: Math.max(0, g.open + expected - g.available) };
    })
    .sort((a, b) => b.gap - a.gap);
}

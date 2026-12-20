import { distance, blocked, type Workspace } from './workflow';
export type Visit = {
  lat: number;
  lng: number;
  name: string;
  point: boolean;
  requires?: number;
  due?: number;
};
export function visits(w: Workspace, now: number) {
  const out: Visit[] = [];
  for (const a of w.runs
    .filter((a) => a.volunteerId === w.me.userId)
    .sort((a, b) => (a.leaseExpiresAt ?? 'z').localeCompare(b.leaseExpiresAt ?? 'z'))) {
    const p = w.points.find((p) => p.pointId === a.pointId),
      s = w.shelters.find((s) => s.shelterId === a.shelterId);
    if (!p || !s) continue;
    const suffix = ' · ' + a.qty + ' × ' + a.category + ' ' + a.size + ' · ' + a.bundleId.slice(-6);
    if (a.status === 'RETURN_PENDING') {
      out.push({ ...p, point: true, name: 'Return to ' + p.name + suffix });
      continue;
    }
    if (a.status !== 'RESERVED' && a.status !== 'IN_TRANSIT') continue;
    const n = w.requests.find(
      (n) => n.shelterId === a.shelterId && n.category === a.category && n.size === a.size,
    );
    if (blocked(n, now) || (a.leaseExpiresAt && Date.parse(a.leaseExpiresAt) <= now)) continue;
    let requires;
    if (a.status === 'RESERVED') {
      requires = out.length;
      out.push({
        ...p,
        point: true,
        name: 'Collect at ' + p.name + suffix,
        due: Date.parse(a.leaseExpiresAt!),
      });
    }
    out.push({
      ...s,
      point: false,
      name: 'Deliver to ' + s.name + suffix,
      requires,
      due: n?.deadline ? Date.parse(n.deadline) : undefined,
    });
  }
  return out;
}
// Earliest arrival dominates later arrivals for the same subset and last stop.
// The last row represents the start. Travel times are seconds.
export function order(stops: Visit[], matrix: number[][], now: number) {
  const n = stops.length;
  if (n > 10) throw Error('Plan up to ten visits at once.');
  const best = new Map<number, { cost: number; indices: number[] }>();
  best.set(n, { cost: 0, indices: [] });
  for (let mask = 0; mask < 1 << n; mask++)
    for (let last = 0; last <= n; last++) {
      const state = best.get(mask * 16 + last);
      if (!state) continue;
      stops.forEach((s, i) => {
        if (mask & (1 << i) || (s.requires !== undefined && !(mask & (1 << s.requires)))) return;
        const leg = matrix[last]?.[i];
        if (!Number.isFinite(leg) || leg < 0) return;
        const cost = state.cost + leg;
        if (s.due !== undefined && now + cost * 1000 >= s.due) return;
        const k = (mask | (1 << i)) * 16 + i;
        if ((best.get(k)?.cost ?? Infinity) > cost)
          best.set(k, { cost, indices: [...state.indices, i] });
      });
    }
  const solution = [...best.values()]
    .filter((x) => x.indices.length === n)
    .sort((a, b) => a.cost - b.cost)[0];
  if (!solution)
    throw Error('No feasible order meets every deadline. Check reservations or redirect a stop.');
  return solution;
}
export async function plan(
  stops: Visit[],
  origin: { lat: number; lng: number },
  now: number,
  endpoint?: string,
) {
  const locations = [...stops, origin];
  const coords = (sites: typeof locations) => sites.map((p) => p.lng + ',' + p.lat).join(';');
  const base = endpoint?.replace(/\/$/, '');
  async function get(path: string) {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw Error('Road routing unavailable. Try the local estimate.');
    return response.json();
  }
  const matrix = base
    ? (await get('/table/v1/driving/' + coords(locations) + '?annotations=duration')).durations
    : locations.map((a) => locations.map((b) => distance(a, b) * 144));
  if (!matrix) throw Error('No driving times available.');
  const { indices, cost } = order(stops, matrix, now);
  const pins = indices.map((i) => stops[i]);
  let geometry: [number, number][] | undefined;
  if (base) {
    const path = await get(
      '/route/v1/driving/' + coords([origin, ...pins]) + '?geometries=geojson&overview=full',
    );
    geometry = path.routes?.[0]?.geometry?.coordinates.map(([x, y]: number[]) => [y, x]);
    if (!geometry) throw Error('No road route available.');
  }
  return { pins, geometry, minutes: Math.ceil(cost / 60) };
}

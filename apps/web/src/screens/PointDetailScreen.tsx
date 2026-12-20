import { useState, useEffect } from 'react';
import { apiClient, type BundleItem, type CollectionPointSummary } from '../api/client';
import { Directions, Title } from './common';
import { pretty, CATEGORIES, SIZES } from './workflow';
export function PointDetailScreen({
  point,
  back,
  find,
}: {
  point: CollectionPointSummary;
  back: () => void;
  find: (s: string) => void;
}) {
  const [bundles, set] = useState<BundleItem[]>([]),
    [error, fail] = useState(''),
    [cat, c] = useState(''),
    [size, z] = useState('');
  useEffect(() => {
    let stop = false;
    async function load() {
      try {
        const res = await apiClient.listBundles(point.pointId);
        if (!stop) {
          set(res.bundles);
          fail('');
        }
      } catch {
        if (!stop) fail('Inventory refresh failed. Retrying…');
      }
    }
    void load();
    const id = setInterval(load, 15000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [point.pointId]);
  const filtered = bundles.filter(
    (b) => b.status === 'AVAILABLE' && (!cat || cat === b.category) && (!size || size === b.size),
  );
  return (
    <>
      <button className="btn" onClick={back}>
        ← Overview
      </button>
      <Title title={point.name} sub={point.address + ' · ' + point.hours} />
      <div className="filters-bar">
        <Directions site={point} />
        <select className="btn" aria-label="Category" value={cat} onChange={(e) => c(e.target.value)}>
          <option value="">All categories</option>
          {CATEGORIES.map((k) => (
            <option key={k} value={k}>
              {pretty(k)}
            </option>
          ))}
        </select>
        <select className="btn" aria-label="Size" value={size} onChange={(e) => z(e.target.value)}>
          <option value="">All sizes</option>
          {SIZES.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="grid-2">
        {filtered.map((b) => (
          <article key={b.bundleId} className="card">
            <h3>
              {b.qty} × {pretty(b.category)} · {b.size}
            </h3>
            <p>
              {b.condition} · {b.bundleId}
            </p>
            <button className="btn btn-primary" onClick={() => find(b.bundleId)}>
              Find matching requests
            </button>
          </article>
        ))}
      </div>
      {!filtered.length && <p>No available bundles in this selection.</p>}
    </>
  );
}

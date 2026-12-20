import { useState, lazy, Suspense } from 'react';
const StreetMap = lazy(() => import('./StreetMap'));
import type { CollectionPointSummary, ShelterNeedItem, ShelterSummary } from '../api/client';

interface LiveMapViewProps {
  points: CollectionPointSummary[];
  shelters: ShelterSummary[];
  needs: ShelterNeedItem[];
  onSelectPoint: (pointId: string) => void;
  onSelectShelter: (shelterId: string) => void;
}

type SelectedMarker =
  | { type: 'point'; item: CollectionPointSummary }
  | { type: 'shelter'; item: ShelterSummary; openQty: number };

export function LiveMapView({
  points,
  shelters,
  needs,
  onSelectPoint,
  onSelectShelter,
}: LiveMapViewProps) {
  const [streets, toggle] = useState(false);
  const [selected, setSelected] = useState<SelectedMarker | null>(null);

  const allCoords = [
    ...points.map((p) => ({ lat: p.lat, lng: p.lng })),
    ...shelters.map((s) => ({ lat: s.lat, lng: s.lng })),
  ];

  const minLat = allCoords.length ? Math.min(...allCoords.map((c) => c.lat)) - 0.01 : 0;
  const maxLat = allCoords.length ? Math.max(...allCoords.map((c) => c.lat)) + 0.01 : 1;
  const minLng = allCoords.length ? Math.min(...allCoords.map((c) => c.lng)) - 0.01 : 0;
  const maxLng = allCoords.length ? Math.max(...allCoords.map((c) => c.lng)) + 0.01 : 1;

  const project = (lat: number, lng: number) => {
    const x = ((lng - minLng) / Math.max(0.0001, maxLng - minLng)) * 84 + 8;
    const y = (1 - (lat - minLat) / Math.max(0.0001, maxLat - minLat)) * 78 + 11;
    return { x, y };
  };

  return (
    <div className="card" style={{ marginBottom: '1.25rem' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.5rem',
          marginBottom: '0.75rem',
        }}
      >
        <h2 style={{ margin: 0 }}>Nearby sites · relative positions</h2>
        <div style={{ display: 'flex', gap: '1rem', fontSize: '0.85rem', flexWrap: 'wrap' }}>
          <span>🟦 Warehouse ({points.length})</span>
          <span>🟥 Shelter ({shelters.length})</span>
        </div>
      </div>

      <button className="btn" onClick={() => toggle(!streets)}>
        {streets ? 'Show relative positions' : 'Load street map · external tiles'}
      </button>
      {streets ? (
        <Suspense fallback="Loading map">
          <StreetMap
            pins={[
              ...points.map((p) => ({ ...p, point: true, select: () => onSelectPoint(p.pointId) })),
              ...shelters.map((s) => ({
                ...s,
                point: false,
                select: () => onSelectShelter(s.shelterId),
              })),
            ]}
          />
        </Suspense>
      ) : (
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: '320px',
            background: 'linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%)',
            borderRadius: '8px',
            border: '1px solid #bae6fd',
            overflow: 'hidden',
          }}
        >
          {/* Relative positions only. Open directions for street-level navigation. */}
          {points.map((p) => {
            const { x, y } = project(p.lat, p.lng);
            return (
              <button
                key={p.pointId}
                type="button"
                onClick={() => setSelected({ type: 'point', item: p })}
                title={`${p.name} (${p.availableCount} available)`}
                style={{
                  position: 'absolute',
                  left: `${x}%`,
                  top: `${y}%`,
                  transform: 'translate(-50%, -50%)',
                  background: p.availableCount > 0 ? '#0284c7' : '#64748b',
                  color: '#fff',
                  border: '2px solid #fff',
                  borderRadius: '999px',
                  padding: '0.2rem 0.5rem',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                }}
              >
                📦 {p.availableCount}
              </button>
            );
          })}

          {shelters.map((s) => {
            const { x, y } = project(s.lat, s.lng);
            const openQty = needs
              .filter((n) => n.shelterId === s.shelterId)
              .reduce((sum, n) => sum + n.openQty, 0);
            return (
              <button
                key={s.shelterId}
                type="button"
                onClick={() => setSelected({ type: 'shelter', item: s, openQty })}
                title={`${s.name} (${openQty} needed)`}
                style={{
                  position: 'absolute',
                  left: `${x}%`,
                  top: `${y}%`,
                  transform: 'translate(-50%, -50%)',
                  background: openQty > 0 ? '#dc2626' : '#16a34a',
                  color: '#fff',
                  border: '2px solid #fff',
                  borderRadius: '999px',
                  padding: '0.2rem 0.5rem',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                }}
              >
                🏠 {openQty}
              </button>
            );
          })}
        </div>
      )}

      {!streets && selected && (
        <div
          className="banner banner-info"
          style={{
            marginTop: '0.75rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
          }}
        >
          <div>
            <strong>{selected.item.name}</strong> ({selected.type === 'point' ? 'Warehouse' : 'Shelter'})
            · {selected.item.address} ·{' '}
            {selected.type === 'point'
              ? `Status: ${selected.item.availableCount} bundle(s) available`
              : `Status: ${selected.openQty} item(s) needed`}
          </div>
          <a
            className="btn"
            target="_blank"
            rel="noreferrer"
            href={
              'https://www.google.com/maps/dir/?api=1&destination=' +
              selected.item.lat +
              ',' +
              selected.item.lng
            }
          >
            Directions
          </a>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              selected.type === 'point'
                ? onSelectPoint(selected.item.pointId)
                : onSelectShelter(selected.item.shelterId)
            }
          >
            Open details →
          </button>
        </div>
      )}
    </div>
  );
}

import { useState } from 'react';
import type { CollectionPointSummary, ShelterNeedItem, ShelterSummary } from '../api/client';
import { VOLUNTEER_ROSTER } from '../data/volunteers';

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
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
        <h2 style={{ margin: 0 }}>Live Locations Map</h2>
        <div style={{ display: 'flex', gap: '1rem', fontSize: '0.85rem', flexWrap: 'wrap' }}>
          <span>🟦 Warehouse ({points.length})</span>
          <span>🟥 Shelter ({shelters.length})</span>
          <span>🟢 Volunteer ({VOLUNTEER_ROSTER.filter((v) => v.available).length} avail)</span>
        </div>
      </div>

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
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ width: '100%', height: '100%', position: 'absolute', inset: 0 }}>
          <rect width="100" height="100" fill="#f1f5f9" />
          {/* Park / Green Zones */}
          <ellipse cx="22" cy="28" rx="14" ry="10" fill="#dcfce7" opacity="0.85" />
          <ellipse cx="78" cy="72" rx="16" ry="11" fill="#dcfce7" opacity="0.85" />
          {/* River / Waterway */}
          <path d="M 0 65 Q 30 55, 55 68 T 100 58" fill="none" stroke="#bae6fd" strokeWidth="4.5" strokeLinecap="round" />
          {/* Major Arterial Roads */}
          <path d="M 0 32 L 100 32 M 0 78 L 100 78 M 28 0 L 28 100 M 68 0 L 68 100" stroke="#ffffff" strokeWidth="2.4" />
          <path d="M 0 32 L 100 32 M 0 78 L 100 78 M 28 0 L 28 100 M 68 0 L 68 100" stroke="#cbd5e1" strokeWidth="0.5" strokeDasharray="2 2" />
          {/* Secondary Streets */}
          <path d="M 10 15 L 90 85 M 15 88 L 88 12" stroke="#e2e8f0" strokeWidth="1.2" />
          {/* Compass */}
          <text x="94" y="10" fontSize="4.5" fontWeight="bold" fill="#475569" textAnchor="middle">N</text>
          <circle cx="94" cy="13.5" r="2.5" fill="none" stroke="#64748b" strokeWidth="0.5" />
        </svg>

        {VOLUNTEER_ROSTER.map((v) => {
          const { x, y } = project(v.lat, v.lng);
          return (
            <span
              key={v.id}
              title={`${v.name} (${v.area}) - ${v.available ? 'Available' : 'Busy'}`}
              style={{
                position: 'absolute',
                left: `${Math.min(92, Math.max(8, x))}%`,
                top: `${Math.min(90, Math.max(10, y))}%`,
                transform: 'translate(-50%, -50%)',
                background: v.available ? '#16a34a' : '#64748b',
                color: '#fff',
                border: '1.5px solid #fff',
                borderRadius: '999px',
                padding: '0.1rem 0.35rem',
                fontSize: '0.68rem',
                fontWeight: 700,
                boxShadow: '0 1px 4px rgba(0,0,0,0.2)',
                pointerEvents: 'none',
              }}
            >
              🚗 {v.name.split(' ')[0]}
            </span>
          );
        })}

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

      {selected && (
        <div
          className="banner banner-info"
          style={{ marginTop: '0.75rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}
        >
          <div>
            <strong>{selected.item.name}</strong> ({selected.type === 'point' ? 'Warehouse' : 'Shelter'}) ·{' '}
            {selected.item.address} ·{' '}
            {selected.type === 'point'
              ? `Status: ${selected.item.availableCount} bundle(s) available`
              : `Status: ${selected.openQty} item(s) needed`}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              selected.type === 'point'
                ? onSelectPoint(selected.item.pointId)
                : onSelectShelter(selected.item.shelterId)
            }
          >
            Open Details →
          </button>
        </div>
      )}
    </div>
  );
}

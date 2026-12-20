import { useState } from 'react';
import type { CollectionPointSummary, ShelterNeedItem, ShelterSummary } from '../api/client';
import { LiveMapView } from '../components/LiveMapView';
import { UrgencyBadge } from '../components/NeedConflictDialog';

interface HomeScreenProps {
  points: CollectionPointSummary[];
  needs: ShelterNeedItem[];
  shelters: ShelterSummary[];
  loading: boolean;
  onSelectPoint: (pointId: string) => void;
  onSelectShelter: (shelterId: string) => void;
  onRefresh: () => void;
}

export function HomeScreen({
  points,
  needs,
  shelters,
  loading,
  onSelectPoint,
  onSelectShelter,
  onRefresh,
}: HomeScreenProps) {
  const [viewMode, setViewMode] = useState<'list' | 'locations'>('list');

  const totalBundles = points.reduce((sum, p) => sum + p.availableCount, 0);
  const totalNeededItems = needs.reduce((sum, n) => sum + n.openQty, 0);

  return (
    <section aria-labelledby="main-heading">
      <div className="page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1}>
            Live Donation Stock &amp; Shelter Needs
          </h1>
          <p className="subtitle">
            {totalBundles} available bundles across {points.length} collection points ·{' '}
            {totalNeededItems} open items needed across {shelters.length} shelters
          </p>
        </div>
        <div className="btn-group">
          <button
            type="button"
            className="btn"
            aria-pressed={viewMode === 'list'}
            onClick={() => setViewMode('list')}
          >
            List view
          </button>
          <button
            type="button"
            className="btn"
            aria-pressed={viewMode === 'locations'}
            onClick={() => setViewMode('locations')}
          >
            Map & locations
          </button>
          <button type="button" className="btn" onClick={onRefresh} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {viewMode === 'locations' ? (
        <LiveMapView
          points={points}
          shelters={shelters}
          needs={needs}
          onSelectPoint={onSelectPoint}
          onSelectShelter={onSelectShelter}
        />
      ) : null}
      {viewMode === 'locations' ? (
        <div className="grid-2" style={{ marginBottom: '1.5rem' }}>
          {points.map((point) => (
            <article key={point.pointId} className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                <h2>{point.name}</h2>
                <span className="badge badge-ok">{point.availableCount} available</span>
              </div>
              <p className="subtitle">{point.address}</p>
              <div className="meta-row">
                <span>Hours: {point.hours}</span>
                <span>
                  Coords: {point.lat.toFixed(3)}, {point.lng.toFixed(3)}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onSelectPoint(point.pointId)}
              >
                Inspect bundles
              </button>
            </article>
          ))}
          {shelters.map((shelter) => {
            const shelterNeeds = needs.filter((n) => n.shelterId === shelter.shelterId);
            return (
              <article key={shelter.shelterId} className="card">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <h2>{shelter.name}</h2>
                  <span className="badge badge-warn">{shelterNeeds.length} open needs</span>
                </div>
                <p className="subtitle">{shelter.address}</p>
                <div className="meta-row">
                  <span>Hours: {shelter.hours}</span>
                  <span>
                    Coords: {shelter.lat.toFixed(3)}, {shelter.lng.toFixed(3)}
                  </span>
                </div>
                <button type="button" className="btn" onClick={() => onSelectShelter(shelter.shelterId)}>
                  View shelter needs
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="grid-2">
          <div>
            <h2>Collection Points</h2>
            {points.length === 0 ? (
              <div className="card">
                <p className="subtitle">No collection points seeded yet.</p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {points.map((point) => (
                  <article key={point.pointId} className="card">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                        alignItems: 'center',
                      }}
                    >
                      <h3 style={{ margin: 0 }}>{point.name}</h3>
                      <span
                        className={point.availableCount > 0 ? 'badge badge-ok' : 'badge badge-neutral'}
                      >
                        {point.availableCount} available
                      </span>
                    </div>
                    <div className="meta-row">
                      <span>{point.address}</span>
                      <span>Hours: {point.hours}</span>
                      <span>Lease: {point.leaseMinutes}m</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onSelectPoint(point.pointId)}
                    >
                      Inspect bundles
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>

          <div>
            <h2>Open Shelter Needs (by Urgency)</h2>
            {needs.length === 0 ? (
              <div className="card">
                <p className="subtitle">No open shelter needs right now.</p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {needs.map((need) => (
                  <article key={`${need.shelterId}-${need.category}-${need.size}`} className="card">
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                        alignItems: 'center',
                      }}
                    >
                      <h3 style={{ margin: 0 }}>{need.shelterName}</h3>
                      <UrgencyBadge urgency={need.urgency} />
                    </div>
                    <div className="meta-row">
                      <span>
                        Needs <strong>{need.openQty}</strong> × {need.category} ({need.size})
                      </span>
                      <span>{need.reservedQty ?? 0} committed</span>
                      <span>Updated {new Date(need.updatedAt).toLocaleTimeString()}</span>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => onSelectShelter(need.shelterId)}
                    >
                      Shelter details
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

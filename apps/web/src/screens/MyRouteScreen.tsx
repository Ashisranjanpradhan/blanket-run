import { useCallback, useEffect, useState } from 'react';
import {
  apiClient,
  type ClaimSummary,
  type RouteStopView,
  type RouteView,
  type ShelterNeedItem,
} from '../api/client';
import { NeedConflictDialog, StatusBadge } from '../components/NeedConflictDialog';
import { getAssignedDeliveries } from '../data/volunteers';

interface MyRouteScreenProps {
  signedIn: boolean;
  needs: ShelterNeedItem[];
  onRequireSignIn: () => void;
  onNotify: (text: string, tone?: 'info' | 'warn' | 'danger') => void;
  onDataChanged: () => void;
}

interface PendingConflict {
  routeId: string;
  stop: RouteStopView;
  warning: string;
  currentOpenQty?: number;
}

export function MyRouteScreen({
  signedIn,
  needs,
  onRequireSignIn,
  onNotify,
  onDataChanged,
}: MyRouteScreenProps) {
  const [route, setRoute] = useState<RouteView | null>(null);
  const [claims, setClaims] = useState<ClaimSummary[]>([]);
  const [selectedShelterByBundle, setSelectedShelterByBundle] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [conflict, setConflict] = useState<PendingConflict | null>(null);

  const loadRoute = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    try {
      const res = await apiClient.getMyRoute();
      setRoute(res.route);
      setClaims(res.claims);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load your route', 'danger');
    } finally {
      setLoading(false);
    }
  }, [signedIn, onNotify]);

  useEffect(() => {
    void loadRoute();
  }, [loadRoute]);

  if (!signedIn) {
    return (
      <section aria-labelledby="main-heading">
        <h1 id="main-heading" tabIndex={-1}>
          My Route &amp; Claims
        </h1>
        <div className="card">
          <p>Sign in with your volunteer email to claim bundles, extend leases, and manage routes.</p>
          <button type="button" className="btn btn-primary" onClick={onRequireSignIn}>
            Sign in
          </button>
        </div>
      </section>
    );
  }

  const handleRelease = async (claim: ClaimSummary) => {
    setBusyKey(claim.bundleId);
    try {
      await apiClient.releaseClaim(claim.bundleId, claim.pointId);
      onNotify(`Released bundle ${claim.bundleId}.`, 'info');
      await loadRoute();
      onDataChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Release failed', 'danger');
    } finally {
      setBusyKey(null);
    }
  };

  const handleExtend = async (claim: ClaimSummary) => {
    setBusyKey(claim.bundleId);
    try {
      const res = await apiClient.extendLease(claim.bundleId, claim.pointId);
      onNotify(`Extended lease until ${new Date(res.leaseExpiresAt).toLocaleTimeString()}.`, 'info');
      await loadRoute();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Extend failed', 'danger');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateRoute = async () => {
    const stops = claims
      .map((claim) => {
        const matchingNeeds = needs.filter(
          (n) => n.category === claim.category && n.size === claim.size,
        );
        const chosenShelterId =
          selectedShelterByBundle[claim.bundleId] ?? matchingNeeds[0]?.shelterId;
        if (!chosenShelterId) return null;
        return {
          bundleId: claim.bundleId,
          pointId: claim.pointId,
          shelterId: chosenShelterId,
          category: claim.category,
          size: claim.size,
        };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);

    if (stops.length === 0) {
      onNotify('Select a matching shelter need for at least one claimed bundle first.', 'warn');
      return;
    }

    setBusyKey('create-route');
    try {
      const res = await apiClient.createRoute(stops);
      setRoute(res.route);
      onNotify(`Route ${res.route.routeId} created with ${res.route.stops.length} stop(s).`, 'info');
      await loadRoute();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create route', 'danger');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeliver = async (
    stop: RouteStopView,
    action: 'deliver' | 'deliver_anyway' | 'reroute' = 'deliver',
  ) => {
    if (!route) return;
    setBusyKey(stop.stopId);
    try {
      const res = await apiClient.deliverStop(route.routeId, stop.stopId, action);
      if (res.status === 'NEED_CHANGED') {
        setConflict({
          routeId: route.routeId,
          stop,
          warning: res.warning ?? 'The shelter need changed since you built this route.',
          currentOpenQty: res.currentOpenQty,
        });
        return;
      }

      if (res.status === 'DELIVERED') {
        onNotify(`Delivered ${stop.qty} × ${stop.category} to ${stop.shelterName}.`, 'info');
      } else {
        onNotify(res.warning ?? `Stop updated: ${res.status}`, 'warn');
      }
      await loadRoute();
      onDataChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delivery failed', 'danger');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section aria-labelledby="main-heading">
      <div className="page-header">
        <div>
          <h1 id="main-heading" tabIndex={-1}>
            My Route &amp; Active Claims
          </h1>
          <p className="subtitle">
            {claims.length} active claim(s) ·{' '}
            {route ? `Route ${route.routeId} (${route.status})` : 'No active route yet'}
          </p>
        </div>
        <button type="button" className="btn" onClick={() => void loadRoute()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh route'}
        </button>
      </div>

      {(() => {
        const assignments = getAssignedDeliveries();
        const deliveredStops = route?.stops.filter((s) => s.status === 'DELIVERED').length ?? 0;
        const pendingStops = route?.stops.filter((s) => s.status === 'PENDING').length ?? 0;
        const maxVal = Math.max(1, claims.length, pendingStops, deliveredStops);
        return (
          <>
            <div className="card" style={{ marginBottom: '1rem' }}>
              <h2 style={{ margin: '0 0 0.6rem' }}>Volunteer Activity Summary</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {[
                  { label: 'Active Claims', count: claims.length, color: '#0284c7' },
                  { label: 'Pending Stops', count: pendingStops, color: '#d97706' },
                  { label: 'Delivered Stops', count: deliveredStops, color: '#16a34a' },
                ].map((bar) => (
                  <div key={bar.label}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                      <span>{bar.label}</span>
                      <strong>{bar.count}</strong>
                    </div>
                    <div style={{ width: '100%', height: '9px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${bar.count === 0 ? 0 : Math.max(6, Math.round((bar.count / maxVal) * 100))}%`,
                          height: '100%',
                          background: bar.color,
                          borderRadius: '999px',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {assignments.length > 0 && (
              <div className="card" style={{ marginBottom: '1rem', borderLeft: '4px solid #0284c7' }}>
                <h2 style={{ margin: '0 0 0.5rem' }}>Assigned Delivery Instructions</h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {assignments.map((a) => (
                    <div key={a.bundleId} style={{ padding: '0.5rem', background: '#f8fafc', borderRadius: '6px' }}>
                      <div>
                        <strong>{a.pointName}</strong> · Assigned to <strong>{a.volunteerName}</strong> ({a.bundleId})
                      </div>
                      <div className="subtitle" style={{ marginTop: '0.2rem' }}>{a.instructions}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        );
      })()}

      <div className="grid-2">
        <div>
          <h2>Active Claimed Bundles</h2>
          {claims.length === 0 ? (
            <div className="card">
              <p className="subtitle">
                You have no claimed bundles. Open a collection point to claim a bundle.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {claims.map((claim) => {
                const matchingNeeds = needs.filter(
                  (n) => n.category === claim.category && n.size === claim.size,
                );
                const selectedShelter =
                  selectedShelterByBundle[claim.bundleId] ?? matchingNeeds[0]?.shelterId ?? '';

                return (
                  <article key={claim.bundleId} className="card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>
                        {claim.qty} × {claim.category} ({claim.size})
                      </strong>
                      <StatusBadge status="CLAIMED" />
                    </div>
                    <div className="meta-row">
                      <span>Point: {claim.pointId}</span>
                      <span>Lease until {new Date(claim.leaseExpiresAt).toLocaleTimeString()}</span>
                    </div>

                    <div className="field" style={{ marginTop: '0.5rem' }}>
                      <label htmlFor={`shelter-${claim.bundleId}`}>Target shelter need</label>
                      <select
                        id={`shelter-${claim.bundleId}`}
                        value={selectedShelter}
                        onChange={(e) =>
                          setSelectedShelterByBundle((prev) => ({
                            ...prev,
                            [claim.bundleId]: e.target.value,
                          }))
                        }
                      >
                        {matchingNeeds.length === 0 ? (
                          <option value="">No matching open need</option>
                        ) : (
                          matchingNeeds.map((need) => (
                            <option key={need.shelterId} value={need.shelterId}>
                              {need.shelterName} (needs {need.openQty}, {need.urgency})
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div className="btn-group" style={{ marginTop: '0.75rem' }}>
                      <button
                        type="button"
                        className="btn"
                        disabled={busyKey === claim.bundleId}
                        onClick={() => void handleExtend(claim)}
                      >
                        Extend lease
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={busyKey === claim.bundleId}
                        onClick={() => void handleRelease(claim)}
                      >
                        Release
                      </button>
                    </div>
                  </article>
                );
              })}

              <button
                type="button"
                className="btn btn-primary"
                disabled={busyKey === 'create-route'}
                onClick={() => void handleCreateRoute()}
              >
                {busyKey === 'create-route' ? 'Building route…' : 'Start route from claimed bundles'}
              </button>
            </div>
          )}
        </div>

        <div>
          <h2>Route Stops</h2>
          {!route ? (
            <div className="card">
              <p className="subtitle">
                Claim bundles on the left and click &ldquo;Start route&rdquo; to snapshot shelter need versions.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {route.stops.map((stop, idx) => (
                <article key={stop.stopId} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>
                      Stop {idx + 1}: {stop.shelterName}
                    </strong>
                    <StatusBadge status={stop.status} />
                  </div>
                  <div className="meta-row">
                    <span>
                      {stop.qty} × {stop.category} ({stop.size})
                    </span>
                    <span>Snapshot need v{stop.expectedNeedVersion}</span>
                  </div>

                  {(stop.liveWarning || stop.warning) && (
                    <div role="alert" className="banner banner-warn" style={{ marginTop: '0.6rem', marginBottom: '0.6rem' }}>
                      {stop.liveWarning ?? stop.warning}
                    </div>
                  )}

                  {stop.status === 'PENDING' && (
                    <div className="btn-group" style={{ marginTop: '0.6rem' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busyKey === stop.stopId}
                        onClick={() => void handleDeliver(stop, 'deliver')}
                      >
                        {busyKey === stop.stopId ? 'Checking…' : 'Mark delivered'}
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      </div>

      <NeedConflictDialog
        open={Boolean(conflict)}
        warning={conflict?.warning ?? ''}
        currentOpenQty={conflict?.currentOpenQty}
        bundleQty={conflict?.stop.qty ?? 0}
        onDeliverAnyway={() => {
          const target = conflict;
          setConflict(null);
          if (target) void handleDeliver(target.stop, 'deliver_anyway');
        }}
        onReroute={() => {
          const target = conflict;
          setConflict(null);
          if (target) void handleDeliver(target.stop, 'reroute');
        }}
        onClose={() => setConflict(null)}
      />
    </section>
  );
}

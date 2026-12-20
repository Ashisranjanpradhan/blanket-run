import { useCallback, useEffect, useState } from 'react';
import {
  apiClient,
  ApiError,
  type BundleItem,
  type CollectionPointSummary,
} from '../api/client';
import { StatusBadge } from '../components/NeedConflictDialog';
import { distanceKm, pickPriorityVolunteer, saveAssignedDelivery } from '../data/volunteers';

import type { UserRole } from '../config';

interface PointDetailScreenProps {
  pointId: string;
  signedIn: boolean;
  userRole: UserRole;
  onBack: () => void;
  onRequireSignIn: () => void;
  onNotify: (text: string, tone?: 'info' | 'warn' | 'danger') => void;
  onClaimChanged: () => void;
}

export function PointDetailScreen({
  pointId,
  signedIn,
  userRole,
  onBack,
  onRequireSignIn,
  onNotify,
  onClaimChanged,
}: PointDetailScreenProps) {
  const [point, setPoint] = useState<CollectionPointSummary | null>(null);
  const [bundles, setBundles] = useState<BundleItem[]>([]);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sizeFilter, setSizeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadBundles = useCallback(async () => {
    try {
      const data = await apiClient.listBundles(
        pointId,
        {
          category: categoryFilter || undefined,
          size: sizeFilter || undefined,
        },
        signedIn,
      );
      setPoint(data.point);
      setBundles(data.bundles);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load bundles');
    } finally {
      setLoading(false);
    }
  }, [pointId, categoryFilter, sizeFilter, signedIn]);

  useEffect(() => {
    setLoading(true);
    void loadBundles();
    const timer = window.setInterval(() => {
      void loadBundles();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadBundles]);

  const handleClaim = async (bundle: BundleItem) => {
    if (!signedIn) {
      onRequireSignIn();
      return;
    }

    const previousBundles = bundles;
    const previousPoint = point;
    setBusyId(bundle.bundleId);

    // Optimistic UI update
    setBundles((prev) =>
      prev.map((b) =>
        b.bundleId === bundle.bundleId
          ? { ...b, status: 'CLAIMED', isClaimedByMe: true, version: b.version + 1 }
          : b,
      ),
    );
    setPoint((prev) =>
      prev ? { ...prev, availableCount: Math.max(0, prev.availableCount - 1) } : prev,
    );

    try {
      const res = await apiClient.claimBundle(bundle.bundleId, bundle.pointId, bundle.version);
      if (point) {
        const assignedVol = pickPriorityVolunteer(point.lat, point.lng);
        const dist = distanceKm(point.lat, point.lng, assignedVol.lat, assignedVol.lng);
        saveAssignedDelivery({
          bundleId: bundle.bundleId,
          pointId: point.pointId,
          pointName: point.name,
          volunteerId: assignedVol.id,
          volunteerName: assignedVol.name,
          instructions: `Pick up ${bundle.qty} × ${bundle.category} (${bundle.size}) from ${point.name} (${point.address}). Verify condition (${bundle.condition}) and deliver before lease expires at ${new Date(res.leaseExpiresAt).toLocaleTimeString()}.`,
          assignedAt: new Date().toISOString(),
          status: 'IN_PROGRESS',
        });
        onNotify(
          `Claimed & assigned to ${assignedVol.name} (${assignedVol.area}, ${dist} km away). Lease expires at ${new Date(res.leaseExpiresAt).toLocaleTimeString()}.`,
          'info',
        );
      } else {
        onNotify(
          `Claimed ${bundle.qty} × ${bundle.category} (${bundle.size}). Lease expires at ${new Date(res.leaseExpiresAt).toLocaleTimeString()}.`,
          'info',
        );
      }
      await loadBundles();
      onClaimChanged();
    } catch (err) {
      // Roll back optimistic state
      setBundles(previousBundles);
      setPoint(previousPoint);

      if (err instanceof ApiError && err.status === 409) {
        await loadBundles();
        const remaining = previousBundles.filter(
          (b) => b.bundleId !== bundle.bundleId && b.status === 'AVAILABLE',
        ).length;
        onNotify(
          `Just taken! Bundle ${bundle.bundleId} was claimed by another volunteer (${remaining} alternative available here).`,
          'danger',
        );
      } else {
        onNotify(err instanceof Error ? err.message : 'Claim failed', 'danger');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRelease = async (bundle: BundleItem) => {
    setBusyId(bundle.bundleId);
    try {
      await apiClient.releaseClaim(bundle.bundleId, bundle.pointId);
      onNotify(`Released bundle ${bundle.bundleId} back to available stock.`, 'info');
      await loadBundles();
      onClaimChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Release failed', 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const handleForceRelease = async (bundle: BundleItem) => {
    setBusyId(bundle.bundleId);
    try {
      await apiClient.releaseClaim(
        bundle.bundleId,
        bundle.pointId,
        `Force-released by ${userRole}`,
      );
      onNotify(`Force-released bundle ${bundle.bundleId} back to available stock.`, 'warn');
      await loadBundles();
      onClaimChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Force release failed', 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const handleExtend = async (bundle: BundleItem) => {
    setBusyId(bundle.bundleId);
    try {
      const res = await apiClient.extendLease(bundle.bundleId, bundle.pointId);
      onNotify(
        `Lease extended until ${new Date(res.leaseExpiresAt).toLocaleTimeString()}.`,
        'info',
      );
      await loadBundles();
      onClaimChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Extend failed', 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const grouped = bundles.reduce<Record<string, BundleItem[]>>((acc, item) => {
    const key = `${item.category} · size ${item.size}`;
    acc[key] = acc[key] ?? [];
    acc[key].push(item);
    return acc;
  }, {});

  return (
    <section aria-labelledby="main-heading">
      <div className="page-header">
        <div>
          <button type="button" className="btn" onClick={onBack} style={{ marginBottom: '0.6rem' }}>
            ← Back to overview
          </button>
          <h1 id="main-heading" tabIndex={-1}>
            {point?.name ?? `Collection Point ${pointId}`}
          </h1>
          <p className="subtitle">
            {point ? `${point.address} · Hours: ${point.hours} · ${point.availableCount} available` : 'Loading point…'}
            {' · '}Auto-refreshes every 15s
          </p>
        </div>
        <button type="button" className="btn" onClick={() => void loadBundles()} disabled={loading}>
          Refresh now
        </button>
      </div>

      {errorMsg && (
        <div role="alert" className="banner banner-danger">
          {errorMsg}
        </div>
      )}

      <div className="filters-bar">
        <div className="field">
          <label htmlFor="filter-category">Category</label>
          <select
            id="filter-category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="">All categories</option>
            <option value="blanket">Blanket</option>
            <option value="jacket">Jacket</option>
            <option value="sleeping_bag">Sleeping bag</option>
            <option value="thermal_wear">Thermal wear</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="filter-size">Size</label>
          <select
            id="filter-size"
            value={sizeFilter}
            onChange={(e) => setSizeFilter(e.target.value)}
          >
            <option value="">All sizes</option>
            <option value="S">S</option>
            <option value="M">M</option>
            <option value="L">L</option>
            <option value="XL">XL</option>
            <option value="CHILD">CHILD</option>
            <option value="ONE_SIZE">ONE_SIZE</option>
            <option value="OTHER">OTHER</option>
          </select>
        </div>
      </div>

      {loading ? (
        <p className="subtitle">Loading bundles…</p>
      ) : Object.keys(grouped).length === 0 ? (
        <div className="card">
          <p className="subtitle">No bundles match the selected filters.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {Object.entries(grouped).map(([groupLabel, items]) => (
            <div key={groupLabel}>
              <h2 style={{ textTransform: 'capitalize', marginBottom: '0.6rem' }}>{groupLabel}</h2>
              <div className="grid-2">
                {items.map((bundle) => (
                  <article key={bundle.bundleId} className="card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <strong>
                        {bundle.qty} items ({bundle.condition})
                      </strong>
                      <StatusBadge status={bundle.status} />
                    </div>
                    <div className="meta-row">
                      <span>ID: {bundle.bundleId}</span>
                      <span>v{bundle.version}</span>
                      {bundle.leaseExpiresAt && (
                        <span>Lease until {new Date(bundle.leaseExpiresAt).toLocaleTimeString()}</span>
                      )}
                    </div>
                    <div className="btn-group" style={{ marginTop: '0.75rem' }}>
                      {bundle.status === 'AVAILABLE' && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={busyId === bundle.bundleId}
                          onClick={() => void handleClaim(bundle)}
                        >
                          {busyId === bundle.bundleId ? 'Claiming…' : 'Claim bundle'}
                        </button>
                      )}
                      {bundle.status === 'CLAIMED' && bundle.isClaimedByMe && (
                        <>
                          <button
                            type="button"
                            className="btn"
                            disabled={busyId === bundle.bundleId}
                            onClick={() => void handleExtend(bundle)}
                          >
                            Extend lease
                          </button>
                          <button
                            type="button"
                            className="btn"
                            disabled={busyId === bundle.bundleId}
                            onClick={() => void handleRelease(bundle)}
                          >
                            Release
                          </button>
                        </>
                      )}
                      {bundle.status === 'CLAIMED' && !bundle.isClaimedByMe && (
                        userRole === 'admin' || userRole === 'coordinator' ? (
                          <button
                            type="button"
                            className="btn"
                            disabled={busyId === bundle.bundleId}
                            onClick={() => void handleForceRelease(bundle)}
                          >
                            Force release ({userRole})
                          </button>
                        ) : (
                          <span className="subtitle">Claimed by another volunteer</span>
                        )
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

import { useState } from 'react';
import type { ShelterNeedItem, ShelterSummary } from '../api/client';
import { UrgencyBadge } from '../components/NeedConflictDialog';

interface ShelterDetailScreenProps {
  shelter: ShelterSummary | undefined;
  needs: ShelterNeedItem[];
  signedIn: boolean;
  onBack: () => void;
  onRequireSignIn: () => void;
}

export function ShelterDetailScreen({
  shelter,
  needs,
  signedIn,
  onBack,
  onRequireSignIn,
}: ShelterDetailScreenProps) {
  const [orderQuantities, setOrderQuantities] = useState<Record<string, number>>({});
  const [orderMessage, setOrderMessage] = useState<string | null>(null);

  const adjustQuantity = (key: string, delta: number, maxQty: number) => {
    setOrderQuantities((prev) => {
      const current = prev[key] ?? 0;
      const next = Math.max(0, Math.min(maxQty, current + delta));
      return { ...prev, [key]: next };
    });
    setOrderMessage(null);
  };

  const totalOrdered = Object.values(orderQuantities).reduce((sum, q) => sum + q, 0);
  return (
    <section aria-labelledby="main-heading">
      <div className="page-header">
        <div>
          <button type="button" className="btn" onClick={onBack} style={{ marginBottom: '0.6rem' }}>
            ← Back to overview
          </button>
          <h1 id="main-heading" tabIndex={-1}>
            {shelter?.name ?? 'Shelter Detail'}
          </h1>
          {shelter && (
            <p className="subtitle">
              {shelter.address} · Hours: {shelter.hours}
            </p>
          )}
        </div>
      </div>

      {shelter && (
        <div className="card" style={{ marginBottom: '1.25rem' }}>
          <h2>Volunteer Drop-off Contact</h2>
          {signedIn ? (
            <p style={{ margin: 0 }}>
              <strong>Contact:</strong> {shelter.contact ?? 'Available on shift'}
            </p>
          ) : (
            <div className="btn-group">
              <span className="subtitle">
                Shelter contact details are hidden until you sign in as a volunteer.
              </span>
              <button type="button" className="btn btn-primary" onClick={onRequireSignIn}>
                Sign in to view contact
              </button>
            </div>
          )}
        </div>
      )}

      <div
        tabIndex={0}
        role="region"
        aria-labelledby="shelter-needs-caption"
        className="table-wrapper responsive-table"
      >
        <table>
          <caption id="shelter-needs-caption">Open Shelter Needs</caption>
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">Size</th>
              <th scope="col">Open Qty</th>
              <th scope="col">Order Qty</th>
              <th scope="col">Urgency</th>
              <th scope="col">Version</th>
              <th scope="col">Last Updated</th>
            </tr>
          </thead>
          <tbody>
            {needs.length === 0 ? (
              <tr>
                <td colSpan={7} data-label="Status">
                  All needs at this shelter are currently fulfilled.
                </td>
              </tr>
            ) : (
              needs.map((need) => {
                const needKey = `${need.category}-${need.size}`;
                const orderQty = orderQuantities[needKey] ?? 0;
                return (
                <tr key={needKey}>
                  <th scope="row" style={{ textTransform: 'capitalize' }}>
                    {need.category.replace('_', ' ')}
                  </th>
                  <td data-label="Size">{need.size}</td>
                  <td data-label="Open Qty">{need.openQty}</td>
                  <td data-label="Order Qty">
                    <div className="btn-group" style={{ alignItems: 'center', gap: '0.35rem' }}>
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Decrease ${need.category} ${need.size} order quantity`}
                        disabled={orderQty <= 0}
                        onClick={() => adjustQuantity(needKey, -1, need.openQty)}
                        style={{ padding: '0.2rem 0.55rem', minWidth: '2rem' }}
                      >
                        −
                      </button>
                      <span style={{ minWidth: '1.75rem', textAlign: 'center', fontWeight: 600 }}>
                        {orderQty}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        aria-label={`Increase ${need.category} ${need.size} order quantity`}
                        disabled={orderQty >= need.openQty}
                        onClick={() => adjustQuantity(needKey, 1, need.openQty)}
                        style={{ padding: '0.2rem 0.55rem', minWidth: '2rem' }}
                      >
                        +
                      </button>
                    </div>
                  </td>
                  <td data-label="Urgency">
                    <UrgencyBadge urgency={need.urgency} />
                  </td>
                  <td data-label="Version">v{need.version}</td>
                  <td data-label="Last Updated">{new Date(need.updatedAt).toLocaleString()}</td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {totalOrdered > 0 && (
        <div className="card" style={{ marginTop: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <strong>Fulfillment Order Selected:</strong> {totalOrdered} item(s) across{' '}
            {Object.values(orderQuantities).filter((q) => q > 0).length} need(s).
          </div>
          <div className="btn-group">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setOrderQuantities({});
                setOrderMessage(null);
              }}
            >
              Reset
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                if (!signedIn) {
                  onRequireSignIn();
                  return;
                }
                setOrderMessage(`Order for ${totalOrdered} item(s) queued for fulfillment.`);
              }}
            >
              Confirm Fulfillment Order
            </button>
          </div>
        </div>
      )}
      {orderMessage && (
        <div className="banner banner-info" style={{ marginTop: '0.75rem' }}>
          {orderMessage}
        </div>
      )}
    </section>
  );
}

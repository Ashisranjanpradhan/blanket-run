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
              <th scope="col">Urgency</th>
              <th scope="col">Version</th>
              <th scope="col">Last Updated</th>
            </tr>
          </thead>
          <tbody>
            {needs.length === 0 ? (
              <tr>
                <td colSpan={6} data-label="Status">
                  All needs at this shelter are currently fulfilled.
                </td>
              </tr>
            ) : (
              needs.map((need) => (
                <tr key={`${need.category}-${need.size}`}>
                  <th scope="row" style={{ textTransform: 'capitalize' }}>
                    {need.category.replace('_', ' ')}
                  </th>
                  <td data-label="Size">{need.size}</td>
                  <td data-label="Open Qty">{need.openQty}</td>
                  <td data-label="Urgency">
                    <UrgencyBadge urgency={need.urgency} />
                  </td>
                  <td data-label="Version">v{need.version}</td>
                  <td data-label="Last Updated">{new Date(need.updatedAt).toLocaleString()}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

import { useEffect, useId, useRef } from 'react';
import type { BundleStatus, UrgencyLevel } from '../api/client';

export function StatusBadge({ status }: { status: BundleStatus | 'PENDING' | 'DELIVERED' | 'FLAGGED' }) {
  const cls =
    status === 'AVAILABLE' || status === 'DELIVERED'
      ? 'badge badge-ok'
      : status === 'CLAIMED' || status === 'PENDING'
        ? 'badge badge-warn'
        : 'badge badge-danger';
  return <span className={cls}>{status}</span>;
}

export function UrgencyBadge({ urgency }: { urgency: UrgencyLevel }) {
  const cls =
    urgency === 'CRITICAL'
      ? 'badge badge-danger'
      : urgency === 'HIGH'
        ? 'badge badge-warn'
        : 'badge badge-neutral';
  return <span className={cls}>{urgency}</span>;
}

interface NeedConflictDialogProps {
  open: boolean;
  warning: string;
  currentOpenQty?: number;
  bundleQty: number;
  onDeliverAnyway: () => void;
  onReroute: () => void;
  onClose: () => void;
}

export function NeedConflictDialog({
  open,
  warning,
  currentOpenQty,
  bundleQty,
  onDeliverAnyway,
  onReroute,
  onClose,
}: NeedConflictDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      const value = dialog.returnValue;
      dialog.returnValue = '';
      if (value === 'deliver_anyway') {
        onDeliverAnyway();
        return;
      }
      if (value === 'reroute') {
        onReroute();
        return;
      }
    }
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      aria-labelledby={titleId}
      onClose={handleClose}
    >
      <h1 id={titleId}>Shelter need changed</h1>
      <p>{warning}</p>
      {currentOpenQty !== undefined && (
        <p className="subtitle">
          Current open need: <strong>{currentOpenQty}</strong> items — your bundle carries{' '}
          <strong>{bundleQty}</strong> items.
        </p>
      )}
      <form method="dialog" className="btn-group" style={{ marginTop: '1.25rem', justifyContent: 'flex-end' }}>
        <button type="submit" value="cancel" className="btn" autoFocus>
          Cancel
        </button>
        <button type="submit" value="reroute" className="btn">
          Reroute items to pool
        </button>
        <button type="submit" value="deliver_anyway" className="btn btn-primary">
          Deliver anyway
        </button>
      </form>
    </dialog>
  );
}

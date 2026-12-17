import { useEffect, useId, useRef } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import { isAuthConfigured } from '../config';

interface AuthDialogProps {
  open: boolean;
  onClose: () => void;
  onSignedIn: () => void;
}

function AuthSuccessWatcher({ onSignedIn }: { onSignedIn: () => void }) {
  useEffect(() => {
    onSignedIn();
  }, [onSignedIn]);
  return null;
}

export function AuthDialog({ open, onClose, onSignedIn }: AuthDialogProps) {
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

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
        <h1 id={titleId} style={{ margin: 0 }}>
          Volunteer Sign In
        </h1>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
      {isAuthConfigured ? (
        <Authenticator>
          {() => <AuthSuccessWatcher onSignedIn={onSignedIn} />}
        </Authenticator>
      ) : (
        <div className="banner banner-warn">
          Cognito is not configured yet. Start <code>npx ampx sandbox</code> and set{' '}
          <code>VITE_USER_POOL_ID</code> and <code>VITE_USER_POOL_CLIENT_ID</code> in{' '}
          <code>apps/web/.env</code>.
        </div>
      )}
    </dialog>
  );
}

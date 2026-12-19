export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'warn' | 'danger';
}

interface ToastRegionProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastRegion({ toasts, onDismiss }: ToastRegionProps) {
  return (
    <div role="region" aria-label="Notifications" className="toast-region">
      <div className="visually-hidden" aria-live="polite">
        {toasts[toasts.length - 1]?.text ?? ''}
      </div>
      {toasts.map((toast) => (
        <div key={toast.id} className="toast-card" data-tone={toast.tone}>
          <span>{toast.text}</span>
          <button
            type="button"
            className="btn"
            aria-label="Close notification"
            onClick={() => onDismiss(toast.id)}
          >
            Close
          </button>
        </div>
      ))}
    </div>
  );
}

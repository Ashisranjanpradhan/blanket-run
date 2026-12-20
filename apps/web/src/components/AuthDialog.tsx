import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Authenticator } from '@aws-amplify/ui-react';
import {
  appConfig,
  isAuthConfigured,
  isGoogleAuthEnabled,
  isLocalMode,
  setLocalUser,
} from '../config';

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
  const [tab, setTab] = useState<'signin' | 'signup'>('signin');
  const [step, setStep] = useState<'form' | 'verify'>('form');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [devOtpPreview, setDevOtpPreview] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const finishLocalAuth = (data: {
    userId?: string;
    email?: string;
    groups?: string[];
    token?: string;
  }) => {
    if (!data.userId || !data.email || !data.token) {
      setErrorMsg('Server did not return a signed session token.');
      return;
    }
    setLocalUser({
      userId: data.userId,
      email: data.email,
      groups: data.groups ?? ['volunteer'],
      token: data.token,
    });
    setPassword('');
    setOtpCode('');
    setDevOtpPreview(null);
    setStep('form');
    onSignedIn();
  };

  const signInLocalPreset = async (presetEmail: string, presetPassword: string) => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch(`${appConfig.apiUrl}/_local/auth/signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: presetEmail, password: presetPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        userId?: string;
        email?: string;
        groups?: string[];
        token?: string;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error ?? `Sign-in failed (${res.status})`);
        return;
      }
      finishLocalAuth(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach local auth server');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLocalGoogle = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch(`${appConfig.apiUrl}/_local/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'google.volunteer@local.test' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        userId?: string;
        email?: string;
        groups?: string[];
        token?: string;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Google sign-in failed');
        return;
      }
      finishLocalAuth(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach local auth server');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLocalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      if (step === 'verify') {
        const res = await fetch(`${appConfig.apiUrl}/_local/auth/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, code: otpCode }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          userId?: string;
          email?: string;
          groups?: string[];
          token?: string;
          error?: string;
        };
        if (!res.ok) {
          setErrorMsg(data.error ?? `Verification failed (${res.status})`);
          return;
        }
        finishLocalAuth(data);
        return;
      }

      const endpoint = tab === 'signup' ? '/_local/auth/signup' : '/_local/auth/signin';
      const res = await fetch(`${appConfig.apiUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        userId?: string;
        email?: string;
        groups?: string[];
        token?: string;
        verificationRequired?: boolean;
        devOtpPreview?: string;
        error?: string;
      };
      if (data.verificationRequired && (res.status === 201 || res.status === 403)) {
        setDevOtpPreview(data.devOtpPreview ?? null);
        setStep('verify');
        setErrorMsg(res.status === 403 ? (data.error ?? null) : null);
        return;
      }
      if (!res.ok) {
        setErrorMsg(data.error ?? `Authentication failed (${res.status})`);
        return;
      }
      finishLocalAuth(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach local auth server');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch(`${appConfig.apiUrl}/_local/auth/resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        devOtpPreview?: string;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Could not resend code');
        return;
      }
      setDevOtpPreview(data.devOtpPreview ?? null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach local auth server');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        setErrorMsg(null);
        setStep('form');
        onClose();
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
        <h1 id={titleId} style={{ margin: 0 }}>
          {isLocalMode && step === 'verify'
            ? 'Verify Email Code'
            : isLocalMode && tab === 'signup'
              ? 'Create Volunteer Account'
              : 'Volunteer Sign In'}
        </h1>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
      {isLocalMode ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {step === 'form' && (
            <div role="tablist" aria-label="Authentication mode" className="btn-group">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'signin'}
                className={`btn${tab === 'signin' ? ' btn-primary' : ''}`}
                onClick={() => {
                  setTab('signin');
                  setErrorMsg(null);
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'signup'}
                className={`btn${tab === 'signup' ? ' btn-primary' : ''}`}
                onClick={() => {
                  setTab('signup');
                  setErrorMsg(null);
                }}
              >
                Create Account
              </button>
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="banner banner-danger" style={{ margin: 0 }}>
              {errorMsg}
            </div>
          )}

          {step === 'verify' ? (
            <form onSubmit={(e) => void handleLocalSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              <p className="subtitle" style={{ margin: 0 }}>
                Enter the 6-digit verification code sent to <strong>{email}</strong> (mirrors Cognito&apos;s free email OTP).
              </p>
              {devOtpPreview && (
                <div className="banner banner-info" style={{ margin: 0 }}>
                  Local dev code preview: <strong>{devOtpPreview}</strong> (also logged in the API terminal)
                </div>
              )}
              <div className="field">
                <label htmlFor="local-otp-code">6-digit code</label>
                <input
                  id="local-otp-code"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  placeholder="123456"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <div className="btn-group">
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Verifying…' : 'Verify & Sign In'}
                </button>
                <button type="button" className="btn" disabled={submitting} onClick={() => void handleResendOtp()}>
                  Resend code
                </button>
                <button type="button" className="btn" onClick={() => setStep('form')}>
                  Back
                </button>
              </div>
            </form>
          ) : (
            <>
              <form onSubmit={(e) => void handleLocalSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                <div className="field">
                  <label htmlFor="local-auth-email">Email</label>
                  <input
                    id="local-auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="local-auth-password">Password</label>
                  <input
                    id="local-auth-password"
                    type="password"
                    required
                    minLength={tab === 'signup' ? 8 : 1}
                    autoComplete={tab === 'signup' ? 'new-password' : 'current-password'}
                    placeholder={tab === 'signup' ? 'At least 8 characters' : 'Enter password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting
                    ? 'Please wait…'
                    : tab === 'signup'
                      ? 'Create Account (Free OTP Verification)'
                      : 'Sign In'}
                </button>
              </form>

              <button
                type="button"
                className="btn"
                disabled={submitting}
                onClick={() => void handleLocalGoogle()}
              >
                Continue with Google (local demo)
              </button>

              <hr style={{ border: 0, borderTop: '1px solid #e2e8f0', width: '100%', margin: '0.1rem 0' }} />

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                <p className="subtitle" style={{ margin: 0, fontSize: '0.85rem' }}>
                  Quick role-based demo accounts (signed server tokens):
                </p>
                <div className="btn-group">
                  <button
                    type="button"
                    className="btn"
                    disabled={submitting}
                    onClick={() => void signInLocalPreset('volunteer1@local.test', 'volunteer123')}
                  >
                    Volunteer 1
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={submitting}
                    onClick={() => void signInLocalPreset('volunteer2@local.test', 'volunteer123')}
                  >
                    Volunteer 2
                  </button>
                  <button type="button" className="btn" disabled={submitting} onClick={()=>void signInLocalPreset('shelter@local.test','shelter123')}>Railway shelter</button>
                  <button
                    type="button"
                    className="btn"
                    disabled={submitting}
                    onClick={() => void signInLocalPreset('coordinator@local.test', 'coordinator123')}
                  >
                    Coordinator
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={submitting}
                    onClick={() => void signInLocalPreset('admin@local.test', 'admin1234')}
                  >
                    Admin
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : isAuthConfigured ? (
        <Authenticator socialProviders={isGoogleAuthEnabled ? ['google'] : []}>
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

import { useCallback, useEffect, useState } from 'react';
import { fetchAuthSession, getCurrentUser, signOut } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import {
  apiClient,
  type CollectionPointSummary,
  type ShelterNeedItem,
  type ShelterSummary,
} from './api/client';
import { AuthDialog } from './components/AuthDialog';
import { LeaseAlarmBanner } from './components/LeaseAlarmBanner';
import { SamChatbot } from './components/SamChatbot';
import { ToastRegion, type ToastMessage } from './components/ToastRegion';
import {
  appConfig,
  clearLocalUser,
  getLocalUser,
  isApiConfigured,
  isAuthConfigured,
  isLocalMode,
  resolveRole,
  type UserRole,
} from './config';
import { CoordinatorScreen } from './screens/CoordinatorScreen';
import { HomeScreen } from './screens/HomeScreen';
import { MyRouteScreen } from './screens/MyRouteScreen';
import { PointDetailScreen } from './screens/PointDetailScreen';
import { ShelterDetailScreen } from './screens/ShelterDetailScreen';

type Screen =
  | { name: 'home' }
  | { name: 'point'; pointId: string }
  | { name: 'shelter'; shelterId: string }
  | { name: 'route' }
  | { name: 'coordinator' };

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const [points, setPoints] = useState<CollectionPointSummary[]>([]);
  const [needs, setNeeds] = useState<ShelterNeedItem[]>([]);
  const [shelters, setShelters] = useState<ShelterSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<UserRole>('volunteer');
  const [authOpen, setAuthOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const signedIn = Boolean(userEmail);

  const notify = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const checkSession = useCallback(async () => {
    if (isLocalMode) {
      const local = getLocalUser();
      setUserEmail(local ? local.email : null);
      setUserRole(local ? resolveRole(local.groups) : 'volunteer');
      return;
    }
    if (!isAuthConfigured) {
      setUserEmail(null);
      setUserRole('volunteer');
      return;
    }
    try {
      const [user, session] = await Promise.all([getCurrentUser(), fetchAuthSession()]);
      const rawGroups = session.tokens?.idToken?.payload['cognito:groups'];
      const groups = Array.isArray(rawGroups) ? rawGroups.map(String) : [];
      setUserEmail(user.signInDetails?.loginId ?? user.username);
      setUserRole(resolveRole(groups));
    } catch {
      setUserEmail(null);
      setUserRole('volunteer');
    }
  }, []);

  const loadOverview = useCallback(async () => {
    if (!isApiConfigured) return;
    setLoading(true);
    try {
      const [pointsData, needsData] = await Promise.all([
        apiClient.listPoints(),
        apiClient.listNeeds(signedIn),
      ]);
      setPoints(pointsData.points);
      setNeeds(needsData.needs);
      setShelters(needsData.shelters);
      setApiError(null);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to reach Blanket Run API');
    } finally {
      setLoading(false);
    }
  }, [signedIn]);

  useEffect(() => {
    void checkSession();
    const unsub = Hub.listen('auth', ({ payload }) => {
      if (payload.event === 'signedIn') {
        void checkSession();
        setAuthOpen(false);
      } else if (payload.event === 'signedOut') {
        setUserEmail(null);
      }
    });
    return () => unsub();
  }, [checkSession]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const titles: Record<Screen['name'], string> = {
      home: 'Home | Blanket Run',
      point: 'Collection Point | Blanket Run',
      shelter: 'Shelter Needs | Blanket Run',
      route: 'My Route | Blanket Run',
      coordinator: 'Coordinator | Blanket Run',
    };
    document.title = titles[screen.name];
  }, [screen]);

  const handleSignOut = async () => {
    if (isLocalMode) {
      clearLocalUser();
    } else {
      await signOut();
    }
    setUserEmail(null);
    setUserRole('volunteer');
    notify('Signed out.', 'info');
  };

  const runLocalAction = async (path: string, body: Record<string, unknown>, label: string) => {
    try {
      const res = await fetch(`${appConfig.apiUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) throw new Error(String(data.error ?? `Action failed (${res.status})`));
      notify(`${label}${data.expiredCount !== undefined ? ` (expired: ${data.expiredCount})` : ''}`, 'info');
      await loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Local action failed', 'danger');
    }
  };

  return (
    <>
      <a href="#main-heading" className="visually-hidden skip-link">
        Skip to main content
      </a>

      <header className="app-header">
        <div className="header-inner">
          <button
            type="button"
            className="brand-btn"
            onClick={() => setScreen({ name: 'home' })}
          >
            Blanket Run
          </button>

          <nav aria-label="Primary" className="primary-nav">
            <button
              type="button"
              className="nav-btn"
              aria-current={screen.name === 'home' ? 'page' : undefined}
              onClick={() => setScreen({ name: 'home' })}
            >
              Overview
            </button>
            <button
              type="button"
              className="nav-btn"
              aria-current={screen.name === 'route' ? 'page' : undefined}
              onClick={() => setScreen({ name: 'route' })}
            >
              My Route
            </button>
            <button
              type="button"
              className="nav-btn"
              aria-current={screen.name === 'coordinator' ? 'page' : undefined}
              onClick={() => setScreen({ name: 'coordinator' })}
            >
              Coordinator
            </button>

            {signedIn ? (
              <div className="btn-group">
                <span className={userRole === 'volunteer' ? 'badge badge-ok' : 'badge badge-warn'}>
                  {userRole.toUpperCase()} · {userEmail}
                </span>
                <button type="button" className="btn" onClick={() => void handleSignOut()}>
                  Sign out
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => setAuthOpen(true)}>
                Sign in
              </button>
            )}
          </nav>
        </div>
      </header>

      <main className="main-container">
        {isLocalMode && (
          <div role="region" aria-label="Local testing controls" className="banner banner-info" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', justifyContent: 'space-between' }}>
            <span>
              <strong>Local Testing Mode</strong> (in-memory DynamoDB + real Lambda handlers)
            </span>
            <div className="btn-group">
              <button
                type="button"
                className="btn"
                onClick={() => void runLocalAction('/_local/bump-need', { shelterId: 'sh-railway', category: 'blanket', size: 'ONE_SIZE', openQty: 4 }, 'Bumped Railway blanket need to qty 4 (next version)')}
              >
                Bump Railway Need (4)
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void runLocalAction('/_local/bump-need', { shelterId: 'sh-railway', category: 'blanket', size: 'ONE_SIZE', openQty: 0 }, 'Closed Railway blanket need (qty 0)')}
              >
                Close Railway Need (0)
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void runLocalAction('/_local/expire-leases', { forceExpireAll: true }, 'Ran expireLeases handler')}
              >
                Expire All Leases
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void runLocalAction('/_local/reset', {}, 'Reset & re-seeded local data')}
              >
                Reset Seed Data
              </button>
            </div>
          </div>
        )}

        {!isApiConfigured && (
          <div role="status" className="banner banner-info">
            Backend API not connected yet. Run <code>npx ampx sandbox</code> and copy the outputs into{' '}
            <code>apps/web/.env</code> (see <code>apps/web/.env.example</code>).
          </div>
        )}

        {apiError && (
          <div role="alert" className="banner banner-danger">
            {apiError}
          </div>
        )}

        {screen.name === 'home' && (
          <HomeScreen
            points={points}
            needs={needs}
            shelters={shelters}
            loading={loading}
            onSelectPoint={(pointId) => setScreen({ name: 'point', pointId })}
            onSelectShelter={(shelterId) => setScreen({ name: 'shelter', shelterId })}
            onRefresh={() => void loadOverview()}
          />
        )}

        {screen.name === 'point' && (
          <PointDetailScreen
            pointId={screen.pointId}
            signedIn={signedIn}
            userRole={userRole}
            onBack={() => setScreen({ name: 'home' })}
            onRequireSignIn={() => setAuthOpen(true)}
            onNotify={notify}
            onClaimChanged={() => void loadOverview()}
          />
        )}

        {screen.name === 'shelter' && (
          <ShelterDetailScreen
            shelter={shelters.find((s) => s.shelterId === screen.shelterId)}
            needs={needs.filter((n) => n.shelterId === screen.shelterId)}
            signedIn={signedIn}
            onBack={() => setScreen({ name: 'home' })}
            onRequireSignIn={() => setAuthOpen(true)}
          />
        )}

        {screen.name === 'route' && (
          <MyRouteScreen
            signedIn={signedIn}
            needs={needs}
            onRequireSignIn={() => setAuthOpen(true)}
            onNotify={notify}
            onDataChanged={() => void loadOverview()}
          />
        )}

        {screen.name === 'coordinator' && (
          <CoordinatorScreen
            signedIn={signedIn}
            userRole={userRole}
            points={points}
            needs={needs}
            onRequireSignIn={() => setAuthOpen(true)}
            onNotify={notify}
          />
        )}
      </main>

      <AuthDialog
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSignedIn={() => {
          void checkSession();
          setAuthOpen(false);
        }}
      />

      <ToastRegion toasts={toasts} onDismiss={dismissToast} />
      <LeaseAlarmBanner signedIn={signedIn} onNotify={notify} />
      <SamChatbot points={points} needs={needs} />
    </>
  );
}

export default App;

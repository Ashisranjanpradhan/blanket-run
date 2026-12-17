import { useCallback, useEffect, useState } from 'react';
import { getCurrentUser, signOut } from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import {
  apiClient,
  type CollectionPointSummary,
  type ShelterNeedItem,
  type ShelterSummary,
} from './api/client';
import { AuthDialog } from './components/AuthDialog';
import { ToastRegion, type ToastMessage } from './components/ToastRegion';
import { isApiConfigured, isAuthConfigured } from './config';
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
    if (!isAuthConfigured) {
      setUserEmail(null);
      return;
    }
    try {
      const user = await getCurrentUser();
      setUserEmail(user.signInDetails?.loginId ?? user.username);
    } catch {
      setUserEmail(null);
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
    await signOut();
    setUserEmail(null);
    notify('Signed out.', 'info');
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
                <span className="badge badge-ok">{userEmail}</span>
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
    </>
  );
}

export default App;

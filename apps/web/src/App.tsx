import { lazy, Suspense, useEffect, useState } from 'react';
import * as api from './lib/api';
import { resolveWorkspaceViewportAction } from './lib/viewport';

// Preload Home for returning sessions; defer AuthPage (+ motion) until needed.
const loadHome = () =>
  import('./features/home/Home').then((m) => ({ default: m.Home }));
const loadAuth = () =>
  import('./features/auth/AuthPage').then((m) => ({ default: m.AuthPage }));
const Home = lazy(loadHome);
const AuthPage = lazy(loadAuth);
const DownloadPage = lazy(() => import('./features/download/DownloadPage'));
const Admin = lazy(() =>
  import('./features/admin/Admin').then((m) => ({ default: m.Admin })),
);

const SESSION_EXPIRED = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
const RENEW_INTERVAL_MS = 60_000;

function WorkspaceBootScreen() {
  return (
    <div
      role="status"
      aria-label="Đang mở không gian trò chuyện"
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        background: '#faf7f0',
        color: '#6f5846',
        fontFamily: "'Be Vietnam Pro', system-ui, sans-serif",
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '12px',
        }}
      >
        <span
          aria-hidden="true"
          style={{
            width: '46px',
            height: '46px',
            borderRadius: '14px',
            background: '#b75020',
            color: '#fffdf9',
            display: 'grid',
            placeItems: 'center',
            fontSize: '22px',
            fontWeight: 800,
            boxShadow: '0 8px 20px rgba(183, 80, 32, 0.22)',
          }}
        >
          P
        </span>
        <span style={{ fontSize: '13.5px', fontWeight: 600 }}>
          Đang đồng bộ tin nhắn…
        </span>
      </div>
    </div>
  );
}

export function App() {
  if (/^\/download\/?$/.test(location.pathname)) {
    return (
      <Suspense fallback={<div role="status">Đang mở trang tải ứng dụng…</div>}>
        <DownloadPage />
      </Suspense>
    );
  }
  return <SessionApp />;
}

function SessionApp() {
  const [user, setUser] = useState<api.User>();
  const [booting, setBooting] = useState(true);
  const [expectingSession, setExpectingSession] = useState(() =>
    api.hasSessionHint(),
  );
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [adminOpen, setAdminOpen] = useState(location.pathname === '/admin');
  const adminPreview = location.pathname === '/admin/preview';

  useEffect(() => {
    const syncRoute = () => setAdminOpen(location.pathname === '/admin');
    window.addEventListener('popstate', syncRoute);
    return () => window.removeEventListener('popstate', syncRoute);
  }, []);

  const isWorkspaceShell =
    Boolean(user) && !adminPreview && !(user?.role === 'admin' && adminOpen);

  // Sync --app-h and --app-top only for the fixed-height mobile workspace shell; auth and admin pages scroll naturally.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv || !isWorkspaceShell) {
      document.documentElement.classList.remove('workspace-mobile-lock');
      document.documentElement.style.removeProperty('--app-h');
      document.documentElement.style.removeProperty('--app-top');
      return;
    }
    const syncViewport = () => {
      const action = resolveWorkspaceViewportAction({
        isWorkspaceShell,
        innerWidth: window.innerWidth,
        visualHeight: vv.height,
        offsetTop: vv.offsetTop,
      });
      if (action.mode === 'clear') {
        document.documentElement.classList.remove('workspace-mobile-lock');
        document.documentElement.style.removeProperty('--app-h');
        document.documentElement.style.removeProperty('--app-top');
        return;
      }
      document.documentElement.classList.add('workspace-mobile-lock');
      let effectiveHeightPx = action.heightPx;
      let effectiveTopPx = action.topPx;
      if (action.resetWindowScroll || window.scrollY !== 0) {
        window.scrollTo(0, 0);
        effectiveHeightPx = Math.round(vv.height);
        effectiveTopPx = Math.max(0, Math.round(vv.offsetTop));
      }
      const nextHeight = `${effectiveHeightPx}px`;
      if (
        document.documentElement.style.getPropertyValue('--app-h') !==
        nextHeight
      ) {
        document.documentElement.style.setProperty('--app-h', nextHeight);
      }
      const nextTop = `${effectiveTopPx}px`;
      if (
        document.documentElement.style.getPropertyValue('--app-top') !== nextTop
      ) {
        document.documentElement.style.setProperty('--app-top', nextTop);
      }
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
      document.documentElement.classList.remove('workspace-mobile-lock');
      document.documentElement.style.removeProperty('--app-h');
      document.documentElement.style.removeProperty('--app-top');
    };
  }, [isWorkspaceShell]);

  useEffect(() => {
    async function restore() {
      if (adminPreview) {
        setBooting(false);
        return;
      }
      const hadHint = api.hasSessionHint();
      if (!adminOpen) {
        if (hadHint) void loadHome().catch(() => {});
        else void loadAuth().catch(() => {});
      }
      try {
        const session = await api.refresh();
        if (!adminOpen) {
          void loadHome().catch(() => {});
          api.prefetchInitialConversations();
        }
        setUser(session.user);
      } catch (e) {
        setExpectingSession(false);
        void loadAuth().catch(() => {});
        if (!(e instanceof api.ApiError) || e.status !== 401)
          setError(api.errorMessage(e));
      } finally {
        setBooting(false);
      }
    }
    void restore();
  }, []);

  // Keep the profile fresh and detect an expired session while signed in.
  useEffect(() => {
    if (!user) return;
    let active = true;
    async function renew() {
      try {
        const profile = await api.me();
        if (active) {
          setUser(profile);
          setError('');
        }
      } catch (e) {
        if (!active) return;
        if (e instanceof api.ApiError && e.status === 401) {
          setUser(undefined);
          setExpectingSession(false);
          setNotice(SESSION_EXPIRED);
        } else setError(api.errorMessage(e));
      }
    }
    const interval = window.setInterval(() => {
      void renew();
    }, RENEW_INTERVAL_MS);
    const onFocus = () => {
      void renew();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void renew();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [user?.id]);

  if (adminPreview || (user?.role === 'admin' && adminOpen))
    return (
      <Suspense fallback={<WorkspaceBootScreen />}>
        <Admin
          user={user}
          onBack={() => {
            if (adminPreview) location.assign('/');
            else {
              history.replaceState(null, '', '/');
              setAdminOpen(false);
            }
          }}
        />
      </Suspense>
    );

  if (user)
    return (
      <Suspense fallback={<WorkspaceBootScreen />}>
        <Home
          user={user}
          onAdmin={
            user.role === 'admin'
              ? () => {
                  history.pushState(null, '', '/admin');
                  setAdminOpen(true);
                }
              : undefined
          }
          onUser={setUser}
          onLogout={async () => {
            await api.logout();
            setUser(undefined);
            setExpectingSession(false);
            setError('');
            setNotice('Bạn đã đăng xuất an toàn.');
          }}
          onExpired={() => {
            api.clearSession();
            setUser(undefined);
            setExpectingSession(false);
            setError('');
            setNotice(SESSION_EXPIRED);
          }}
        />
      </Suspense>
    );

  if (booting && expectingSession) {
    return <WorkspaceBootScreen />;
  }

  return (
    <Suspense fallback={<WorkspaceBootScreen />}>
      <AuthPage
        // Remount once the session restore settles so a restore error is shown.
        key={booting ? 'booting' : 'ready'}
        booting={booting}
        initialError={error}
        initialNotice={notice}
        onAuthenticated={(nextUser) => {
          void loadHome().catch(() => {});
          api.prefetchInitialConversations();
          setExpectingSession(true);
          setUser(nextUser);
        }}
      />
    </Suspense>
  );
}

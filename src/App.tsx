import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { InvitePage } from './pages/InvitePage';
import { DashboardPage } from './pages/DashboardPage';
import { SessionWorkspace } from './pages/SessionWorkspace';
import { PairwiseLogo } from './components/Logo';
import { ToastStack, type ToastNotice } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { UserRole } from './lib/types';

type RouteState =
  | { view: 'landing' }
  | { view: 'auth'; mode: 'login' | 'signup'; presetRole?: UserRole }
  | { view: 'invite'; token: string }
  | { view: 'dashboard' }
  | { view: 'session'; publicId: string };

function parseLocation(): RouteState {
  const path = window.location.pathname;
  if (path.startsWith('/join/')) {
    const token = decodeURIComponent(path.slice('/join/'.length).split('/')[0] || '');
    if (token) return { view: 'invite', token };
  }
  if (path.startsWith('/sessions/')) {
    const publicId = decodeURIComponent(path.slice('/sessions/'.length).split('/')[0] || '');
    if (publicId) return { view: 'session', publicId };
  }
  if (path === '/login') return { view: 'auth', mode: 'login' };
  if (path === '/signup') return { view: 'auth', mode: 'signup' };
  if (path === '/dashboard') return { view: 'dashboard' };
  return { view: 'landing' };
}

const pageTransition = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
  transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const },
};

function PairwiseRouter() {
  const { user, loading, pendingGoogle } = useAuth();
  const [route, setRoute] = useState<RouteState>(() => parseLocation());
  const [returnToInvite, setReturnToInvite] = useState<string | null>(null);
  const [notices, setNotices] = useState<ToastNotice[]>([]);

  const notify = useCallback(
    (kind: 'success' | 'error' | 'info', text: string) => {
      setNotices((prev) => [
        ...prev.slice(-3),
        { id: Date.now() + Math.random(), kind, text },
      ]);
    },
    [],
  );

  const dismissNotice = useCallback((id: number) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const navigate = useCallback((next: RouteState, urlPath: string) => {
    if (window.location.pathname !== urlPath) {
      window.history.pushState({}, '', urlPath);
    }
    setRoute(next);
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(parseLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Automatically direct authenticated users into dashboard or pending invite
  useEffect(() => {
    if (loading || pendingGoogle) return;
    if (user && route.view === 'auth') {
      if (returnToInvite) {
        const token = returnToInvite;
        setReturnToInvite(null);
        navigate({ view: 'invite', token }, `/join/${encodeURIComponent(token)}`);
      } else {
        navigate({ view: 'dashboard' }, '/dashboard');
      }
    }
    if (!user && (route.view === 'dashboard' || route.view === 'session')) {
      navigate({ view: 'auth', mode: 'login' }, '/login');
    }
  }, [user, loading, pendingGoogle, route.view, returnToInvite, navigate]);

  const handleOpenSession = useCallback(
    (publicId: string) =>
      navigate(
        { view: 'session', publicId },
        `/sessions/${encodeURIComponent(publicId)}`,
      ),
    [navigate],
  );

  const handleExitToDashboard = useCallback(
    () => navigate({ view: 'dashboard' }, '/dashboard'),
    [navigate],
  );

  const handleBackHome = useCallback(
    () => navigate({ view: 'landing' }, '/'),
    [navigate],
  );

  const handleNavigateAuth = useCallback(
    (mode: 'login' | 'signup', presetRole?: UserRole) =>
      navigate(
        { view: 'auth', mode, presetRole },
        mode === 'signup' ? '/signup' : '/login',
      ),
    [navigate],
  );

  const handleRequireAuthFromInvite = useCallback(() => {
    if (route.view === 'invite') {
      setReturnToInvite(route.token);
    }
    navigate({ view: 'auth', mode: 'login' }, '/login');
  }, [route, navigate]);

  const handleBackFromInvite = useCallback(
    () =>
      navigate(
        user ? { view: 'dashboard' } : { view: 'landing' },
        user ? '/dashboard' : '/',
      ),
    [user, navigate],
  );

  const handleAuthSuccess = useCallback(() => {
    if (returnToInvite) {
      const token = returnToInvite;
      setReturnToInvite(null);
      navigate({ view: 'invite', token }, `/join/${encodeURIComponent(token)}`);
    } else {
      navigate({ view: 'dashboard' }, '/dashboard');
    }
  }, [returnToInvite, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAFAF7] flex flex-col items-center justify-center gap-3 text-sm text-[#5F6372]">
        <PairwiseLogo size="md" />
        <span>Loading your workspace...</span>
      </div>
    );
  }

  const routeKey =
    route.view === 'auth'
      ? `auth-${route.mode}`
      : route.view === 'invite'
        ? `invite-${route.token}`
        : route.view === 'session'
          ? `session-${route.publicId}`
          : route.view;

  return (
    <>
      <AnimatePresence mode="wait">
        {route.view === 'landing' && (
          <motion.div key={routeKey} {...pageTransition}>
            <LandingPage
              isAuthenticated={Boolean(user)}
              onNavigateDashboard={handleExitToDashboard}
              onNavigateAuth={handleNavigateAuth}
            />
          </motion.div>
        )}

        {route.view === 'auth' && (
          <motion.div key={routeKey} {...pageTransition}>
            <AuthPage
              initialMode={route.mode}
              initialRole={route.presetRole}
              onSuccess={handleAuthSuccess}
              onBackHome={handleBackHome}
            />
          </motion.div>
        )}

        {route.view === 'invite' && (
          <motion.div key={routeKey} {...pageTransition}>
            <InvitePage
              token={route.token}
              onEnterSession={handleOpenSession}
              onRequireAuth={handleRequireAuthFromInvite}
              onBackDashboard={handleBackFromInvite}
            />
          </motion.div>
        )}

        {route.view === 'dashboard' && user && (
          <motion.div key={routeKey} {...pageTransition}>
            <DashboardPage
              onNotify={notify}
              onOpenSession={handleOpenSession}
            />
          </motion.div>
        )}

        {route.view === 'session' && user && (
          <motion.div key={routeKey} {...pageTransition}>
            <ErrorBoundary
              title="Session view interrupted"
              description="An unexpected error occurred in the workspace UI. Click below to recover without leaving your session."
            >
              <SessionWorkspace
                publicId={route.publicId}
                onNotify={notify}
                onExit={handleExitToDashboard}
              />
            </ErrorBoundary>
          </motion.div>
        )}
      </AnimatePresence>

      <ToastStack notices={notices} onDismiss={dismissNotice} />
    </>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <SocketProvider>
          <PairwiseRouter />
        </SocketProvider>
      </AuthProvider>
    </MotionConfig>
  );
}

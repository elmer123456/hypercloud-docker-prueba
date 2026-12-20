import { lazy, Suspense, useEffect, useRef } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './pages/Layout';
import { PinProtected, notePinActivity, revokePinSession } from './components/PinProtected';
import { AppLockGate } from './components/AppLock';

const Landing = lazy(() => import('./pages/Landing').then(module => ({ default: module.LandingPage })));
const Login = lazy(() => import('./pages/Login').then(module => ({ default: module.Login })));
const Library = lazy(() => import('./pages/Library').then(module => ({ default: module.Library })));
const AccountsPage = lazy(() => import('./pages/Accounts').then(module => ({ default: module.AccountsPage })));
const RecorderPage = lazy(() => import('./pages/Recorder').then(module => ({ default: module.RecorderPage })));
const TagsPage = lazy(() => import('./pages/Tags').then(module => ({ default: module.TagsPage })));
const SharesPage = lazy(() => import('./pages/Shares').then(module => ({ default: module.SharesPage })));
const PublicShare = lazy(() => import('./pages/PublicShare').then(module => ({ default: module.PublicShare })));
const Legal = lazy(() => import('./pages/Legal').then(module => ({ default: module.Legal })));
const SettingsPage = lazy(() => import('./pages/Settings').then(module => ({ default: module.SettingsPage })));
const ProjectsPage = lazy(() => import('./pages/Projects').then(module => ({ default: module.ProjectsPage })));
const VibeXPage = lazy(() => import('./pages/VibeX').then(module => ({ default: module.VibeXPage })));
const AccessesHubPage = lazy(() => import('./pages/AccessesHub').then(module => ({ default: module.AccessesHubPage })));
const StatsPage = lazy(() => import('./pages/Stats').then(module => ({ default: module.StatsPage })));
const StatusPage = lazy(() => import('./pages/Status').then(module => ({ default: module.StatusPage })));
const AdminPanelPage = lazy(() => import('./pages/AdminPanel').then(module => ({ default: module.AdminPanelPage })));
const PlansPage = lazy(() => import('./pages/Plans').then(module => ({ default: module.PlansPage })));

function LoadingPage() {
  return (
    <section role="status" aria-label="Cargando contenido" className="glass mx-auto max-w-4xl rounded-2xl p-5 sm:p-7">
      <span className="sr-only">Cargando Hypercloud…</span>
      <div className="animate-pulse" aria-hidden="true">
        <div className="h-6 w-48 rounded-lg bg-white/10"/>
        <div className="mt-3 h-3 w-72 max-w-full rounded bg-white/[.07]"/>
        <div className="mt-7 grid gap-4 sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, index) => <div key={index} className="rounded-2xl border border-white/[.06] p-3"><div className="aspect-video rounded-xl bg-white/[.07]"/><div className="mt-3 h-3 w-3/4 rounded bg-white/10"/><div className="mt-2 h-2.5 w-1/2 rounded bg-white/[.06]"/></div>)}
        </div>
      </div>
    </section>
  );
}

function Page({ children }: { children: JSX.Element }) {
  return <Suspense fallback={<LoadingPage/>}>{children}</Suspense>;
}

function Private({ children }: { children: JSX.Element }) {
  return localStorage.getItem('token')
    ? <AppLockGate>{children}</AppLockGate>
    : <Navigate to="/login" replace/>;
}

const PIN_ROUTES = new Set(['/accesses', '/projects', '/vibex', '/vault', '/authenticator']);
// Keep protected sessions convenient during active use; background lock and
// the server-side session expiry still provide independent security limits.
const PIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const PIN_BACKGROUND_GRACE_MS = 5 * 60 * 1000;
const PIN_LAST_ACTIVE_KEY = 'hypercloud-pin-last-active';
const PIN_TOKEN_KEY = 'hypercloud-pin-token';

function PinSessionBoundary() {
  const timer = useRef<number | null>(null);

  useEffect(() => {
    let hiddenAt: number | null = null;
    const hasPinSession = () => {
      try {
        return !!sessionStorage.getItem(PIN_TOKEN_KEY);
      } catch {
        return false;
      }
    };

    const lock = () => {
      if (!hasPinSession()) return;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      void revokePinSession();
      window.dispatchEvent(new Event('hypercloud-pin-lock'));
    };

    const scheduleIdleLock = () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      if (!hasPinSession()) return;

      let lastActive = 0;
      try {
        lastActive = Number(sessionStorage.getItem(PIN_LAST_ACTIVE_KEY)) || 0;
      } catch {
        // A missing session-storage value starts a fresh, short-lived session.
      }
      const remaining = PIN_IDLE_TIMEOUT_MS - (Date.now() - (lastActive || Date.now()));
      if (remaining <= 0) {
        lock();
        return;
      }
      timer.current = window.setTimeout(lock, remaining);
    };

    const onActivity = () => {
      if (document.visibilityState === 'hidden' || !hasPinSession()) return;
      notePinActivity();
      scheduleIdleLock();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt ??= Date.now();
        return;
      }
      const awayFor = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (hasPinSession() && awayFor >= PIN_BACKGROUND_GRACE_MS) {
        lock();
      } else {
        onActivity();
      }
    };

    const onPageHide = () => {
      hiddenAt ??= Date.now();
    };

    const onResume = () => {
      if (hasPinSession()) {
        if (PIN_ROUTES.has(window.location.pathname)) onActivity();
        else scheduleIdleLock();
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    activityEvents.forEach(event => window.addEventListener(event, onActivity, { passive: true }));
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onVisibilityChange);
    window.addEventListener('hypercloud-pin-unlocked', onResume);
    scheduleIdleLock();

    return () => {
      activityEvents.forEach(event => window.removeEventListener(event, onActivity));
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onVisibilityChange);
      window.removeEventListener('hypercloud-pin-unlocked', onResume);
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  return null;
}

export default function App() {
  return (
    <>
    <PinSessionBoundary />
    <Routes>
      <Route path="/" element={
        localStorage.getItem('token')
          ? <Navigate to="/files" replace/>
          : <Page><Landing/></Page>
      }/>
      <Route path="/login" element={<Page><Login/></Page>}/>
      <Route path="/signup" element={<Page><Login/></Page>}/>
      <Route path="/activate" element={<Navigate to="/planes" replace/>}/>
      <Route path="/admin" element={<Page><AdminPanelPage/></Page>}/>
      <Route path="/s/:token" element={<Page><PublicShare/></Page>}/>
      <Route path="/privacy" element={<Page><Legal kind="privacy"/></Page>}/>
      <Route path="/terms" element={<Page><Legal kind="terms"/></Page>}/>
      <Route path="/planes" element={<Page><PlansPage/></Page>}/>
      <Route element={<Private><Layout/></Private>}>
        <Route path="/files" element={<Page><Library key="explorer" view="explorer"/></Page>}/>
        <Route path="/accounts" element={<Page><AccountsPage/></Page>}/>
        <Route path="/record" element={<Page><RecorderPage/></Page>}/>
        <Route path="/status" element={<Page><StatusPage/></Page>}/>
        <Route path="/recent" element={<Page><Library key="recent" view="recent"/></Page>}/>
        <Route path="/images" element={<Page><Library key="img" view="IMAGE"/></Page>}/>
        <Route path="/videos" element={<Page><Library key="vid" view="VIDEO"/></Page>}/>
        <Route path="/audio" element={<Page><Library key="aud" view="AUDIO"/></Page>}/>
        <Route path="/documents" element={<Page><Library key="doc" view="DOCUMENT"/></Page>}/>
        <Route path="/search" element={<Page><Library key="search" view="search"/></Page>}/>
        <Route path="/tags" element={<Page><TagsPage/></Page>}/>
        <Route path="/shares" element={<Page><SharesPage/></Page>}/>
        <Route path="/stats" element={<Page><StatsPage/></Page>}/>
        <Route path="/settings" element={<Page><SettingsPage/></Page>}/>
        <Route path="/accesses" element={<PinProtected><Page><AccessesHubPage/></Page></PinProtected>}/>
        <Route path="/vault" element={<Navigate to="/accesses" replace/>}/>
        <Route path="/authenticator" element={<Navigate to="/accesses?tab=2fa" replace/>}/>
        <Route path="/projects" element={<PinProtected><Page><ProjectsPage/></Page></PinProtected>}/>
        <Route path="/vibex" element={<PinProtected><Page><VibeXPage/></Page></PinProtected>}/>
        <Route path="*" element={<Navigate to="/files" replace/>}/>
      </Route>
    </Routes>
    </>
  );
}
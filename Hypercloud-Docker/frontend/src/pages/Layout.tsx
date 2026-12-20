import { Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Header } from '../components/Header';
import { Sidebar } from '../components/Sidebar';
import { useUI } from '../store';
import { useUpload, useResumePendingUploads, fromDataTransfer } from '../hooks/useUpload';
import { detectTvDisplay } from '../lib/displayMode';

const FileViewer = lazy(() => import('../components/FileViewer').then(module => ({ default: module.FileViewer })));
const UploadPanel = lazy(() => import('../components/UploadPanel').then(module => ({ default: module.UploadPanel })));

const RESTORABLE_ROUTES = new Set([
  '/files',
  '/accounts',
  '/record',
  '/status',
  '/recent',
  '/images',
  '/videos',
  '/audio',
  '/documents',
  '/search',
  '/tags',
  '/shares',
  '/stats',
  '/settings',
  '/accesses',
  '/vault',
  '/authenticator',
  '/projects',
  '/vibex',
]);

function RouteMemory() {
  const location = useLocation();
  const navigate = useNavigate();
  const checked = useRef(false);
  const pendingRestore = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!checked.current) {
      checked.current = true;
      let saved: string | null = null;
      try {
        saved = localStorage.getItem('hypercloud:last-route');
      } catch {
        // Continue with the current route when storage is unavailable.
      }
      if (location.pathname === '/files' && saved && saved !== '/files' && RESTORABLE_ROUTES.has(saved)) {
        pendingRestore.current = saved;
        navigate(saved, { replace: true });
        return;
      }
    }

    if (pendingRestore.current) {
      if (location.pathname !== pendingRestore.current) return;
      pendingRestore.current = null;
    }

    if (RESTORABLE_ROUTES.has(location.pathname)) {
      try {
        localStorage.setItem('hypercloud:last-route', location.pathname);
      } catch {
        // Route recovery is best-effort if storage is unavailable.
      }
    }
  }, [location.pathname, navigate]);

  return null;
}

export function Layout() {
  const side = useUI(s => s.sidebar);
  const toggleSidebar = useUI(s => s.toggleSidebar);
  const navigate = useNavigate();
  const viewer = useUI(s => s.viewer);
  const uploads = useUI(s => s.uploads);
  const upload = useUpload();
  useResumePendingUploads();
  const location = useLocation();
  const [params] = useSearchParams();
  const [drag, setDrag] = useState(false);
  const dragTimer = useRef<number | null>(null);
  const clearDragTimer = () => {
    if (dragTimer.current !== null) window.clearTimeout(dragTimer.current);
    dragTimer.current = null;
  };
  const scheduleDragDismiss = () => {
    clearDragTimer();
    dragTimer.current = window.setTimeout(() => setDrag(false), 3000);
  };
  useEffect(() => () => clearDragTimer(), []);
  useEffect(() => {
    if (!detectTvDisplay()) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.matches('input, textarea, select, [contenteditable="true"]') || target.closest('[role="dialog"]'))) return;
      const candidates = Array.from(document.querySelectorAll<HTMLElement>(
        'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])',
      )).filter(element => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && !element.hasAttribute('inert');
      });
      if (!candidates.length) return;
      const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const start = current && candidates.includes(current)
        ? current.getBoundingClientRect()
        : candidates[0].getBoundingClientRect();
      const sx = start.left + start.width / 2;
      const sy = start.top + start.height / 2;
      const direction = event.key === 'ArrowRight' ? 'right' : event.key === 'ArrowLeft' ? 'left' : event.key === 'ArrowDown' ? 'down' : 'up';
      let best: HTMLElement | null = null;
      let bestScore = Infinity;
      for (const candidate of candidates) {
        if (candidate === current) continue;
        const rect = candidate.getBoundingClientRect();
        const dx = rect.left + rect.width / 2 - sx;
        const dy = rect.top + rect.height / 2 - sy;
        const primary = direction === 'right' ? dx : direction === 'left' ? -dx : direction === 'down' ? dy : -dy;
        if (primary <= 8) continue;
        const cross = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
        const score = primary + cross * 1.65;
        if (score < bestScore) { best = candidate; bestScore = score; }
      }
      if (!best && !current) best = candidates[0];
      if (best) {
        event.preventDefault();
        best.focus({ preventScroll: true });
        best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !detectTvDisplay()) return;
    let active = true;
    let listener: { remove: () => Promise<void> } | undefined;
    void NativeApp.addListener('backButton', () => {
      if (side) toggleSidebar();
      else if (location.pathname !== '/files') navigate('/files');
    }).then(value => { if (active) listener = value; else void value.remove(); });
    return () => { active = false; if (listener) void listener.remove(); };
  }, [side, toggleSidebar, location.pathname, navigate]);
  const viewKey = `${location.pathname}?${location.search}`;

  return (
    <div
      onDragOver={e => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDrag(true);
          scheduleDragDismiss();
        }
      }}
      onDragLeave={e => { if (e.currentTarget === e.target) scheduleDragDismiss(); }}
      onDrop={async e => {
        e.preventDefault();
        clearDragTimer();
        setDrag(false);
        const items = fromDataTransfer(e.dataTransfer);
        if (!Array.isArray(items) || items.length) void upload(items, location.pathname === '/files' ? (params.get('path') || '/') : '/');
      }}
    >
      <RouteMemory />
      <Header/>
      <Sidebar/>
      <main className={`pt-24 transition-all duration-300 ${side ? 'md:ml-[248px]' : ''}`}>
        <div className="mx-auto max-w-7xl px-4 pb-16 sm:px-5">
          <motion.div
            key={viewKey}
            className="route-arrive rounded-2xl"
            initial={{ opacity: 0, y: 9, filter: 'blur(3px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
          >
            <Outlet/>
          </motion.div>
        </div>
      </main>
      <Suspense fallback={null}>
        {viewer&&<FileViewer/>}
        {uploads.length>0&&<UploadPanel/>}
      </Suspense>
      <AnimatePresence>
        {drag && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.99 }}
            className="pointer-events-none fixed inset-0 z-50 grid place-items-center border-4 border-dashed border-vault-primary bg-black/80 text-2xl font-bold text-vault-primary"
          >
            Suelta para subir
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
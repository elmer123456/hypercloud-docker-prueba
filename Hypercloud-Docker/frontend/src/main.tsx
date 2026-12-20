import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import './index.css';
import { registerSW } from 'virtual:pwa-register';
import { detectTvDisplay } from './lib/displayMode';

const isNativeApp = Capacitor.isNativePlatform();
const setDisplayMode = () => document.documentElement.classList.toggle('tv-mode', detectTvDisplay());
setDisplayMode();
window.addEventListener('resize', setDisplayMode);
window.addEventListener('orientationchange', setDisplayMode);
if (!isNativeApp) {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, registration) {
      if (registration) setInterval(() => registration.update().catch(() => {}), 60_000);
    },
  });
}

const Router = isNativeApp ? HashRouter : BrowserRouter;
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <Router><App/></Router>
    </QueryClientProvider>
  </React.StrictMode>,
);

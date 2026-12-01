import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  saveExamSnapshotEmergency,
  triggerSafeChunkReload,
} from './utils/lazyWithRetry';

// Recover cleanly when a stale Vite dynamic chunk 404s after a new Vercel deploy
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  saveExamSnapshotEmergency();
  triggerSafeChunkReload();
});

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary screenName="app">
    <AuthProvider>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </AuthProvider>
  </ErrorBoundary>
);

function notifySwUpdateAvailable(): void {
  (window as unknown as { __vstepSwUpdateAvailable?: boolean }).__vstepSwUpdateAvailable = true;
  window.dispatchEvent(new CustomEvent('vstep:sw-update-available'));
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const hadControllerAtBoot = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadControllerAtBoot) {
        notifySwUpdateAvailable();
      }
    });

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'SW_UPDATED' && hadControllerAtBoot) {
        notifySwUpdateAvailable();
      }
    });

    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        if (registration.waiting && hadControllerAtBoot) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' });
          notifySwUpdateAvailable();
        }
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              installing.postMessage({ type: 'SKIP_WAITING' });
              notifySwUpdateAvailable();
            }
          });
        });
      })
      .catch((error) => {
        console.warn('Service Worker registration skipped:', error);
      });
  });
}



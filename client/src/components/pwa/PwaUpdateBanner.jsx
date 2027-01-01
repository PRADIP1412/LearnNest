import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';

// Global busy counter so active recordings, payments, or uploads can delay the update prompt (PWA #8).
let busyCount = 0;
const busyListeners = new Set();

export function setPwaUpdateBusy(delta) {
  busyCount = Math.max(0, busyCount + delta);
  busyListeners.forEach((fn) => fn(busyCount > 0));
}

function isSensitiveRoute(pathname = '') {
  return (
    /^\/live\//.test(pathname) ||
    /^\/tests\/[^/]+\/take/.test(pathname) ||
    /\/fees(\/|$)/.test(pathname)
  );
}

/**
 * Registers the static-only Service Worker in production builds ONLY.
 * - Never reloads automatically (PWA #8).
 * - Shows a gentle "Update available" banner only when not inside a live class,
 *   test attempt, recording, payment, or upload.
 * - Never deletes IndexedDB (saved recording parts survive logout/updates — PWA #10).
 */
export function PwaUpdateBanner() {
  const [waitingWorker, setWaitingWorker] = useState(null);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(busyCount > 0);
  const [pathname, setPathname] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    const onBusy = (val) => setBusy(val);
    busyListeners.add(onBusy);
    return () => busyListeners.delete(onBusy);
  }, []);

  useEffect(() => {
    const updatePath = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', updatePath);
    const id = window.setInterval(updatePath, 1500);
    return () => {
      window.removeEventListener('popstate', updatePath);
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return undefined;

    let mounted = true;
    let regRef = null;

    const watchInstalling = (worker) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (
          mounted &&
          worker.state === 'installed' &&
          navigator.serviceWorker.controller
        ) {
          setWaitingWorker(worker);
          setDismissed(false);
        }
      });
    };

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (!mounted) return;
        regRef = reg;
        if (reg.waiting && navigator.serviceWorker.controller) {
          setWaitingWorker(reg.waiting);
        }
        reg.addEventListener('updatefound', () => watchInstalling(reg.installing));
      })
      .catch(() => {
        // SW registration failure never breaks the app.
      });

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && regRef) {
        regRef.update().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const handleUpdateNow = () => {
    if (!waitingWorker) return;
    const onControllerChange = () => {
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange, {
      once: true,
    });
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  };

  if (!waitingWorker || dismissed || busy || isSensitiveRoute(pathname)) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-16 left-3 right-3 z-[70] mx-auto flex max-w-md items-center justify-between gap-3 rounded-card border border-primary/40 bg-surface px-4 py-3 text-text ln-pop-shadow sm:bottom-4 sm:left-auto sm:right-4"
    >
      <div className="flex min-w-0 items-center gap-2.5 text-sm">
        <RefreshCw className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="font-medium text-text">Update available</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={handleUpdateNow}
          className="rounded-input bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary hover:opacity-90 cursor-pointer"
        >
          Update now
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Later"
          className="rounded p-1 text-muted hover:bg-bg hover:text-text cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

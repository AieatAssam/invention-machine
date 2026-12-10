// Service-worker registration + update flow for the app shell.
//
// Usage (from the app entry, once):
//   import { registerServiceWorker } from '@/pwa';
//   registerServiceWorker({
//     onOfflineReady: () => toast('Ready to work offline'),
//     onUpdate: (apply) => showBanner('New version available', { action: 'Reload', onClick: apply }),
//   });
//
// Registers only in production builds (import.meta.env.PROD) in a secure context.
// The SW is at ./sw.js relative to the page, so its scope is the app's sub-path
// (e.g. /<repo>/ on GitHub Pages). New versions wait until `apply()` is called —
// the page then posts SKIP_WAITING and reloads once the new worker takes control.
// Every OTHER open tab gets `onControllerChange(reload)`: it is still running the old
// version, whose lazy chunks may no longer be on the server, so it should reload soon.

export interface RegisterServiceWorkerOptions {
  /** A new version is installed and waiting. Call `apply()` (after user confirm) to activate + reload. */
  onUpdate?: (apply: () => void) => void;
  /** First install finished: the app shell is cached and will load offline. */
  onOfflineReady?: () => void;
  onError?: (error: unknown) => void;
  /** Register even in dev (for debugging the SW with a production-like build). Default false. */
  force?: boolean;
  /** Re-check for updates when the tab becomes visible again (throttled). Default true. */
  checkOnVisible?: boolean;
  /**
   * A new version took control because the update was applied in ANOTHER tab (or the browser
   * replaced the worker). This tab still runs the old code: prompt the user to `reload()`.
   * Default: reload immediately.
   */
  onControllerChange?: (reload: () => void) => void;
}

export interface ServiceWorkerHandle {
  registration: ServiceWorkerRegistration;
  /** Manually check the server for a new version. */
  checkForUpdate(): Promise<void>;
  unregister(): Promise<boolean>;
}

const UPDATE_CHECK_MIN_INTERVAL_MS = 30 * 60 * 1000;

export function isServiceWorkerSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext;
}

export async function registerServiceWorker(
  options: RegisterServiceWorkerOptions = {},
): Promise<ServiceWorkerHandle | undefined> {
  const { onUpdate, onOfflineReady, onError, force = false, checkOnVisible = true, onControllerChange } = options;
  if (!(import.meta.env.PROD || force) || !isServiceWorkerSupported()) return undefined;

  try {
    const swUrl = new URL('sw.js', document.baseURI);
    const registration = await navigator.serviceWorker.register(swUrl.href, {
      scope: './',
      type: 'classic',
      updateViaCache: 'none',
    });

    let reloading = false;
    let applying = false;
    const reload = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };
    const apply = () => {
      const waiting = registration.waiting;
      if (!waiting) return;
      applying = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
    };
    // One listener for every tab. The first install also fires controllerchange (clients.claim()
    // with no previous controller) — that is not a version change, so it is ignored.
    let hadControllerAtStart = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const wasControlled = hadControllerAtStart;
      hadControllerAtStart = true;
      if (applying) return reload();
      if (!wasControlled) return;
      if (onControllerChange) onControllerChange(reload);
      else reload();
    });

    const tracked = new WeakSet<ServiceWorker>();
    const track = (worker: ServiceWorker | null) => {
      if (!worker || tracked.has(worker)) return;
      tracked.add(worker);
      const hadController = Boolean(navigator.serviceWorker.controller);
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && hadController && registration.waiting === worker) onUpdate?.(apply);
        if (worker.state === 'activated' && !hadController) onOfflineReady?.();
      });
    };

    // A worker may already be waiting from a previous visit.
    if (registration.waiting && navigator.serviceWorker.controller) onUpdate?.(apply);
    track(registration.installing);
    registration.addEventListener('updatefound', () => track(registration.installing));

    let lastCheck = Date.now();
    const checkForUpdate = async () => {
      lastCheck = Date.now();
      try {
        await registration.update();
      } catch (e) {
        // Offline or server hiccup — not an error worth surfacing.
        if (navigator.onLine) onError?.(e);
      }
    };
    if (checkOnVisible) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - lastCheck > UPDATE_CHECK_MIN_INTERVAL_MS) {
          void checkForUpdate();
        }
      });
    }

    return { registration, checkForUpdate, unregister: () => registration.unregister() };
  } catch (e) {
    onError?.(e);
    return undefined;
  }
}

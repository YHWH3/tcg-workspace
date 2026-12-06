/**
 * Warms the chunks of the other apps (CRM, Admin) so the first switch to them
 * does not wait on a download, parse and lazy-resolve while the screen shows
 * a blank page and then a spinner.
 *
 * `src/routes.tsx` is the only file allowed to name the app folders, so it
 * registers the loaders here; core code (the app switcher, the auth gate) only
 * asks for them to be warmed.
 */
import { use } from 'react';

type Loader = () => Promise<unknown>;

type Tracked<T> = Promise<T> & { status?: 'pending' | 'fulfilled' | 'rejected'; value?: T; reason?: unknown };

/**
 * `React.lazy` with a preload that actually helps. A lazy component that has not
 * rendered yet always suspends on first render, even when its code is already
 * downloaded, and React then keeps the fallback on screen for at least 300 ms.
 * That was the blank-then-spinner flash on every first switch to CRM or Admin.
 *
 * Here the promise carries its own settled status (the convention `use()` reads),
 * so once `preload()` has finished the component renders synchronously with no
 * fallback at all. If the code is not there yet it suspends exactly like lazy.
 */
export function preloadable<T>(load: () => Promise<T>): { preload: () => Promise<T>; read: () => T } {
  let promise: Tracked<T> | undefined;
  const preload = (): Tracked<T> => {
    if (!promise) {
      const p: Tracked<T> = load();
      p.status = 'pending';
      p.then(
        (value) => {
          p.status = 'fulfilled';
          p.value = value;
        },
        (reason) => {
          p.status = 'rejected';
          p.reason = reason;
          if (promise === p) promise = undefined; // let the next attempt retry the download
        },
      );
      promise = p;
    }
    return promise;
  };
  return { preload, read: () => use(preload() as Promise<T>) };
}

const loaders = new Map<string, Loader>();
let started = false;

export function registerAppWarmup(id: string, loader: Loader) {
  loaders.set(id, loader);
}

/** Load one app's chunk and resolve when it is ready (or after `timeoutMs`, or
 *  if it fails, so a slow or broken download never blocks navigation: the
 *  normal lazy import then takes over and shows its own loading state).
 *  The app switcher waits on this BEFORE navigating, which keeps the current
 *  screen visible during the download instead of replacing it with a blank
 *  page. It ignores Save-Data: a click is explicit intent. */
export function loadApp(id: string, timeoutMs = 1500): Promise<void> {
  const load = loaders.get(id);
  if (!load) return Promise.resolve();
  return Promise.race([
    load().then(() => undefined, () => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

function constrained(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(c?.saveData) || c?.effectiveType === 'slow-2g' || c?.effectiveType === '2g';
}

/** Start loading every registered app chunk now. Idempotent; honours Save-Data
 *  and very slow connections, where the user pays for the chunk on demand. */
export function warmApps() {
  if (started || typeof navigator === 'undefined' || constrained()) return;
  started = true;
  for (const load of loaders.values()) {
    // A failed warm-up is harmless: the normal lazy import retries on demand.
    void load().catch(() => {
      started = false;
    });
  }
}

/** Warm once the browser is idle, so it never competes with the first screen. */
export function warmAppsWhenIdle() {
  if (typeof window === 'undefined') return () => {};
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
  if (w.requestIdleCallback) {
    const h = w.requestIdleCallback(warmApps, { timeout: 4000 });
    return () => w.cancelIdleCallback?.(h);
  }
  const t = window.setTimeout(warmApps, 2000);
  return () => window.clearTimeout(t);
}

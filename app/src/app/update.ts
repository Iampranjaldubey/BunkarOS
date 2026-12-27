// #24 (review rounds 4 and 5): loading a newer version of the app. The page is never reloaded by itself: not after a
// refused sync (426), and not when a new service worker takes over this page (its own update, the hourly check, a
// controllerchange, or an update found by another tab). The banner then offers Update, and the page reloads only
// after the user taps Update and confirms. Entries already saved on this device are in IndexedDB and are not touched
// by a reload.
import { setUpdateReady } from '../sync/client';

const WAIT_MS = 15_000;

/** Resolves when `sw` is active (or gone), or after `ms`. */
function whenActive(sw: ServiceWorker, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); sw.removeEventListener('statechange', check); resolve(); };
    const check = () => { if (sw.state === 'activated' || sw.state === 'redundant') done(); };
    const timer = setTimeout(done, ms);
    sw.addEventListener('statechange', check);
    check();
  });
}

/** Call only after the user confirmed: looks for the new version, waits until it is active, then reloads once. */
export async function reloadForUpdate(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.update();
      const next = reg.installing ?? reg.waiting;
      // Reloading before the new worker is active would load this version again from its cache.
      if (next) await whenActive(next, WAIT_MS);
    }
  } catch { /* offline or no service worker: the reload loads what the browser has */ }
  window.location.reload();
}

/** `onNeedReload` of registerSW: a new version's service worker controls this page now. Show the banner; never reload. */
export function onNewVersionActive(): void {
  setUpdateReady();
}

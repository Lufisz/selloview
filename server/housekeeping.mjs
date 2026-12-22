// Reclaims the space of expired rows. Every read already ignores them.
import { purgeExpiredSignInRows } from './accounts/auth.mjs';
import { logEvent } from './log.mjs';
import { purgeExpiredScreens } from './screens/screens.mjs';

// ceiling: one synchronous pass, about 0.4 s to delete 500,000 rows, upgrade: delete in batches
const PURGE_INTERVAL_MS = 60 * 60 * 1000;

export function purgeExpiredRows(database, nowMs = Date.now()) {
  purgeExpiredScreens(database, nowMs);
  purgeExpiredSignInRows(database, nowMs);
}

/** Purges now and then every hour. Returns a function that stops it. */
export function startHousekeeping(database) {
  function purgeAndReport() {
    try {
      purgeExpiredRows(database);
    } catch (error) {
      logEvent('housekeeping_failed', { error: error?.name ?? 'Error' });
    }
  }

  purgeAndReport();
  const timer = setInterval(purgeAndReport, PURGE_INTERVAL_MS);
  // The timer must never be the reason the process stays alive.
  timer.unref();
  return () => clearInterval(timer);
}

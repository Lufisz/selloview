// In-memory snapshot cache for one Shopify store, and the collector that fills it.
import { fetchShopData, ShopifyError } from './shop-data.mjs';
import { buildSnapshot } from '../metrics.mjs';

// Figures older than this are reported as stale.
export const STALE_MS = 5 * 60 * 1000;
// How often a connected workspace's figures are refreshed in the background.
export const REFRESH_MS = 120 * 1000;
// One failed refresh is normal. This many in a row, about ten minutes of someone watching, is
// something the operator should hear about.
const FAILURES_BEFORE_ALERT = 5;

// Only these error codes are ever shown to clients; anything else becomes 'refresh_failed'.
const SAFE_ERROR_CODES = new Set([
  'invalid_store',
  'bad_output',
  'api_error',
  'unknown_query',
  'bad_shape',
  'bad_amount',
  'bad_date',
  'bad_timezone',
  'currency_mismatch',
  'bad_inventory',
  'bad_domain',
  'api_timeout',
  'api_response_too_large',
  'api_version_mismatch',
  'reauthorization_required',
]);

export function toSafeErrorCode(error) {
  return SAFE_ERROR_CODES.has(error?.code) ? error.code : 'refresh_failed';
}

function toIsoOrNull(milliseconds) {
  return milliseconds === null ? null : new Date(milliseconds).toISOString();
}

/**
 * In-memory snapshot cache with singleflight refresh.
 * A failed refresh keeps the last good snapshot and records only a safe error code; `onFailure`
 * receives the real error so the operator can log it.
 * @param {{ fetchSnapshot: () => object | Promise<object>, now?: () => number,
 *   onFailure?: (error: unknown) => void }} options
 */
export function createSnapshotCache({
  fetchSnapshot,
  now = () => Date.now(),
  onFailure = () => {},
}) {
  const cache = {
    snapshot: null,
    lastSuccessAt: null,
    lastAttemptAt: null,
    errorCode: null,
    failuresInARow: 0,
    inflight: null,
    generation: 0,
  };

  function currentState() {
    if (!cache.snapshot) {
      const neverFinished = cache.inflight || cache.lastAttemptAt === null;
      return neverFinished ? 'loading' : 'error';
    }
    const isFresh = now() - cache.lastSuccessAt <= STALE_MS;
    return !cache.errorCode && isFresh ? 'ok' : 'stale';
  }

  cache.sync = () => ({
    state: currentState(),
    lastSuccessAt: toIsoOrNull(cache.lastSuccessAt),
    lastAttemptAt: toIsoOrNull(cache.lastAttemptAt),
    errorCode: cache.errorCode,
  });

  cache.isFailing = () => cache.failuresInARow >= FAILURES_BEFORE_ALERT;

  cache.refresh = () => {
    if (cache.inflight) return cache.inflight;
    const generation = cache.generation;
    cache.lastAttemptAt = now();
    // Promise.resolve().then also turns a synchronously throwing collector into a rejection.
    const operation = Promise.resolve()
      .then(fetchSnapshot)
      .then((snapshot) => {
        if (generation !== cache.generation) return;
        cache.snapshot = snapshot;
        cache.lastSuccessAt = now();
        cache.errorCode = null;
        cache.failuresInARow = 0;
      })
      .catch((error) => {
        if (generation !== cache.generation) return;
        cache.errorCode = toSafeErrorCode(error);
        cache.failuresInARow += 1;
        onFailure(error);
      })
      .finally(() => {
        if (cache.inflight === operation) cache.inflight = null;
      });
    cache.inflight = operation;
    return cache.inflight;
  };

  // Disconnect/reconnect must not let a previous collector restore old merchant data.
  cache.clear = () => {
    cache.generation++;
    cache.snapshot = null;
    cache.lastSuccessAt = null;
    cache.lastAttemptAt = null;
    cache.errorCode = null;
    cache.failuresInARow = 0;
    cache.inflight = null;
  };

  return cache;
}

/**
 * Snapshot cache for one store, filled through `run`: a Shopify query runner such as the one
 * `createAdminRunner` returns.
 */
export function createShopSnapshotCache({ store, run, now = () => Date.now(), onFailure }) {
  return createSnapshotCache({
    now,
    onFailure,
    fetchSnapshot: async () => {
      // One reporting cutoff across pagination and calculation, including midnight.
      const cutoff = new Date(now());
      const rawData = await fetchShopData(run, cutoff);
      // The shop must be the configured store before any link is built from its domain.
      if (String(rawData.shop.myshopifyDomain).toLowerCase() !== store) {
        throw new ShopifyError('bad_domain');
      }
      return buildSnapshot(rawData, cutoff);
    },
  });
}

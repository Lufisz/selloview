// Nothing here runs on a timer: a store refreshes only when someone reads it, so stores nobody is
// watching cost nothing.
import { createAdminRunner } from './admin-runner.mjs';
import { createGrantManager } from './grant-manager.mjs';
import { setLinkState } from './links.mjs';
import { createShopSnapshotCache, toSafeErrorCode } from './snapshot-cache.mjs';
import { createWorkspaceTokenStore } from './token-store.mjs';
import { logEvent } from '../log.mjs';

// ceiling: 2 refreshes at once, about 60 stores at 4 s each, upgrade: raise it if stores turn stale
const MAX_CONCURRENT_REFRESHES = 2;
// A logo rarely changes: check once a day, and retry sooner when a read failed.
const LOGO_RECHECK_MS = 24 * 60 * 60 * 1000;
const LOGO_RETRY_MS = 30 * 60 * 1000;

/** `refreshIntervalMs` is how long figures count as current. */
export function createWorkspaceRuntimes({
  database,
  config,
  shopify,
  boundedFetch,
  fetchImpl,
  now,
  refreshIntervalMs,
  fetchLogo,
}) {
  // ceiling: every linked store stays in memory (up to about 1 MiB), upgrade: evict idle runtimes
  const runtimes = new Map();
  let activeRefreshes = 0;

  function handleGrantChange(runtime, { state }) {
    // The cached figures belong to the old credentials.
    runtime.cache.clear();
    runtime.lastTriggeredAt = null;
    if (state === 'reconnect_required') {
      setLinkState(database, {
        workspaceId: runtime.workspaceId,
        state: 'reconnect_required',
        nowMs: now(),
      });
    }
    if (state === 'connected') maybeRefresh(runtime);
  }

  /** The runtime of a workspace, created on first use. Only ids shaped like ours become file names. */
  function forWorkspace(workspaceId) {
    const existing = runtimes.get(workspaceId);
    if (existing) return existing;
    const tokenStore = createWorkspaceTokenStore(config, workspaceId);
    const runtime = {
      workspaceId,
      lastTriggeredAt: null,
      logo: { image: null, nextCheckAt: 0, inflight: false },
    };
    runtime.manager = createGrantManager({
      tokenStore,
      shopify,
      boundedFetch,
      store: config.store,
      clientId: config.clientId,
      now,
      // Dropped first, so a refresh that fails because its credentials just vanished is ignored.
      onDiscard: () => runtime.cache.clear(),
      onChange: (event) => handleGrantChange(runtime, event),
    });
    runtime.cache = createShopSnapshotCache({
      store: config.store,
      run: createAdminRunner({ store: config.store, connection: runtime.manager, fetchImpl }),
      now,
      onFailure: (error) => {
        logEvent('refresh_failed', {
          workspaceId,
          code: toSafeErrorCode(error),
          error: error?.name ?? 'Error',
        });
      },
    });
    runtimes.set(workspaceId, runtime);
    return runtime;
  }

  /** Drops a workspace's runtime once its store is disconnected. */
  function forget(workspaceId) {
    runtimes.delete(workspaceId);
  }

  /** Background collection: one at a time per workspace, rate-spaced, globally bounded. */
  function maybeRefresh(runtime) {
    const isDue =
      runtime.lastTriggeredAt === null || now() - runtime.lastTriggeredAt >= refreshIntervalMs;
    if (!isDue || runtime.cache.inflight) return;
    if (activeRefreshes >= MAX_CONCURRENT_REFRESHES) return;
    runtime.lastTriggeredAt = now();
    activeRefreshes += 1;
    runtime.cache.refresh().finally(() => {
      activeRefreshes -= 1;
    });
  }

  /** Keeps the store logo current in the background. A failed read keeps the last good logo. */
  function maybeRefreshLogo(runtime) {
    const { logo } = runtime;
    if (logo.inflight || now() < logo.nextCheckAt) return;
    logo.inflight = true;
    fetchLogo({ store: config.store, fetchImpl })
      .then((image) => {
        logo.image = image;
        logo.nextCheckAt = now() + LOGO_RECHECK_MS;
      })
      .catch(() => {
        logo.nextCheckAt = now() + LOGO_RETRY_MS;
      })
      .finally(() => {
        logo.inflight = false;
      });
  }

  return { forWorkspace, forget, maybeRefresh, maybeRefreshLogo };
}

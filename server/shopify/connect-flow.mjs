// Shopify's callback is a cross-site navigation, so the owner's Strict session cookie is absent.
// The browser proves itself with the SDK's signed state and a single-use binding cookie instead.
import crypto from 'node:crypto';
import {
  PENDING_ATTEMPT_TTL_MS,
  STATE_COOKIE_NAMES,
  forwardedHeaders,
  hasExactCallbackFields,
  parseAuthorizationUrl,
  parseQuery,
  runWithBoundedFetch,
} from './sdk.mjs';
import { SIGNED_COOKIE_VALUE_PATTERN, buildCookie, readCookie } from '../http/guards.mjs';
import { createRateLimiter } from '../http/rate-limiter.mjs';
import { constantTimeEqual, sha256Hex } from '../hashing.mjs';
import { logEvent } from '../log.mjs';
import {
  claimStore,
  consumeAttempt,
  createAttempt,
  readLink,
  readLinkByShop,
  readLiveSession,
  removeLink,
  restoreLink,
  workspaceIsOwnedBy,
} from './links.mjs';

// Registered in each operator's Shopify app, so the path never changes.
export const SHOPIFY_CALLBACK_PATH = '/auth/beta/shopify/callback';

const START_RATE_LIMIT = { limit: 6, windowMs: 60_000 };

// The SDK's default names would collide with other apps on the same host.
const OAUTH_STATE_COOKIE_SUFFIXES = Object.freeze(['metrictv_beta_oauth_state', '.sig']);
const BINDING_COOKIE_BASE = 'metrictv_beta_oauth_bind';

// The SDK's state cookie and its signature, from the Set-Cookie headers of its answer.
function readSdkStateCookies(setCookieHeaders) {
  const values = new Map();
  for (const header of setCookieHeaders) {
    const [pair] = header.split(';');
    const separator = pair.indexOf('=');
    if (separator > 0) values.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
  const [stateName, signatureName] = STATE_COOKIE_NAMES;
  const state = values.get(stateName);
  const signature = values.get(signatureName);
  if (!state || !signature) return null;
  return { state, signature };
}

export function createConnectFlow({
  database,
  config,
  origin,
  isReady,
  isAllowedOwner,
  shopify,
  boundedFetch,
  runtimes,
  now,
}) {
  const isSecure = new URL(origin).protocol === 'https:';
  const cookiePrefix = isSecure ? '__Secure-' : '';
  const stateCookieName = `${cookiePrefix}${OAUTH_STATE_COOKIE_SUFFIXES[0]}`;
  const signatureCookieName = `${stateCookieName}${OAUTH_STATE_COOKIE_SUFFIXES[1]}`;
  const bindingCookieName = `${cookiePrefix}${BINDING_COOKIE_BASE}`;
  const callbackUrl = `${origin}${SHOPIFY_CALLBACK_PATH}`;
  const startLimiter = createRateLimiter(START_RATE_LIMIT);

  // SameSite=Lax, because Shopify's redirect is a cross-site navigation.
  function callbackCookie(name, value) {
    return buildCookie({
      name,
      value,
      maxAgeSeconds: PENDING_ATTEMPT_TTL_MS / 1000,
      secure: isSecure,
      path: SHOPIFY_CALLBACK_PATH,
      sameSite: 'Lax',
    });
  }

  /** Restores the SDK's own cookie names; its signature covers "name=value". */
  function buildSdkCookieHeader(request) {
    const state = readCookie(request, stateCookieName, SIGNED_COOKIE_VALUE_PATTERN);
    const signature = readCookie(request, signatureCookieName, SIGNED_COOKIE_VALUE_PATTERN);
    if (!state || !signature) return null;
    const [stateName, signatureName] = STATE_COOKIE_NAMES;
    return `${stateName}=${state}; ${signatureName}=${signature}`;
  }

  // ---- starting -------------------------------------------------------------------------------

  // Returns { status: 'ok', authorization, sdkCookies } or a denial status.
  async function startSdkAuthorization(userAgent) {
    // The SDK reads only the user agent from this request; its URL is never served.
    const sdkRequest = new Request(`${origin}/api/shopify/start`, {
      method: 'POST',
      headers: typeof userAgent === 'string' ? { 'user-agent': userAgent } : {},
    });
    let sdkResponse;
    try {
      sdkResponse = await runWithBoundedFetch(boundedFetch, () =>
        shopify.auth.begin({
          shop: config.store,
          callbackPath: SHOPIFY_CALLBACK_PATH,
          isOnline: false,
          rawRequest: sdkRequest,
        }),
      );
    } catch {
      return { status: 'start_failed' };
    }
    if (sdkResponse.status === 410) return { status: 'unsupported_client' };
    const authorization = parseAuthorizationUrl(sdkResponse.headers.get('location') ?? '', {
      store: config.store,
      clientId: config.clientId,
      callbackUrl,
    });
    const sdkCookies = readSdkStateCookies(sdkResponse.headers.getSetCookie());
    if (sdkResponse.status !== 302 || !authorization || !sdkCookies) {
      return { status: 'start_failed' };
    }
    return { status: 'ok', authorization, sdkCookies };
  }

  /** Starts the SDK flow. Returns { status: 'ok', authorizationUrl, cookies } or a denial. */
  async function begin({ workspaceId, owner, sessionId, userAgent, store }) {
    if (!isReady) return { status: 'setup_required' };
    if (!isAllowedOwner(owner.email)) return { status: 'owner_not_allowed' };
    if (store !== config.store) return { status: 'store_not_allowed' };
    const holder = readLinkByShop(database, config.store);
    if (holder && holder.workspace_id !== workspaceId) return { status: 'store_in_use' };
    if (!startLimiter.consume(workspaceId).allowed) return { status: 'rate_limited' };

    const started = await startSdkAuthorization(userAgent);
    if (started.status !== 'ok') return { status: started.status };
    const { authorization, sdkCookies } = started;

    const bindingSecret = crypto.randomBytes(32).toString('base64url');
    const recorded = createAttempt(database, {
      state: authorization.state,
      bindingSecret,
      workspaceId,
      userId: owner.id,
      sessionId,
      shop: config.store,
      nowMs: now(),
      lifetimeMs: PENDING_ATTEMPT_TTL_MS,
    });
    if (!recorded) return { status: 'busy' };
    return {
      status: 'ok',
      authorizationUrl: authorization.href,
      cookies: [
        callbackCookie(stateCookieName, sdkCookies.state),
        callbackCookie(signatureCookieName, sdkCookies.signature),
        callbackCookie(bindingCookieName, bindingSecret),
      ],
    };
  }

  /** Cookies that end a flow (success or failure) so nothing lingers in the browser. */
  function clearingCookies() {
    return [stateCookieName, signatureCookieName, bindingCookieName].map((name) =>
      callbackCookie(name, ''),
    );
  }

  // ---- finishing ------------------------------------------------------------------------------

  function ownerStillAllowed(attempt) {
    const session = readLiveSession(database, attempt.session_id, now());
    if (!session || session.userId !== attempt.user_id) return false;
    if (!isAllowedOwner(session.email)) return false;
    return workspaceIsOwnedBy(database, attempt.workspace_id, session.userId);
  }

  // Lets the SDK check the signed state and exchange the code. Returns the session, or null.
  async function exchangeCode(request, sdkCookieHeader) {
    const sdkRequest = new Request(`${origin}${request.url}`, {
      headers: {
        cookie: sdkCookieHeader,
        ...forwardedHeaders(request, ['user-agent']),
      },
    });
    try {
      const result = await runWithBoundedFetch(boundedFetch, () =>
        shopify.auth.callback({ expiring: true, rawRequest: sdkRequest }),
      );
      return result.session;
    } catch {
      return null;
    }
  }

  async function installGrant(runtime, attempt, session, startingEpoch) {
    const previous = readLink(database, attempt.workspace_id);
    const claim = claimStore(database, {
      workspaceId: attempt.workspace_id,
      shop: attempt.shop,
      state: 'connected',
      nowMs: now(),
    });
    if (claim !== 'ok') return false;
    const installed = await runtime.manager.installSession(session, startingEpoch);
    if (!installed) {
      restoreLink(database, { workspaceId: attempt.workspace_id, previous, nowMs: now() });
      return false;
    }
    if (!ownerStillAllowed(attempt)) {
      // Signed out while the grant was being written: undo it completely.
      removeLink(database, attempt.workspace_id);
      // The leftover file stays encrypted and unused, but the operator should know about it.
      await runtime.manager.disconnect().catch((error) => {
        logEvent('grant_cleanup_failed', {
          workspaceId: attempt.workspace_id,
          error: error?.name ?? 'Error',
        });
      });
      runtime.cache.clear();
      return false;
    }
    return true;
  }

  /** True only when a grant was stored. Every refusal is the same `false`. */
  async function complete(request) {
    if (!isReady) return false;
    const query = parseQuery(request.url ?? '');
    if (!query || !hasExactCallbackFields(query)) return false;
    const attempt = consumeAttempt(database, query.get('state'));
    if (!attempt) return false;
    if (attempt.expires_at <= now()) return false;
    if (query.get('shop') !== attempt.shop || attempt.shop !== config.store) return false;

    // Stands in for the owner's session cookie, which is not sent here.
    const bindingSecret = readCookie(request, bindingCookieName);
    if (!bindingSecret || !constantTimeEqual(sha256Hex(bindingSecret), attempt.binding_hash)) {
      return false;
    }
    const sdkCookieHeader = buildSdkCookieHeader(request);
    if (!sdkCookieHeader) return false;
    if (!ownerStillAllowed(attempt)) return false;

    const runtime = runtimes.forWorkspace(attempt.workspace_id);
    const startingEpoch = runtime.manager.epoch;
    const session = await exchangeCode(request, sdkCookieHeader);
    if (!session) return false;
    // The code exchange takes network time; sign-out or revocation meanwhile cancels the finish.
    if (!ownerStillAllowed(attempt)) return false;
    return installGrant(runtime, attempt, session, startingEpoch);
  }

  return { begin, complete, clearingCookies };
}

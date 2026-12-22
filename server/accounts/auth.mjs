// Better Auth narrowed to email-code sign-in: invite-only unless the operator opens registration.
import { betterAuth } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins';
import { logEvent } from '../log.mjs';
import { closedRegistration } from './registration.mjs';

export const AUTH_BASE_PATH = '/api/auth';
export const SEND_CODE_PATH = '/email-otp/send-verification-otp';
export const SIGN_IN_PATH = '/sign-in/email-otp';
export const SIGN_OUT_PATH = '/sign-out';
// Set by this server from the socket (or a configured trusted proxy header), never by browsers.
export const CLIENT_IP_HEADER = 'x-selloview-client-ip';

// /get-session is used only by this server's own session lookup, never forwarded from a browser.
const BROWSER_REACHABLE_PATHS = new Set([SEND_CODE_PATH, SIGN_IN_PATH, SIGN_OUT_PATH]);

// These stay off even if the allowlist above regresses.
const DISABLED_PATHS = Object.freeze([
  '/sign-up/email',
  '/sign-in/email',
  '/sign-in/social',
  '/sign-in/anonymous',
  '/link-social',
  '/unlink-account',
  '/list-accounts',
  '/callback/:id',
  '/get-access-token',
  '/refresh-token',
  '/account-info',
  '/update-user',
  '/delete-user',
  '/change-email',
  '/change-password',
  '/set-password',
  '/reset-password',
  '/request-password-reset',
  '/forget-password',
  '/send-verification-email',
  '/verify-email',
  '/list-sessions',
  '/revoke-session',
  '/revoke-sessions',
  '/revoke-other-sessions',
  '/email-otp/verify-email',
  '/email-otp/check-verification-otp',
  '/email-otp/request-password-reset',
  '/email-otp/reset-password',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
  '/forget-password/email-otp',
]);

// Sent after the reply, because a slower or failing answer would tell a stranger who is invited.
// ceiling: sends are not queued, upgrade: queue them if an outage piles them up
async function deliverCode(mailTransport, recipient, code) {
  try {
    await mailTransport.sendSignInCode({ recipient, code });
  } catch (error) {
    logEvent('code_delivery_failed', {
      code: error?.code ?? 'unknown',
      error: error?.name ?? 'Error',
    });
  }
}

const CODE_LENGTH = 8;
const CODE_LIFETIME_SECONDS = 5 * 60;
const CODE_ATTEMPTS = 3;
const SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const SESSION_REFRESH_SECONDS = 24 * 60 * 60;
const RATE_LIMIT_WINDOW_SECONDS = 60;
const RATE_LIMIT_RULES = Object.freeze({
  [SEND_CODE_PATH]: { window: RATE_LIMIT_WINDOW_SECONDS, max: 3 },
  [SIGN_IN_PATH]: { window: RATE_LIMIT_WINDOW_SECONDS, max: 6 },
  [SIGN_OUT_PATH]: { window: RATE_LIMIT_WINDOW_SECONDS, max: 20 },
});

// Stops someone with many addresses from flooding one inbox or guessing codes.
// ceiling: kept in memory, so a restart clears it, upgrade: SQLite if restarts become frequent
const CODE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const CODES_PER_OWNER = 5;
// Lower, so one address cannot use up all codes and lock the owner out.
const CODES_PER_OWNER_AND_ADDRESS = 3;

function createOwnerCodeLimit() {
  const windows = new Map();

  /** Counts one code for this owner and address. False when no more may be sent. */
  return function allowCode(ownerId, address) {
    const now = Date.now();
    let window = windows.get(ownerId);
    if (!window || window.endsAt <= now) {
      window = { endsAt: now + CODE_LIMIT_WINDOW_MS, addresses: [] };
      windows.set(ownerId, window);
    }
    const codesForAddress = window.addresses.filter((other) => other === address).length;
    if (window.addresses.length >= CODES_PER_OWNER) return false;
    if (codesForAddress >= CODES_PER_OWNER_AND_ADDRESS) return false;
    window.addresses.push(address);
    return true;
  };
}

function guardBrowserEndpoints() {
  const allowCode = createOwnerCodeLimit();

  async function isOverOwnerLimit(context) {
    const owner = await context.context.internalAdapter.findUserByEmail(context.body.email);
    if (!owner) return false;
    return !allowCode(owner.user.id, context.request.headers.get(CLIENT_IP_HEADER));
  }

  return createAuthMiddleware(async (context) => {
    if (!context.request) return;
    if (!BROWSER_REACHABLE_PATHS.has(context.path)) {
      throw context.error('NOT_FOUND', { message: 'Not found' });
    }
    // Must run after Better Auth's own limit, or the answers would reveal who has an account.
    if (context.path === SEND_CODE_PATH && (await isOverOwnerLimit(context))) {
      logEvent('code_limit_reached');
      return context.json({ success: true });
    }
  });
}

/** `allowUserCreation` is true only for the operator's invite command. */
export function createAuthOptions({
  database,
  secret,
  origin,
  mailTransport,
  allowUserCreation = false,
  registration = closedRegistration,
}) {
  const isHttps = new URL(origin).protocol === 'https:';
  return {
    appName: 'Selloview',
    baseURL: origin,
    basePath: AUTH_BASE_PATH,
    secret,
    database,
    trustedOrigins: [origin],
    disabledPaths: [...DISABLED_PATHS],
    emailAndPassword: { enabled: false },
    account: { accountLinking: { enabled: false } },
    session: {
      expiresIn: SESSION_LIFETIME_SECONDS,
      updateAge: SESSION_REFRESH_SECONDS,
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: RATE_LIMIT_WINDOW_SECONDS,
      max: 30,
      customRules: RATE_LIMIT_RULES,
    },
    advanced: {
      // Explicit: Better Auth would otherwise skip its origin check when NODE_ENV is "test".
      disableOriginCheck: false,
      disableCSRFCheck: false,
      useSecureCookies: isHttps,
      // Keeps its old name: renaming the session cookie would sign everybody out.
      cookiePrefix: 'metrictv_beta',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'strict', secure: isHttps },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    databaseHooks: {
      user: {
        create: {
          // Only an invited address, or a verified one while registration is open and has room.
          before: async (user) => {
            if (allowUserCreation) return undefined;
            const isVerified = user.emailVerified === true;
            return registration.enabled && isVerified && registration.hasRoom() ? undefined : false;
          },
        },
      },
    },
    hooks: { before: guardBrowserEndpoints() },
    plugins: [
      emailOTP({
        disableSignUp: !registration.enabled,
        otpLength: CODE_LENGTH,
        expiresIn: CODE_LIFETIME_SECONDS,
        allowedAttempts: CODE_ATTEMPTS,
        storeOTP: 'hashed',
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== 'sign-in') return;
          // Not awaited on purpose, see deliverCode.
          deliverCode(mailTransport, email, otp);
        },
      }),
    ],
  };
}

export function createAuth(options) {
  return betterAuth(createAuthOptions(options));
}

/** Deletes expired sessions and sign-in codes, and rate-limit rows older than their window. */
export function purgeExpiredSignInRows(database, nowMs = Date.now()) {
  // Better Auth stores expiry times as ISO text, which sorts like the instants it names.
  const nowIso = new Date(nowMs).toISOString();
  database.prepare('DELETE FROM session WHERE expiresAt <= ?').run(nowIso);
  database.prepare('DELETE FROM verification WHERE expiresAt <= ?').run(nowIso);
  const windowStart = nowMs - RATE_LIMIT_WINDOW_SECONDS * 1000;
  database.prepare('DELETE FROM rateLimit WHERE lastRequest <= ?').run(windowStart);
}

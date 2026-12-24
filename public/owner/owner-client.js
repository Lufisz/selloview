// Same-origin requests only. The CSRF token stays in memory; nothing is put in storage.
import { sendRequest } from '../shared/api-client.js';
import { hasOwn } from '../shared/format.js';
import { PERIODS } from '../shared/periods.js';
import { parseConnection } from './shopify-client.js';

const SESSION_URL = '/api/session';
const REGISTRATION_URL = '/api/registration';
const SETTINGS_URL = '/api/settings';
const SEND_CODE_URL = '/api/auth/email-otp/send-verification-otp';
const SIGN_IN_URL = '/api/auth/sign-in/email-otp';
const SIGN_OUT_URL = '/api/auth/sign-out';
const SCREENS_URL = '/api/screens';
const PAIR_SCREEN_URL = '/api/screens/pair';
const REVOKE_SCREEN_URL = '/api/screens/revoke';

const CODE_PATTERN = /^\d{8}$/;
const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const MAX_EMAIL_LENGTH = 254;
const PAIRING_CODE_PATTERN = /^[A-Z0-9]{8}$/;
const MAX_WEEKLY_GOAL = 10000000000;

export const ERROR_MESSAGES = Object.freeze({
  delivery_not_configured:
    'This server cannot send sign-in codes yet because email delivery is not set up. No code was sent.',
  delivery_failed: 'The code email could not be sent. Please try again later.',
  invalid_code:
    'That code did not work. It may be wrong, used already or expired. Request a new one.',
  rate_limited: 'Too many attempts. Wait a minute and try again.',
  invalid_origin: 'This request was blocked for safety. Reload the page and try again.',
  invalid_csrf: 'Your page was out of date. Reload and try again.',
  unauthenticated: 'You are signed out. Sign in again.',
  conflict: 'Settings were changed elsewhere. Showing the saved choices.',
  offline: 'Could not reach the server. Check your connection and try again.',
  malformed: 'The server returned an unexpected response. Reload the page and try again.',
  invalid_email: 'Enter the email address your invitation was issued for.',
  registration_closed: 'New accounts are not available yet. Existing owners can still sign in.',
  registration_full: 'The beta is at capacity. Existing owners can still sign in.',
  invalid_format: 'Enter the 8-digit code from your email.',
  invalid_goal:
    'Enter a whole amount up to 10 000 000 000, without commas or points. Leave it empty for no goal.',
  invalid_pairing_code:
    'That screen code did not work. Check the code on the TV; it may have expired or been used already.',
  invalid_pairing_format: 'Enter the 8-character code shown on the TV.',
  invalid_name: 'Name the screen with 1 to 40 letters, numbers, spaces or . _ - characters.',
  screen_limit: 'This workspace already has the maximum number of screens. Remove one first.',
  not_found: 'That screen is already gone.',
  setup_required: 'Store connection is not set up on this server yet.',
  owner_not_allowed: 'Store connection is limited to the owner this server is set up for.',
  store_not_allowed: 'This server can connect only one specific store, and this is not it.',
  store_in_use: 'That store is already connected to another Selloview workspace.',
  invalid_store: 'Enter the store address as shown in Shopify, ending in .myshopify.com.',
  start_failed: 'Shopify authorization could not be started. Nothing was changed. Try again.',
  unsupported_client: 'This browser cannot start the Shopify authorization.',
  unsafe_authorize_url:
    'The server returned an unexpected Shopify address, so no redirect was made.',
  disconnect_failed: 'The saved Shopify access could not be removed. Try again.',
});

/** Trimmed lowercase email, or null when it cannot be an address. */
export function parseEmail(text) {
  if (typeof text !== 'string') return null;
  const email = text.trim().toLowerCase();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

/** Eight digits, ignoring spaces, or null. */
export function parseCode(text) {
  if (typeof text !== 'string') return null;
  const code = text.replace(/\s+/g, '');
  return CODE_PATTERN.test(code) ? code : null;
}

function isWeeklyGoal(value) {
  return value === null || (Number.isInteger(value) && value >= 1 && value <= MAX_WEEKLY_GOAL);
}

/** Whole currency units, null when left empty, or undefined when the text is not a valid goal. */
export function parseWeeklyGoal(text) {
  const digits = text.replace(/\s+/g, '');
  if (digits === '') return null;
  if (!/^\d+$/.test(digits)) return undefined;
  const goal = Number(digits);
  return isWeeklyGoal(goal) ? goal : undefined;
}

/** Eight characters, ignoring case, spaces and hyphens, or null. */
export function parsePairingCode(text) {
  if (typeof text !== 'string') return null;
  const code = text.replace(/[\s-]/g, '').toUpperCase();
  return PAIRING_CODE_PATTERN.test(code) ? code : null;
}

export function messageForError(code) {
  return hasOwn(ERROR_MESSAGES, code)
    ? ERROR_MESSAGES[code]
    : 'Something went wrong. Please try again.';
}

export function requestSignInCode(email, fetchImpl = fetch) {
  return sendRequest({ fetchImpl, url: SEND_CODE_URL, body: { email, type: 'sign-in' } });
}

/** Registration is deliberately closed unless the operator enables it, with a cap. */
export function loadRegistrationStatus(fetchImpl = fetch) {
  return sendRequest({ fetchImpl, url: REGISTRATION_URL, method: 'GET' });
}

export function verifySignInCode(email, code, fetchImpl = fetch) {
  return sendRequest({ fetchImpl, url: SIGN_IN_URL, body: { email, otp: code } });
}

export function signOut(csrfToken, fetchImpl = fetch) {
  return sendRequest({ fetchImpl, url: SIGN_OUT_URL, body: {}, csrfToken });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasWorkspaceSettings(value) {
  return (
    isObject(value) &&
    Number.isSafeInteger(value.revision) &&
    value.revision >= 0 &&
    isObject(value.settings) &&
    hasOwn(PERIODS, value.settings.period) &&
    ['light', 'dark'].includes(value.settings.theme) &&
    isWeeklyGoal(value.settings.weeklyGoal)
  );
}

function isOwnerSession(value) {
  return (
    isObject(value) &&
    isObject(value.owner) &&
    parseEmail(value.owner.email) !== null &&
    hasWorkspaceSettings(value.workspace) &&
    typeof value.workspace.name === 'string' &&
    typeof value.csrfToken === 'string' &&
    value.csrfToken.length > 0 &&
    parseConnection(value.storeConnection) !== null
  );
}

function isTimestamp(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isScreen(value) {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.name === 'string' &&
    value.name.length > 0 &&
    isTimestamp(value.pairedAt) &&
    isTimestamp(value.expiresAt) &&
    (value.lastSeenAt === null || isTimestamp(value.lastSeenAt))
  );
}

/** Resolves to {status:'signed-in', session} | {status:'signed-out'} | {status:'error', error}. */
export async function loadOwnerSession(fetchImpl = fetch) {
  const result = await sendRequest({ fetchImpl, url: SESSION_URL, method: 'GET' });
  if (result.status === 401) return { status: 'signed-out' };
  if (!result.ok) return { status: 'error', error: result.error };
  if (!isOwnerSession(result.data)) return { status: 'error', error: 'malformed' };
  return { status: 'signed-in', session: result.data };
}

export async function saveWorkspaceSettings({ csrfToken, settings, revision }, fetchImpl = fetch) {
  const result = await sendRequest({
    fetchImpl,
    url: SETTINGS_URL,
    body: { settings, revision },
    csrfToken,
  });
  // Conflicts also contain saved choices that the page adopts; validate both paths.
  if ((result.ok || result.status === 409) && !hasWorkspaceSettings(result.data)) {
    return { ok: false, error: 'malformed' };
  }
  return result;
}

/** Resolves to {ok: true, screens} or {ok: false, error}. */
export async function loadScreens(fetchImpl = fetch) {
  const result = await sendRequest({ fetchImpl, url: SCREENS_URL, method: 'GET' });
  if (!result.ok) return { ok: false, error: result.error };
  if (
    !isObject(result.data) ||
    !Array.isArray(result.data.screens) ||
    !result.data.screens.every(isScreen)
  ) {
    return { ok: false, error: 'malformed' };
  }
  return { ok: true, screens: result.data.screens };
}

export async function pairScreen({ csrfToken, code, name }, fetchImpl = fetch) {
  const result = await sendRequest({
    fetchImpl,
    url: PAIR_SCREEN_URL,
    body: { code, name },
    csrfToken,
  });
  // The sign-in page has its own wording for invalid_code; keep the two messages apart.
  if (result.error === 'invalid_code') return { ...result, error: 'invalid_pairing_code' };
  return result;
}

export function revokeScreen({ csrfToken, id }, fetchImpl = fetch) {
  return sendRequest({ fetchImpl, url: REVOKE_SCREEN_URL, body: { id }, csrfToken });
}

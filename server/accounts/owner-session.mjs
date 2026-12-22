// The signed-in owner of a request. No owner or workspace id is ever read from the browser.
import crypto from 'node:crypto';
import { fromNodeHeaders } from 'better-auth/node';
import { constantTimeEqual } from '../hashing.mjs';
import { singleHeaderValue } from '../http/static-files.mjs';

/** CSRF token bound to one session. The label must not change, or open pages lose theirs. */
function deriveCsrfToken(secret, sessionId) {
  return crypto.createHmac('sha256', secret).update(`beta-csrf\n${sessionId}`).digest('base64url');
}

export function createOwnerSession({ auth, secret, reply }) {
  async function lookupSession(request) {
    return auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
  }

  function csrfTokenFor(sessionId) {
    return deriveCsrfToken(secret, sessionId);
  }

  function isValidCsrf(request, sessionId) {
    const supplied = singleHeaderValue(request.rawHeaders, 'x-csrf-token');
    return supplied !== null && constantTimeEqual(supplied, csrfTokenFor(sessionId));
  }

  // Returns the session, or null after having sent the denial.
  async function requireCsrfSession(request, response) {
    const sessionData = await lookupSession(request);
    if (!sessionData) {
      reply(response, 401, { error: 'unauthenticated' });
      return null;
    }
    if (!isValidCsrf(request, sessionData.session.id)) {
      reply(response, 403, { error: 'invalid_csrf' });
      return null;
    }
    return sessionData;
  }

  return { lookupSession, requireCsrfSession, csrfTokenFor };
}

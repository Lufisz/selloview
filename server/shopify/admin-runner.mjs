// Authenticated Admin API transport. Collection still uses the same fixed queries and metric code.
import { setTimeout as pause } from 'node:timers/promises';
import { API_VERSION, QUERIES, ShopifyError, extractData, validateStore } from './shop-data.mjs';
import { createShopifyFetch } from './http.mjs';

// Shopify advises waiting a second after it throttles an app: the allowance refills all the time.
// ceiling: 15 s of waiting per query, upgrade: follow the restore rate in Shopify's reply if
// `api_throttled` still shows up in the journal
const THROTTLE_WAITS_MS = [1000, 2000, 4000, 8000];

export function createAdminRunner({ store, connection, fetchImpl = fetch, wait = pause }) {
  validateStore(store);
  const shopifyFetch = createShopifyFetch({ store, fetchImpl });
  const endpoint = `https://${store}/admin/api/${API_VERSION}/graphql.json`;

  async function request(name, variables, forceRefresh) {
    const accessToken = await connection.getAccessToken({ forceRefresh });
    if (typeof accessToken !== 'string' || !accessToken || accessToken.length > 16384) {
      throw new ShopifyError('reauthorization_required');
    }
    const response = await shopifyFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': accessToken },
      body: JSON.stringify({ query: QUERIES[name], variables }),
    });
    return { response, accessToken };
  }

  async function runOnce(name, variables) {
    if (typeof name !== 'string' || !Object.hasOwn(QUERIES, name)) {
      throw new ShopifyError('unknown_query');
    }
    let result = await request(name, variables, false);
    if (result.response.status === 401) result = await request(name, variables, true);
    const { response, accessToken } = result;
    if (response.status === 401 || response.status === 403) {
      await connection.markReauthorizationRequired({ accessToken });
      throw new ShopifyError('reauthorization_required');
    }
    if (response.status === 429) throw new ShopifyError('api_throttled');
    if (!response.ok) throw new ShopifyError('api_error');
    const servedVersion = response.headers.get('x-shopify-api-version');
    if (servedVersion && servedVersion !== API_VERSION) {
      throw new ShopifyError('api_version_mismatch');
    }
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new ShopifyError('bad_output');
    }
    // GraphQL reports a lost permission or a throttled query with HTTP 200.
    if (Array.isArray(payload?.errors)) {
      const hasErrorCode = (code) =>
        payload.errors.some((error) => error?.extensions?.code === code);
      if (hasErrorCode('ACCESS_DENIED')) {
        await connection.markReauthorizationRequired({ accessToken });
        throw new ShopifyError('reauthorization_required');
      }
      if (hasErrorCode('THROTTLED')) throw new ShopifyError('api_throttled');
    }
    return extractData(payload);
  }

  /** Runs one fixed query. A throttled one is repeated after a wait, so earlier pages are kept. */
  return async function run(name, variables = {}) {
    for (const waitMs of THROTTLE_WAITS_MS) {
      try {
        return await runOnce(name, variables);
      } catch (error) {
        if (error.code !== 'api_throttled') throw error;
      }
      await wait(waitMs);
    }
    return runOnce(name, variables);
  };
}

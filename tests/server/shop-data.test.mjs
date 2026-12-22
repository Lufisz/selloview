import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchShopData,
  HISTORY_DAYS,
  MAX_PAGES,
  validateStore,
} from '../../server/shopify/shop-data.mjs';
import { createAdminRunner } from '../../server/shopify/admin-runner.mjs';
import { buildSnapshot } from '../../server/metrics.mjs';

// Deliberately synthetic fixtures, never exported store data.
const SHOP = {
  name: 'Test Shop',
  myshopifyDomain: 'test-shop.myshopify.com',
  currencyCode: 'EUR',
  ianaTimezone: 'Europe/Stockholm',
  plan: { publicDisplayName: 'Basic' },
};
const NOW = new Date('2026-10-21T12:00:00Z');
const LAST_PAGE = { hasNextPage: false, endCursor: null };

function order(number, createdAt, amount) {
  return {
    id: `gid://shopify/Order/${number}`,
    name: `#${number}`,
    createdAt,
    updatedAt: createdAt,
    cancelledAt: null,
    test: false,
    displayFinancialStatus: 'PAID',
    displayFulfillmentStatus: 'FULFILLED',
    currentTotalPriceSet: { shopMoney: { amount, currencyCode: 'EUR' } },
  };
}

// A query runner that answers `shop` and `inventory` with empty data and serves `orders`
// from `ordersForPage(pageIndex)`.
function runnerWithOrderPages(ordersForPage) {
  let pageIndex = 0;
  return async (queryName) => {
    if (queryName === 'shop') return { shop: SHOP };
    if (queryName === 'inventory') return { productVariants: { nodes: [], pageInfo: LAST_PAGE } };
    return { orders: ordersForPage(pageIndex++) };
  };
}

test('store validation', () => {
  assert.equal(validateStore('a-b.myshopify.com'), 'a-b.myshopify.com');
  for (const store of [
    '',
    undefined,
    'evil.com',
    'a.myshopify.com.evil.com',
    'https://a.myshopify.com',
    'a b.myshopify.com',
    '-a.myshopify.com',
  ]) {
    assert.throws(() => validateStore(store), { code: 'invalid_store' }, String(store));
  }
});

test('pagination: multiple pages, dedupe', async () => {
  const run = runnerWithOrderPages((pageIndex) =>
    pageIndex === 0
      ? {
          nodes: [order(1, '2026-10-20T10:00:00Z', '5.00')],
          pageInfo: { hasNextPage: true, endCursor: 'c1' },
        }
      : {
          nodes: [
            order(1, '2026-10-20T10:00:00Z', '5.00'),
            order(2, '2026-10-20T11:00:00Z', '6.00'),
          ],
          pageInfo: LAST_PAGE,
        },
  );
  const data = await fetchShopData(run, NOW);
  assert.equal(data.orders.length, 2);
  assert.equal(data.ordersComplete, true);
});

test('pagination: repeated cursor and page cap flag incomplete', async () => {
  let pagesRequested = 0;
  const repeatedCursor = await fetchShopData(
    runnerWithOrderPages((pageIndex) => {
      pagesRequested++;
      return {
        nodes: [order(pageIndex, '2026-10-20T10:00:00Z', '1.00')],
        pageInfo: { hasNextPage: true, endCursor: 'same' },
      };
    }),
    NOW,
  );
  assert.equal(repeatedCursor.ordersComplete, false);
  assert.equal(pagesRequested, 2, 'stops as soon as a cursor repeats');

  pagesRequested = 0;
  const pageCapped = await fetchShopData(
    runnerWithOrderPages((pageIndex) => {
      pagesRequested++;
      return {
        nodes: [order(pageIndex, '2026-10-20T10:00:00Z', '1.00')],
        pageInfo: { hasNextPage: true, endCursor: `cursor-${pageIndex}` },
      };
    }),
    NOW,
  );
  assert.equal(pageCapped.ordersComplete, false);
  assert.equal(pagesRequested, MAX_PAGES);

  const snapshot = buildSnapshot(pageCapped, NOW);
  assert.equal(snapshot.coverage.ordersComplete, false);
  assert.ok(snapshot.attention.some((item) => item.id === 'orders-incomplete'));
});

test('malformed pagination is a shape error, not a complete result', async () => {
  const goodNode = { id: 'gid://shopify/Order/1' };
  const malformedOrders = [
    { nodes: [goodNode] },
    { nodes: [goodNode], pageInfo: null },
    { nodes: [goodNode], pageInfo: [] },
    { nodes: [goodNode], pageInfo: {} },
    { nodes: [goodNode], pageInfo: { hasNextPage: 'false' } },
    { nodes: [goodNode], pageInfo: { hasNextPage: 0 } },
    { nodes: [goodNode], pageInfo: { hasNextPage: undefined, endCursor: null } },
    { nodes: [goodNode], pageInfo: { hasNextPage: false, endCursor: 7 } },
    { nodes: [{ id: 5 }], pageInfo: LAST_PAGE },
    { nodes: [null], pageInfo: LAST_PAGE },
    { nodes: 'x', pageInfo: LAST_PAGE },
    null,
    [],
  ];
  for (const orders of malformedOrders) {
    await assert.rejects(
      fetchShopData(
        runnerWithOrderPages(() => orders),
        NOW,
      ),
      { code: 'bad_shape' },
      JSON.stringify(orders),
    );
  }

  // hasNextPage with no cursor stays an explicit incomplete result.
  const incomplete = await fetchShopData(
    runnerWithOrderPages(() => ({
      nodes: [goodNode],
      pageInfo: { hasNextPage: true, endCursor: null },
    })),
    NOW,
  );
  assert.equal(incomplete.ordersComplete, false);

  await assert.rejects(
    fetchShopData(async () => ({ shop: [] }), NOW),
    { code: 'bad_shape' },
  );
});

test('the fetched history covers the longest comparison period', async () => {
  const emptyShop = runnerWithOrderPages(() => ({ nodes: [], pageInfo: LAST_PAGE }));
  const orderQueries = [];
  const run = async (queryName, variables) => {
    if (queryName === 'orders') orderQueries.push(variables.query);
    return emptyShop(queryName, variables);
  };
  const data = await fetchShopData(run, NOW);

  const since = new Date(NOW.getTime() - HISTORY_DAYS * 86_400_000);
  assert.deepEqual(orderQueries, [
    `created_at:>=${since.toISOString()} created_at:<=${NOW.toISOString()}`,
  ]);
  // buildSnapshot refuses a window shorter than 2 x 60 days, so this fails if HISTORY_DAYS shrinks.
  assert.doesNotThrow(() => buildSnapshot(data, NOW));
});

test('a store above the order cap keeps its newest orders', async () => {
  const pageSize = 100;
  const total = MAX_PAGES * pageSize + 500;
  const minutesApart = 15; // 10,500 orders over about 109 days
  const oldestFirst = Array.from({ length: total }, (_, index) => {
    const ageMs = (total - index) * minutesApart * 60_000;
    return order(index + 1, new Date(NOW.getTime() - ageMs).toISOString(), '1.00');
  });
  const newestFirst = [...oldestFirst].reverse();

  // Sorts as Shopify does: oldest first unless the query asks for the reverse.
  function answer({ query, variables }) {
    if (query.includes('DashboardShop')) return { shop: SHOP };
    if (query.includes('DashboardInventory')) {
      return { productVariants: { nodes: [], pageInfo: LAST_PAGE } };
    }
    const sorted = query.includes('reverse: true') ? newestFirst : oldestFirst;
    const start = Number(variables.after ?? 0);
    const end = start + pageSize;
    return {
      orders: {
        nodes: sorted.slice(start, end),
        pageInfo: { hasNextPage: end < total, endCursor: String(end) },
      },
    };
  }

  const run = createAdminRunner({
    store: SHOP.myshopifyDomain,
    connection: { getAccessToken: async () => 'synthetic-access-token' },
    fetchImpl: async (url, options) =>
      new Response(JSON.stringify({ data: answer(JSON.parse(options.body)) })),
  });
  const data = await fetchShopData(run, NOW);
  const snapshot = buildSnapshot(data, NOW);

  assert.equal(data.ordersComplete, false, 'the cap is still reported');
  assert.equal(snapshot.recentOrders[0].number, `#${total}`);
  assert.ok(snapshot.periods.today.current.orders > 0, 'today is never cut off');
});

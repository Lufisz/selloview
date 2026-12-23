// The TV loads this module on old browsers: no Object.hasOwn, replaceAll or AbortSignal.timeout.
import { normaliseStore, money, formatTime, formatDateTime } from './format.js';
import { safeShopifyAdminUrl } from './ui.js';
import { BOARD_PERIOD_OPTIONS, PERIODS } from './periods.js';

const STALE_AFTER_MS = 5 * 60 * 1000;
const MAX_ATTENTION_ITEMS = 3;

/** "FULFILLED" or "PARTIALLY_PAID" to "Fulfilled" or "Partially paid". */
export function humanizeStatus(value) {
  return String(value)
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (first) => first.toUpperCase());
}

/** "2026-10-14 to 2026-10-20" to "14 Oct to 20 Oct 2026". Unknown formats are shown unchanged. */
export function formatPeriodLabel(label) {
  const dates = label.split(' to ');
  if (!dates.every((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))) return label;
  for (const date of dates) {
    const instant = new Date(`${date}T12:00:00Z`);
    if (!Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== date) {
      return label;
    }
  }
  return dates
    .map((date, index) => {
      const isLast = index === dates.length - 1;
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'UTC',
        day: 'numeric',
        month: 'short',
        ...(isLast ? { year: 'numeric' } : {}),
      }).format(new Date(`${date}T12:00:00Z`));
    })
    .join(' to ');
}

/** True when the last refresh failed, the server's sync is unhealthy, or the data is over five minutes old. */
function isSnapshotStale(snapshot, unavailableMessage, now) {
  const ageMs = now - Date.parse(snapshot.fetchedAt);
  return Boolean(unavailableMessage) || snapshot.sync.state !== 'ok' || !(ageMs <= STALE_AFTER_MS);
}

/** Warning text for the banner, or '' when everything is fresh and complete. */
export function buildSyncWarning(snapshot, unavailableMessage, now) {
  const messages = [];
  if (isSnapshotStale(snapshot, unavailableMessage, now)) {
    messages.push(
      'Connection interrupted. These are the last successful figures, not current data.',
    );
  }
  if (!snapshot.coverage.ordersComplete || !snapshot.coverage.inventoryComplete) {
    messages.push('Data is incomplete. Totals and alerts may be understated.');
  }
  return messages.join(' ');
}

function buildFootnoteStatus(snapshot, unavailableMessage, now) {
  if (unavailableMessage) return { tone: 'amber', text: 'Connection interrupted' };
  const time = formatTime(snapshot.fetchedAt, snapshot.shop.timeZone);
  return isSnapshotStale(snapshot, unavailableMessage, now)
    ? { tone: 'amber', text: `Last snapshot ${time}` }
    : { tone: '', text: `Updated ${time}` };
}

// The TV shows four columns so they stay readable from across a room; payment is owner detail.
function buildOrderColumns(compact) {
  if (compact) {
    return [
      { label: 'Order' },
      { label: 'Placed' },
      { label: 'Status' },
      { label: 'Value', alignRight: true },
    ];
  }
  return [
    { label: 'Order' },
    { label: 'Placed' },
    { label: 'Payment' },
    { label: 'Fulfillment' },
    { label: 'Value', alignRight: true },
  ];
}

function buildOrderRow(order, { currency, timeZone, storeDomain, compact }) {
  const numberCell = {
    text: order.number,
    kind: 'id',
    href: safeShopifyAdminUrl(order.url, storeDomain),
  };
  const placedCell = { text: formatDateTime(order.createdAt, timeZone), kind: 'muted' };
  const fulfillmentCell = {
    text: humanizeStatus(order.fulfillmentStatus),
    kind: 'status',
    fulfilled: order.fulfillmentStatus === 'FULFILLED',
  };
  const valueCell = {
    text: money(order.amountCents, false, currency),
    kind: 'amount',
    alignRight: true,
  };
  if (compact) return [numberCell, placedCell, fulfillmentCell, valueCell];
  const paymentCell = { text: humanizeStatus(order.paymentStatus) };
  return [numberCell, placedCell, paymentCell, fulfillmentCell, valueCell];
}

function ordersScope({ ordersComplete, historyDays }) {
  return ordersComplete ? `Last ${historyDays} days` : 'Newest orders only';
}

function backlogNote({ backlog, coverage }) {
  return `${backlog.overdueCount} over 24h · ${ordersScope(coverage)}`;
}

function buildOrders(snapshot, compact) {
  const { currency, timeZone } = snapshot.shop;
  const storeDomain = normaliseStore(snapshot.shop.domain) ?? '';
  return {
    title: 'Latest orders',
    note: ordersScope(snapshot.coverage),
    emptyText: 'No non-cancelled, non-test orders in the available history.',
    columns: buildOrderColumns(compact),
    rows: snapshot.recentOrders.map((order) =>
      buildOrderRow(order, { currency, timeZone, storeDomain, compact }),
    ),
  };
}

// With a goal, the backlog has no tile of its own and is listed here instead of the overdue alert.
function selectAlerts(snapshot, weeklyGoal) {
  const { count } = snapshot.backlog;
  if (!weeklyGoal || count === 0) return snapshot.attention;

  const backlogAlert = {
    title: `${count} ${count === 1 ? 'order' : 'orders'} to fulfill`,
    description: backlogNote(snapshot),
    url: `https://${snapshot.shop.domain}/admin/orders`,
  };
  const otherAlerts = snapshot.attention.filter((alert) => alert.id !== 'overdue');
  return [backlogAlert, ...otherAlerts].slice(0, MAX_ATTENTION_ITEMS);
}

function buildAttention(snapshot, weeklyGoal) {
  const storeDomain = normaliseStore(snapshot.shop.domain) ?? '';
  return {
    title: 'Needs attention',
    emptyText: 'No overdue orders or low-stock alerts in the available data.',
    items: selectAlerts(snapshot, weeklyGoal).map((item) => {
      const href = item.url ? safeShopifyAdminUrl(item.url, storeDomain) : '';
      return {
        title: item.title,
        description: item.description,
        tone: 'amber',
        action: href ? { type: 'link', href, label: 'View in Shopify' } : undefined,
      };
    }),
  };
}

function buildChartModel(snapshot, period, currency) {
  const selectedSeries = snapshot.charts[period];
  const config = PERIODS[period].chart;
  const toPoint = (point) => ({ label: point.label, value: point.valueCents });
  return {
    title: config.title,
    ariaLabel: config.ariaLabel,
    legend: config.legend,
    current: selectedSeries.current.map(toPoint),
    previous: selectedSeries.previous.map(toPoint),
    currency,
    axisStep: 100,
    plotStart: 62,
    dotRadius: config.dotRadius,
    emptyText: 'No history available.',
  };
}

function buildBacklogMetric(snapshot) {
  return {
    label: 'To fulfill',
    value: String(snapshot.backlog.count),
    note: backlogNote(snapshot),
  };
}

function buildGoalMetric(snapshot, weeklyGoal) {
  return {
    kind: 'goal',
    label: "This week's goal",
    // Cents divided by whole currency units is already a percentage.
    percent: snapshot.thisWeek.valueCents / weeklyGoal,
    target: `of ${money(weeklyGoal * 100, true, snapshot.shop.currency)}`,
  };
}

function buildMetrics(snapshot, selected, weeklyGoal) {
  const { current, previous } = selected;
  const formatCents = (cents) => money(cents, false, snapshot.shop.currency);
  return [
    {
      label: 'Order value',
      value: formatCents(current.valueCents),
      help: { action: 'definition', label: 'How order value is defined' },
      change: { current: current.valueCents, previous: previous.valueCents },
    },
    {
      label: 'Orders',
      value: String(current.orders),
      change: { current: current.orders, previous: previous.orders },
    },
    {
      label: 'Average order',
      value: formatCents(current.averageCents),
      change: { current: current.averageCents, previous: previous.averageCents },
    },
    weeklyGoal ? buildGoalMetric(snapshot, weeklyGoal) : buildBacklogMetric(snapshot),
  ];
}

/** `compact` drops the payment column for the TV; `weeklyGoal` is in whole currency units. */
export function buildStoreBoardModel({
  snapshot,
  period,
  unavailableMessage,
  now,
  compact = false,
  weeklyGoal = null,
}) {
  const { currency, timeZone } = snapshot.shop;
  const selected = snapshot.periods[period];
  const warning = buildSyncWarning(snapshot, unavailableMessage, now);

  return {
    title: snapshot.shop.name,
    storeDomain: snapshot.shop.domain,
    subtitle: formatPeriodLabel(selected.label),
    periodOptions: BOARD_PERIOD_OPTIONS,
    selectedPeriod: period,
    banner: warning ? { message: warning } : null,
    changeStyle: 'signs',
    metrics: buildMetrics(snapshot, selected, weeklyGoal),
    comparisonText: selected.comparisonLabel,
    chart: buildChartModel(snapshot, period, currency),
    attention: buildAttention(snapshot, weeklyGoal),
    orders: buildOrders(snapshot, compact),
    status: buildFootnoteStatus(snapshot, unavailableMessage, now),
    scope: `${currency} · ${timeZone}`,
  };
}

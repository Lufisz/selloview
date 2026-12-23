// A paired TV is a lower-trust device, so admin links, the shop's domain and customer details are
// removed here on the server instead of being hidden by the page.

function projectOrder(order) {
  return {
    number: order.number,
    createdAt: order.createdAt,
    amountCents: order.amountCents,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
  };
}

/** `logoVersion` is set when the store has a logo the TV can load. */
export function projectBoardForDisplay(snapshot, sync, logoVersion = null) {
  return {
    source: snapshot.source,
    // No domain or plan. Selloview serves the logo itself, so no Shopify address reaches the TV.
    shop: {
      name: snapshot.shop.name,
      currency: snapshot.shop.currency,
      timeZone: snapshot.shop.timeZone,
      plan: null,
      logoVersion,
    },
    fetchedAt: snapshot.fetchedAt,
    coverage: snapshot.coverage,
    periods: snapshot.periods,
    thisWeek: snapshot.thisWeek,
    charts: snapshot.charts,
    recentOrders: snapshot.recentOrders.map(projectOrder),
    // Titles and counts only; the links point into the Shopify admin and stay with the owner.
    attention: snapshot.attention.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description,
    })),
    backlog: snapshot.backlog,
    metricDefinition: snapshot.metricDefinition,
    sync: { state: sync.state, lastSuccessAt: sync.lastSuccessAt },
  };
}

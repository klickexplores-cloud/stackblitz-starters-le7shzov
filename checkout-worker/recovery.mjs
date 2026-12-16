export const never = Number.MAX_SAFE_INTEGER;
const path = 'checkout_health/current';

// Serialize Cron and on-demand verification. Admission verifies this exact
// updateTime atomically with stock. Interrupted work leaves a closed lease.
export async function acquire(store, now, previous = undefined) {
  const prior = previous === undefined ? await store.get(path) : previous;
  if (prior?.data.running && now - prior.data.at < 120000) return null;
  const run = crypto.randomUUID();
  const data = { ...prior?.data, running: true, healthy: false, at: now, run };
  await store.commit([{ path, previous: prior, data }]);
  const lease = await store.get(path);
  return lease?.data.run === run ? lease : null;
}

// A sweep has a fixed horizon. The (time, document name) cursor survives
// deletion or rescheduling of its anchor. New work joins by the next sweep.
async function page(store, collection, field, now, cursor, limit, exclude) {
  const until = cursor?.until ?? now;
  const count = exclude ? limit + 1 : limit;
  let items = await store.due(collection, until, count, field, cursor, true);
  let horizon = until;
  if (!items.length && cursor) {
    horizon = now;
    items = await store.due(collection, now, count, field, null, true);
  }
  const selected = items.filter(row => row.id !== exclude).slice(0,limit);
  const last = selected.at(-1) ?? items.at(-1);
  return { ids: selected.map(item => item.id), cursor: last && items.length === count ? { ...last, until: horizon } : null };
}

export async function schedule(store, now, state) {
  const cursors = state.cursors ?? {};
  const events = await page(store, 'checkout_events', 'nextAt', now, cursors.events, 1);
  const holds = await page(store, 'checkout_orders', 'holdUntil', now, cursors.holds, 1);
  // Two bounded verification slots. Alternate the second lane during a
  // sustained event backlog so ordinary verification cannot starve either.
  const useHold = holds.ids.length && (!events.ids.length || !(state.turn % 2));
  const slots = 2 - events.ids.length - Number(!!useHold);
  const orders = slots ? await page(store, 'checkout_orders', 'nextAt', now, cursors.orders, slots, useHold ? holds.ids[0] : null) : null;
  const ids = new Set([...(useHold ? holds.ids : []), ...(orders?.ids ?? [])]);
  return {
    work: [...Array.from(ids, id => ['checkout_orders', id]), ...events.ids.map(id => ['checkout_events', id])],
    cursors: { events: events.cursor, holds: useHold ? holds.cursor : cursors.holds ?? null,
      orders: orders ? orders.cursor : cursors.orders ?? null },
    turn: (state.turn ?? 0) + 1,
  };
}

export function counters() {
  return { verifiedPayments: 0, verifiedLate: 0, deferred: 0, released: 0,
    initializationExceptions: 0, processingFailures: 0, verificationFailures: 0 };
}

export async function health(store, at, metrics, state, idle = false) {
  const oldest = async (collection, field) => {
    const [row] = await store.due(collection, at, 1, field, null, true);
    return row?.at ?? never;
  };
  const [hold, fault, event, due, exception] = await Promise.all([
    // Empty sweeps already queried both queues. Admission rechecks expired holds.
    idle ? never : oldest('checkout_orders','holdUntil'), oldest('checkout_orders','faultAt'),
    oldest('checkout_events','watchAt'), idle ? never : oldest('checkout_orders','nextAt'),
    oldest('checkout_orders','exceptionAt'),
  ]);
  const healthy = !metrics.processingFailures && hold > at && fault > at && event > at - 180000 && due > at - 120000;
  return { ...state, schema:2, at, healthy, ...metrics, hold, fault, event, due, exception };
}

export async function scheduledRecovery(orders) {
  const {store, now} = orders;
  let lease = await acquire(store, now());
  if (!lease) return;
  const {work, ...state} = await schedule(store, now(), lease.data);
  if (work.length) {
    // Checkpoint before processing. A crash skips no obligation permanently:
    // uncommitted work stays due, and will be visited again after wraparound.
    await store.commit([{ path, previous: lease, data: { ...lease.data, ...state } }]);
    const next = await store.get(path);
    if (next?.data.run !== lease.data.run) return;
    lease = next;
  }
  const data = await orders.runBatch(work, state);
  await store.commit([{ path, previous: lease, data }]);
}

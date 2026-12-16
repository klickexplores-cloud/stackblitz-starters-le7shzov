import { MediaError as CheckoutError } from '../media-worker/firebase.mjs';
import { contact, hash, integer, moveStock, priceCart } from './catalogue.mjs';
import { referenceFormat } from './paystack.mjs';

const paused = Number.MAX_SAFE_INTEGER;
const holdMs = 15 * 60_000;
const pendingRetry = 60_000;
const lateWindow = 7 * 86_400_000;
const orderPath = (id) => 'checkout_orders/' + id;
const refPath = (reference) => 'checkout_refs/' + reference;
const audit = (order, action, at, actor = '') => ({
  path: 'checkout_audit/' + crypto.randomUUID(), data: { order, action, at, actor },
});
const create = (path, data) => ({ path, data });
const write = (previous, data) => ({ path: previous.path, previous, data });

function writeStock(row, lines, direction) {
  const { sizes, variantStock } = moveStock(row.data, lines, direction);
  const data = variantStock ? { sizes, variantStock } : { sizes };
  return { ...write(row, data), mask: Object.keys(data) };
}

function stockImage(data) {
  return { sizes: data.sizes, variantStock: data.variantStock ?? [] };
}

// Accept only canonical UTC transaction completion instants, never created_at.
export function paymentTime(result) {
  const value = result.paid_at;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const ms = Date.parse(value);
  const canonical = value.includes('.') ? value : value.slice(0, -1) + '.000Z';
  if (!Number.isSafeInteger(ms) || new Date(ms).toISOString() !== canonical) return null;
  return result.paidAt === undefined || result.paidAt === value ? ms : null;
}

const delay = (n) => pendingRetry * Math.min(60, 2 ** Math.min(6, n));
function checkAccess(order, now) {
  if (!order || order.revoked || !Number.isSafeInteger(order.guestUntil) || now >= order.guestUntil)
    throw new CheckoutError(404, 'Order not found.');
}

export function guestOrder(order, now = Date.now()) {
  checkAccess(order, now);
  return {
    reference: order.reference, payment: order.payment, fulfillment: order.fulfillment,
    total: order.quote.total, currency: order.quote.currency,
    initialization: order.initialization, released: order.hold === 'released',
    authorization: now < order.expiresAt && order.payment === 'pending' && order.hold === 'held' && !order.cancelRequested ? order.authorization : null,
    cancelRequested: order.cancelRequested, expiresAt: order.expiresAt,
    ...(order.payment === 'paid' ? { purchased: order.quote.lines.map(({ productId, size, colour, quantity }) =>
      ({ productId, size, colour, quantity })) } : {}),
  };
}

async function orderId(secret) {
  if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret)) throw new CheckoutError(404, 'Order not found.');
  return hash(secret);
}

export class Orders {
  constructor(store, provider, now = Date.now) {
    this.store = store;
    this.provider = provider;
    this.now = now;
  }

  async quote(input) {
    const { quote, version } = await priceCart(this.store, input);
    return { ...quote, version };
  }

  async create(input, secret, source, health) {
    const id = await orderId(secret);
    const path = orderPath(id);
    const details = contact(input.contact);
    const fingerprint = await hash(JSON.stringify([input.lines, input.zone, input.version, details]));
    const previous = await this.store.get(path);
    const replay = (row) => {
      checkAccess(row.data, this.now());
      if (row.data.fingerprint !== fingerprint) throw new CheckoutError(409, 'This payment attempt belongs to an earlier checkout. Check its status before starting another.');
      return guestOrder(row.data, this.now());
    };
    if (previous) return replay(previous);

    const now = this.now();
    const rateId = await hash(String(Math.floor(now / 3_600_000)) + ':' + source);
    const ratePath = 'checkout_limits/' + rateId;
    const global = 'checkout_limits/test-' + Math.floor(now / 86_400_000);

    const rates = await Promise.all([ratePath, global].map((key) => this.store.get(key)));
    if ((rates[0]?.data.count ?? 0) >= 10 || (rates[1]?.data.count ?? 0) >= 60) {
      throw new CheckoutError(429, 'Checkout has reached its test limit. Please try later.');
    }
    const { quote, version, products, zone, revision } = await priceCart(this.store, { ...input, city: details.city });
    if (input.version !== version) throw new CheckoutError(409, 'Your order changed. Request a new quote before paying.');
    const locks = await Promise.all(products.map(({ id: productId }) => this.store.get('checkout_stock/' + productId)));
    const reference = 'klick-' + crypto.randomUUID().replaceAll('-', '');
    const productIds = products.map(({ id: productId }) => productId);
    const order = {
      fingerprint, reference, quote, productIds, contact: details,
      payment: 'pending', hold: 'held', fulfillment: 'unfulfilled', authorization: null, cancelRequested: false,
      initialization: 'attempting', guestUntil: now + 86400000, holdUntil: now + holdMs,
      failures: 0, faultAt: paused, permit: crypto.randomUUID(),
      createdAt: now, expiresAt: now + holdMs, nextAt: now + pendingRetry,
    };
    try {
      const changes = products.map((item) => writeStock(item, quote.lines.filter((line) => line.productId === item.id), -1));
      await this.permit(id, order, changes);
      if (health && (this.now() - health.data.at > 180000 ||
        (await this.store.due('checkout_orders', this.now(), 1, 'holdUntil')).length))
        throw new CheckoutError(503, 'Checkout is paused for inventory recovery.');
      await this.store.commit([
        ...[revision, ...(health ? [health] : [])].map((previous) => ({ path: previous.path, previous, verify: true })),
        create(path, order), create(refPath(reference), { orderId: id }),
        { path: zone.path, previous: zone, verify: true },
        ...products.flatMap((item, index) => {
          const lock = locks[index], count = lock?.data.count ?? 0;
          if (!integer(count, 0, 999998)) throw new CheckoutError(409, 'Inventory is being reviewed.');
          return [
            changes[index],
            { path: 'checkout_stock/' + item.id, previous: lock, data: { count: count + 1, orderId: id, phase: 'held' } },
          ];
        }),
        ...[ratePath, global].map((key, index) => ({
          path: key, previous: rates[index], data: { count: (rates[index]?.data.count ?? 0) + 1, createdAt: now },
        })),
        audit(id, 'reserved', now),
      ]);
    } catch (error) {
      if (error.status === 409) {
        const winner = await this.store.get(path);
        if (winner) return replay(winner);
      }
      throw error;
    }
    // One durable attempt per reference. Retry persistence, never the external POST.
    let authorization = null;
    try { authorization = await this.provider.initialize(order); } catch { /* unknown provider outcome */ }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const current = await this.store.get(path);
        const value = current.data;
        if (value.initialization !== 'attempting' || value.hold !== 'held' || value.cancelRequested || this.now() >= value.expiresAt)
          return guestOrder(value, this.now());
        const next = { ...value, authorization, initialization: authorization ? 'ready' : 'uncertain' };
        await this.store.commit([write(current, next), audit(id, 'initialization-' + next.initialization, this.now())]);
        return guestOrder(next, this.now());
      } catch (error) {
        if (attempt === 2) throw new CheckoutError(503, 'Payment setup needs confirmation. Check this order before paying again.');
      }
    }
  }

  // Only the verifier identity may issue immutable, short-lived mutation plans.
  async permit(id, order, changes) {
    const stock = Object.fromEntries(changes.map(({ previous, data }) =>
      [previous.id, { before: stockImage(previous.data), after: stockImage(data) }]));
    await this.store.attest('checkout_permits/' + order.permit, {
      orderId: id, reference: order.reference, quote: order.quote, productIds: order.productIds,
      createdAt: order.createdAt, phase: order.hold, stock, until: Date.now() + 30000,
    });
  }

  async guest(secret, mode) {
    const id = await orderId(secret);
    const row = await this.store.get(orderPath(id));
    checkAccess(row?.data, this.now());
    if (mode === 'cancel' && row.data.hold === 'held' && !row.data.cancelRequested) {
      await this.store.commit([write(row, { ...row.data, cancelRequested: true, authorization: null }), audit(id, 'cancel-requested', this.now())]);
    }
    if (mode !== 'status') await this.reconcile(id);
    return guestOrder((await this.store.get(row.path)).data, this.now());
  }

  async reconcile(id, webhook = false) {
    const row = await this.store.get(orderPath(id));
    if (!row) throw new CheckoutError(404, 'Order not found.');
    const order = row.data;
    if (order.payment === 'paid') return 'verified_paid';
    const reviewing = order.payment === 'review';
    if (reviewing && order.exception === 'late-or-cancelled-payment') return 'verified_late';
    if (reviewing && !webhook) return 'manual_review_required';
    if (!webhook && order.nextAt > this.now()) return 'verification_pending';
    let result;
    try { result = await this.provider.verify(order.reference); } catch { /* keep verification due */ }
    const now = this.now();
    const matches = result?.domain === 'test' && result.reference === order.reference
      && result.amount === order.quote.total && result.currency === 'GHS';
    if (result?.status === 'success') {
      const paidAt = paymentTime(result);
      if (!matches || !integer(result.id, 1, Number.MAX_SAFE_INTEGER) || paidAt === null
        || paidAt < order.createdAt || paidAt > now) {
        return reviewing ? 'manual_review_required' : this.review(row, 'verification-mismatch');
      }
      const claim = 'checkout_paid/' + result.id;
      const existing = await this.store.get(claim);
      if (existing && (existing.data.orderId !== id || existing.data.reference !== order.reference
        || existing.data.amount !== order.quote.total || existing.data.paidAt !== paidAt))
        return reviewing ? 'manual_review_required' : this.review(row, 'payment-already-claimed');
      if (!existing) await this.store.attest(claim, {
        orderId: id, reference: order.reference, amount: result.amount, currency: 'GHS', paidAt, domain: 'test',
      });
      const evidence = { paidAt, providerId: result.id,
        method: ['card','mobile_money'].includes(result.channel) ? result.channel : 'other' };
      if (order.hold !== 'held' || order.cancelRequested || paidAt >= order.expiresAt || this.now() >= order.expiresAt)
        return this.review(row, 'late-or-cancelled-payment', evidence);
      await this.transition(row, { ...evidence, payment: 'paid', hold: 'sold', nextAt: paused }, 'payment-verified');
      return 'verified_paid';
    }
    if (reviewing) return 'manual_review_required';
    if (matches && ['failed', 'abandoned'].includes(result.status)) {
      if (webhook) return this.review(row, 'success-event-conflicts-with-verification');
      if (order.payment === 'pending') {
        await this.transition(row, { hold: 'released', payment: order.cancelRequested ? 'cancelled' : 'failed',
          nextAt: paused }, 'payment-failed');
      }
      return 'verified_failed';
    }
    const failed = !matches || !['pending','ongoing','processing','queued'].includes(result?.status);
    const failures = failed ? order.failures + 1 : 0;
    const retry = {
      failures, faultAt: failed ? Math.min(order.faultAt, now) : paused,
      initialization: order.initialization === 'attempting' ? 'uncertain' : order.initialization,
      nextAt: now + (failed ? delay(failures) : order.hold === 'held' ? pendingRetry : 30 * pendingRetry),
    };
    if (order.hold === 'held' && now >= order.expiresAt) {
      await this.transition(row, { ...retry, hold: 'released', payment: 'pending' }, 'hold-expired-verification-pending');
    } else if (order.hold === 'released' && now >= order.expiresAt + lateWindow && !failed && !webhook) {
      // End routine polling only. A signed success event retains its own queue.
      await this.store.commit([write(row, { ...order, ...retry, nextAt: paused, exception: 'verification-outstanding' }),
        audit(id, 'manual-verification-required', now)]);
    } else {
      if (order.hold === 'held') retry.nextAt = Math.min(order.expiresAt, retry.nextAt);
      await this.store.commit([write(row, { ...order, ...retry })]);
    }
    return 'verification_pending';
  }

  async review(row, exception, evidence = {}) {
    await this.transition(row, { ...evidence, hold: 'released', payment: 'review', exception, nextAt: paused }, exception);
    return evidence.providerId ? 'verified_late' : 'manual_review_required';
  }

  async transition(row, changes, action) {
    const order = row.data;
    const next = { ...order, failures: 0, faultAt: paused, ...changes, authorization: null, holdUntil: paused };
    if (order.hold === 'held' && next.hold === 'released') next.permit = crypto.randomUUID();
    const writes = [write(row, next), audit(row.id, action, this.now())];

    if (order.hold === 'held' && next.hold !== 'held') {
      await Promise.all(order.productIds.map(async (id) => {
        const lock = await this.store.get('checkout_stock/' + id);
        if (!lock || !integer(lock.data.count, 1, 999999)) throw new CheckoutError(409, 'Inventory needs manual review.');
        writes.push(write(lock, { count: lock.data.count - 1, orderId: row.id, phase: next.hold }));
        if (next.hold === 'released') {
          const product = await this.store.get('products/' + id);
          if (!product) throw new CheckoutError(409, 'Inventory needs manual review.');
          writes.push(writeStock(product, order.quote.lines.filter((item) => item.productId === id), 1));
        }
      }));
    }
    if (order.hold === 'held' && next.hold === 'released')
      await this.permit(row.id, next, writes.filter(({ mask }) => mask));
    if (next.hold === 'sold' && this.now() >= order.expiresAt)
      throw new CheckoutError(409, 'Reservation deadline reached. Verification will retry.');
    await this.store.commit(writes);
  }

  async acceptEvent(event) {
    const reference = event?.data?.reference;
    if (event?.event !== 'charge.success' || event.data?.domain !== 'test' || !referenceFormat.test(reference ?? '')) return;
    const mapping = await this.store.get(refPath(reference));
    if (!mapping) throw new CheckoutError(503, 'Payment mapping is unavailable.');
    // Deduplicate by successful-payment topic and server-issued reference, independent of retries.
    const key = await hash('charge.success:' + reference);
    const path = 'checkout_events/' + key;
    if (await this.store.get(path)) return;
    try { await this.store.commit([create(path, { orderId: mapping.data.orderId, nextAt: this.now(), receivedAt: this.now(), attempts: 0 })]); }
    catch (error) { if (error.status !== 409 || !await this.store.get(path)) throw error; }
  }

  async processItem(collection, id) {
    const event = collection === 'checkout_events';
    const row = await this.store.get(collection + '/' + id);
    if (!row || row.data.nextAt > this.now()) return false;
    const attempts = (event ? row.data.attempts : row.data.failures) + 1;
    try {
      const outcome = await this.reconcile(event ? row.data.orderId : id, event);
      if (!event) return true;
      if (outcome === 'verified_paid' || outcome === 'verified_late') {
        await this.store.commit([write(row, { ...row.data, nextAt: paused, acceptedAt: row.data.receivedAt, receivedAt: paused, processedAt: this.now(), outcome })]);
        return true;
      }
      // Even staff escalations retain a bounded verification retry.
    } catch {
      if (!event) {
        await this.store.commit([write(row, { ...row.data, failures: attempts,
          faultAt: Math.min(this.now(), row.data.faultAt), nextAt: this.now() + delay(attempts) })]);
        return false;
      }
    }
    await this.store.commit([write(row, { ...row.data, attempts, nextAt: this.now() + delay(attempts) })]);
    return false;
  }

  async recover(turn = 0) {
    let progressed = 0, failed = 0;
    // Look ahead past unwritable rows. Rotate the second slot if even backoff writes fail.
    const events = await this.store.due('checkout_events', this.now(), 12);
    const orders = await this.store.due('checkout_orders', this.now(), 12);
    for (const [collection, ids, capacity] of [
      ['checkout_orders', orders, events.length ? 1 : 2], ['checkout_events', events, 1],
    ]) {
      if (ids.length > capacity) {
        const index = capacity - 1 + (turn % (ids.length - capacity + 1));
        ids[capacity - 1] = ids[index];
      }
      for (const id of ids.slice(0, capacity)) {
        try {
          if (await this.processItem(collection, id)) progressed++;
          else failed++;
        } catch { failed++; }
      }
    }
    const oldest = async (collection, field, cutoff) => {
      const [id] = await this.store.due(collection, cutoff, 1, field);
      return id ? (await this.store.get(collection + '/' + id))?.data[field] ?? 0 : paused;
    };
    const at = this.now();
    const [hold, fault, event, due] = await Promise.all([
      oldest('checkout_orders','holdUntil',at), oldest('checkout_orders','faultAt',at),
      oldest('checkout_events','receivedAt',at), oldest('checkout_orders','nextAt',at),
    ]);
    const healthy = !failed && hold > at && fault > at && event > at - 180000 && due > at - 120000;
    return { at, healthy, progressed, failed, hold, fault, event, due, turn: turn + 1 };
  }
}

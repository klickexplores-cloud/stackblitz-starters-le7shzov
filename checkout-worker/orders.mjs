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

export function guestOrder(order) {
  return {
    reference: order.reference, payment: order.payment, fulfillment: order.fulfillment,
    total: order.quote.total, currency: order.quote.currency,
    authorization: order.payment === 'pending' && order.hold === 'held' && !order.cancelRequested ? order.authorization : null,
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

  async create(input, secret, source) {
    const id = await orderId(secret);
    const path = orderPath(id);
    const details = contact(input.contact);
    const fingerprint = await hash(JSON.stringify([input.lines, input.zone, input.version, details]));
    const previous = await this.store.get(path);
    const replay = (row) => {
      if (row.data.fingerprint !== fingerprint) throw new CheckoutError(409, 'This payment attempt belongs to an earlier checkout. Check its status before starting another.');
      return guestOrder(row.data);
    };
    if (previous) return replay(previous);
    const { quote, version, products, zone } = await priceCart(this.store, { ...input, city: details.city });
    if (input.version !== version) throw new CheckoutError(409, 'Your order changed. Request a new quote before paying.');
    const now = this.now();
    const rateId = await hash(String(Math.floor(now / 3_600_000)) + ':' + source);
    const ratePath = 'checkout_limits/' + rateId;
    const global = 'checkout_limits/test-' + Math.floor(now / 86_400_000);
    const locks = await Promise.all(products.map(({ id: productId }) => this.store.get('checkout_stock/' + productId)));
    const rates = await Promise.all([ratePath, global].map((key) => this.store.get(key)));
    if ((rates[0]?.data.count ?? 0) >= 10 || (rates[1]?.data.count ?? 0) >= 60) {
      throw new CheckoutError(429, 'Checkout has reached its test limit. Please try later.');
    }
    const reference = 'klick-' + crypto.randomUUID().replaceAll('-', '');
    const productIds = products.map(({ id: productId }) => productId);
    const order = {
      fingerprint, reference, quote, productIds, contact: details,
      payment: 'pending', hold: 'held', fulfillment: 'unfulfilled', authorization: null, cancelRequested: false,
      createdAt: now, expiresAt: now + holdMs, nextAt: now + pendingRetry,
    };
    try {
      await this.store.commit([
        create(path, order), create(refPath(reference), { orderId: id }),
        { path: zone.path, previous: zone, verify: true },
        ...products.flatMap((item, index) => {
          const lock = locks[index], count = lock?.data.count ?? 0;
          if (!integer(count, 0, 999998)) throw new CheckoutError(409, 'Inventory is being reviewed.');
          return [
            writeStock(item, quote.lines.filter((line) => line.productId === item.id), -1),
            { path: 'checkout_stock/' + item.id, previous: lock, data: { count: count + 1, orderId: id } },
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
    // This request owns the only initialization attempt. Ambiguous provider responses
    // are reconciled by reference and never initialize another payment automatically.
    try {
      const authorization = await this.provider.initialize(order);
      const current = await this.store.get(path);
      if (current.data.payment === 'pending' && current.data.hold === 'held' && !current.data.cancelRequested) {
        await this.store.commit([write(current, { ...current.data, authorization })]);
        return guestOrder({ ...current.data, authorization });
      }
      return guestOrder(current.data);
    } catch {
      return guestOrder(order);
    }
  }

  async guest(secret, mode) {
    const id = await orderId(secret);
    const row = await this.store.get(orderPath(id));
    if (!row) throw new CheckoutError(404, 'Order not found.');
    if (mode === 'cancel' && row.data.hold === 'held' && !row.data.cancelRequested) {
      await this.store.commit([write(row, { ...row.data, cancelRequested: true, authorization: null }), audit(id, 'cancel-requested', this.now())]);
    }
    if (mode !== 'status') await this.reconcile(id);
    return guestOrder((await this.store.get(row.path)).data);
  }

  async reconcile(id, webhook = false) {
    const row = await this.store.get(orderPath(id));
    if (!row) throw new CheckoutError(404, 'Order not found.');
    const order = row.data, now = this.now();
    if (['paid', 'review'].includes(order.payment) || !webhook && order.nextAt > now) return;
    let result;
    try { result = await this.provider.verify(order.reference); } catch (error) {
      if (order.hold === 'held' && order.expiresAt <= now) {
        return this.transition(row, { hold: 'released', payment: order.cancelRequested ? 'cancelled' : 'expired',
          nextAt: now + 30 * pendingRetry }, 'expired');
      }
      if (webhook) throw error;
      if (order.hold === 'released' && now > order.expiresAt + lateWindow) {
        await this.store.commit([write(row, { ...order, nextAt: paused })]);
      } else {
        await this.store.commit([write(row, { ...order, nextAt: now + (order.hold === 'held' ? pendingRetry : 30 * pendingRetry) })]);
      }
      return;
    }
    if (result?.status === 'success') {
      if (result.domain !== 'test' || result.reference !== order.reference || result.amount !== order.quote.total
        || result.currency !== 'GHS' || !integer(result.id, 1, Number.MAX_SAFE_INTEGER)) {
        // An unexpected provider response requires staff review and cannot fulfill the order.
        if (order.hold === 'held') {
          return this.transition(row, { hold: 'released', payment: 'review', exception: 'verification-mismatch', nextAt: paused }, 'verification-mismatch');
        }
        return this.transition(row, { payment: 'review', exception: 'verification-mismatch', nextAt: paused }, 'verification-mismatch');
      }
      const paymentClaim = 'checkout_paid/' + result.id;
      const existing = await this.store.get(paymentClaim);
      if (existing && existing.data.orderId !== id) {
        return this.transition(row, { hold: 'released', payment: 'review', exception: 'payment-already-claimed', nextAt: paused }, 'payment-already-claimed');
      }
      const onTime = order.hold === 'held' && order.expiresAt > now && !order.cancelRequested;
      return this.transition(row, {
        hold: onTime ? 'sold' : 'released', payment: onTime ? 'paid' : 'review',
        exception: onTime ? '' : 'late-or-cancelled-payment', paidAt: now, nextAt: paused,
        method: ['card', 'mobile_money'].includes(result.channel) ? result.channel : 'other',
        providerId: result.id,
      }, onTime ? 'payment-verified' : 'late-payment-review', existing ? null : create(paymentClaim, { orderId: id, reference: order.reference }));
    }
    if (result?.reference === order.reference && result.domain === 'test' && ['failed', 'abandoned'].includes(result.status) && order.hold === 'held') {
      return this.transition(row, { hold: 'released', payment: order.cancelRequested ? 'cancelled' : 'failed',
        nextAt: now + 30 * pendingRetry }, 'payment-failed');
    }
    if (order.hold === 'held' && order.expiresAt <= now) {
      return this.transition(row, { hold: 'released', payment: order.cancelRequested ? 'cancelled' : 'expired',
        nextAt: now + 30 * pendingRetry }, 'expired');
    }
    if (webhook) throw new CheckoutError(503, 'Payment verification is pending.');
    const nextAt = order.hold === 'held' ? now + pendingRetry : now > order.expiresAt + lateWindow ? paused : now + 30 * pendingRetry;
    return this.store.commit([write(row, { ...order, nextAt })]);
  }

  async transition(row, changes, action, paymentClaim) {
    const order = row.data;
    const next = { ...order, ...changes, authorization: null };
    const writes = [write(row, next), audit(row.id, action, this.now())];
    if (paymentClaim) writes.push(paymentClaim);
    if (order.hold === 'held' && next.hold !== 'held') {
      await Promise.all(order.productIds.map(async (id) => {
        const lock = await this.store.get('checkout_stock/' + id);
        if (!lock || !integer(lock.data.count, 1, 999999)) throw new CheckoutError(409, 'Inventory needs manual review.');
        writes.push(write(lock, { count: lock.data.count - 1, orderId: row.id }));
        if (next.hold === 'released') {
          const product = await this.store.get('products/' + id);
          if (!product) throw new CheckoutError(409, 'Inventory needs manual review.');
          writes.push(writeStock(product, order.quote.lines.filter((item) => item.productId === id), 1));
        }
      }));
    }
    await this.store.commit(writes);
  }

  async acceptEvent(event) {
    const reference = event?.data?.reference;
    if (event?.event !== 'charge.success' || event.data?.domain !== 'test' || !referenceFormat.test(reference ?? '')) return;
    const mapping = await this.store.get(refPath(reference));
    if (!mapping) return;
    // Deduplicate by successful-payment topic and server-issued reference, independent of retries.
    const key = await hash('charge.success:' + reference);
    const path = 'checkout_events/' + key;
    if (await this.store.get(path)) return;
    try { await this.store.commit([create(path, { orderId: mapping.data.orderId, nextAt: this.now(), attempts: 0 })]); }
    catch (error) { if (error.status !== 409 || !await this.store.get(path)) throw error; }
  }

  async recover() {
    // Each invocation has fixed queue and subrequest bounds. A durable item remains
    // eligible if this invocation ends before verification or the final commit.
    for (const key of await this.store.due('checkout_events', this.now(), 1)) {
      const row = await this.store.get('checkout_events/' + key);
      if (!row || row.data.nextAt > this.now()) continue;
      try {
        await this.reconcile(row.data.orderId, true);
        await this.store.commit([write(row, { ...row.data, nextAt: paused, processedAt: this.now() })]);
      } catch {
        await this.store.commit([write(row, { ...row.data, attempts: row.data.attempts + 1, nextAt: this.now() + 5 * pendingRetry })]).catch(() => {});
      }
    }
    for (const id of await this.store.due('checkout_orders', this.now(), 1)) await this.reconcile(id).catch(() => {});
  }
}

import { collection, limit, orderBy, query, startAfter, where, type Firestore, type QueryDocumentSnapshot } from 'firebase/firestore';

export const queues = ['Orders', 'Payment exceptions', 'Notifications', 'Overdue stock', 'Refund review'] as const;
export type Queue = typeof queues[number];
export const pageSize = 25;
export function orderQuery(database: Firestore, view: Queue, reference: string, payment: string, fulfillment: string,
  cursor?: QueryDocumentSnapshot, now = Date.now()) {
  const orders = collection(database, 'checkout_orders');
  const page = [...(cursor ? [startAfter(cursor)] : []), limit(pageSize + 1)];
  if (reference) return query(orders, where('reference','==',reference), limit(2));
  switch (view) {
    case 'Payment exceptions': return query(orders, where('exceptionAt','<',Number.MAX_SAFE_INTEGER), orderBy('exceptionAt'), ...page);
    case 'Notifications': return query(collection(database,'checkout_events'), where('receivedAt','<',Number.MAX_SAFE_INTEGER), orderBy('receivedAt'), ...page);
    case 'Overdue stock': return query(orders, where('holdUntil','<=',now), orderBy('holdUntil'), ...page);
    case 'Refund review': return query(orders, where('refundReview','==',true), ...page);
    default: return query(orders, ...(payment ? [where('payment','==',payment)] : []),
      ...(fulfillment ? [where('fulfillment','==',fulfillment)] : []),
      ...(!payment && !fulfillment ? [orderBy('createdAt','desc')] : []), ...page);
  }
}

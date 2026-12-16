import { Timestamp, documentId, collection, limit, orderBy, query, startAfter, where, type Firestore, type QueryDocumentSnapshot } from 'firebase/firestore';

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

// Old Worker entries use epoch milliseconds. Firestore groups different
// field types, so page each type separately before merging chronologically.
export type AuditCursor = { current?: QueryDocumentSnapshot; legacy?: QueryDocumentSnapshot };
export function auditQuery(database: Firestore, order: string, kind: keyof AuditCursor, cursor?: AuditCursor) {
  const after = cursor?.[kind];
  return query(collection(database,'checkout_audit'), where('order','==',order),
    where('at','>=',kind === 'current' ? Timestamp.fromMillis(0) : 0),
    where('at','<=',kind === 'current' ? new Timestamp(253402300799,999999999) : 253402300799999),
    orderBy('at','desc'), orderBy(documentId(),'desc'),
    ...(after ? [startAfter(after)] : []), limit(pageSize + 1));
}

export function mergeAudit(current: QueryDocumentSnapshot[], legacy: QueryDocumentSnapshot[], cursor?: AuditCursor) {
  const instant = (doc: QueryDocumentSnapshot): Timestamp => {
    const at = doc.get('at', {serverTimestamps:'estimate'});
    return typeof at === 'number' ? Timestamp.fromMillis(at) : at;
  };
  const merged = [...current,...legacy].sort((a,b) => {
    const left = instant(a), right = instant(b);
    return right.seconds - left.seconds || right.nanoseconds - left.nanoseconds ||
      (a.id === b.id ? 0 : a.id > b.id ? -1 : 1);
  });
  const entries = merged.slice(0,pageSize);
  const next = { ...cursor };
  for (const entry of entries) next[current.includes(entry) ? 'current' : 'legacy'] = entry;
  return { entries, next: merged.length > pageSize ? next : undefined };
}

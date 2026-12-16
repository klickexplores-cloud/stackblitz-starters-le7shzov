import { useEffect, useState, type FormEvent } from 'react';
import { auditQuery, mergeAudit, type AuditCursor, orderQuery, queues, pageSize, type Queue } from '../../services/orderQueues';
import { Timestamp, getCountFromServer, type QueryDocumentSnapshot, collection, doc, getDocs, limit, onSnapshot, query, runTransaction, serverTimestamp, where } from 'firebase/firestore';
import { auth } from '../../lib/firebase';
import { money } from '../../lib/format';
import { adminButton, adminInput, adminPrimary, useAdmin } from './AdminShell';

type RecordData = Record<string, unknown>;
const record = (value: unknown): RecordData => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const amount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? money(value / 100) : '—';
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const date = (value: unknown) => typeof value === 'number' && value > 0 && value < 8640000000000000 ? new Date(value).toLocaleString('en-GH', { timeZone: 'Africa/Accra' }) : '—';
const title = (value: unknown) => text(value).replaceAll('-', ' ') || '—';
const nextActions: Record<string, string | undefined> = {
  unfulfilled: 'processing', processing: 'dispatched', dispatched: 'delivered',
};

type Entry = { id: string; data: RecordData };
const statuses = ['pending', 'paid', 'review', 'failed', 'expired', 'cancelled'];

export default function AdminOrders() {
  const { database } = useAdmin();
  const [health, setHealth] = useState<RecordData>({});
  const [clock, setClock] = useState(Date.now);
  const [orders, setOrders] = useState<QueryDocumentSnapshot[]>([]);
  const [view,setView] = useState<Queue>('Orders');
  const [pages,setPages] = useState<QueryDocumentSnapshot[]>([]);
  const [reference,setReference] = useState('');
  const [fulfillment,setFulfillment] = useState('');
  const [entry,setEntry] = useState<Entry>();
  const [counts,setCounts] = useState('');
  const [listError,setListError] = useState(false);
  const [note,setNote] = useState('');
  const [historyPages,setHistoryPages] = useState<AuditCursor[]>([]);
  const [nextHistory,setNextHistory] = useState<AuditCursor>();
  const [zones, setZones] = useState<Entry[]>([]);
  const [selected, setSelected] = useState('');
  const [history, setHistory] = useState<Entry[]>([]);
  const [locks, setLocks] = useState<Entry[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [zoneEdit, setZoneEdit] = useState<Entry>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const wrapped = (item: { id: string; data: () => unknown }) => ({ id: item.id, data: record(item.data()) });

  useEffect(() => {
    const fail = () => { setEntry(undefined); setOrders([]); setZones([]); setHistory([]); setLocks([]); setError('Orders could not be read. Check your administrator access.'); setLoading(false); };
    const cancelZones = onSnapshot(query(collection(database, 'checkout_zones'), limit(30)), (list) => setZones(list.docs.map(wrapped)), fail);
    const cancelHealth = onSnapshot(doc(database, 'checkout_health/current'), (snapshot) => setHealth(record(snapshot.data())), () => setHealth({}));
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => { window.clearInterval(timer); cancelHealth(); cancelZones(); };
  }, [database]);

  const cutoff = view === 'Overdue stock' ? Math.floor(clock / 60000) * 60000 : 0;
  useEffect(() => {
    setLoading(true); setListError(false); setOrders([]);
    return onSnapshot(orderQuery(database,view,reference,filter,fulfillment,pages.at(-1),cutoff),
      list => { setOrders(list.docs); setLoading(false); },
      () => { setOrders([]); setEntry(undefined); setLoading(false); setListError(true); });
  }, [database,view,reference,filter,fulfillment,pages,cutoff]);

  function resetList() {
    setPages([]); setSelected(''); setNote(''); setEntry(undefined); setReference(''); setSearch('');
  }

  async function countOpen() {
    try {
      const [pending,events] = await Promise.all([
        getCountFromServer(query(collection(database,'checkout_orders'),where('payment','==','pending'))),
        getCountFromServer(query(collection(database,'checkout_events'),where('receivedAt','<',Number.MAX_SAFE_INTEGER))),
      ]);
      setCounts(pending.data().count + ' pending orders · ' + events.data().count + ' unresolved notifications · ' + date(Date.now()));
    } catch { setCounts('Counts unavailable. Check administrator access.'); }
  }

  useEffect(() => {
    if (!selected) return;
    const fail = () => { setEntry(undefined); setHistory([]); setLocks([]); setError('Order details unavailable. Check your administrator access.'); };
    return onSnapshot(doc(database,'checkout_orders',selected), snap => {
      if (snap.exists()) setEntry(wrapped(snap)); else fail();
    }, fail);
  },[database,selected]);

  useEffect(() => {
    if (!selected) return;
    const cursor = historyPages.at(-1);
    setNextHistory(undefined);
    setHistory([]);
    const results: Partial<Record<keyof AuditCursor, QueryDocumentSnapshot[]>> = {};
    let failed = false;
    const unsubscribe = (['current','legacy'] as const).map(kind =>
      onSnapshot(auditQuery(database,selected,kind,cursor), list => {
        results[kind] = list.docs;
        if (failed || !results.current || !results.legacy) return;
        const page = mergeAudit(results.current, results.legacy, cursor);
        setHistory(page.entries.map(wrapped));
        setNextHistory(page.next);
      }, () => {
        failed = true;
        setHistory([]); setNextHistory(undefined); setError('Order history is unavailable.');
      }));
    return () => unsubscribe.forEach(stop => stop());
  },[database,selected,historyPages]);

  useEffect(() => {
    let active = true;
    const ids = entry?.data.productIds;
    if (Array.isArray(ids) && ids.length && ids.length <= 3 && ids.every(id => typeof id === 'string' && /^[A-Za-z0-9._~-]{1,150}$/.test(id))) {
      void getDocs(query(collection(database,'checkout_stock'),where('__name__','in',ids as string[]),limit(3)))
        .then(list => { if (active) setLocks(list.docs.map(wrapped)); }).catch(() => { if (active) setLocks([]); });
    }
    return () => { active = false; };
  },[database,entry]);

  const quote = record(entry?.data.quote);
  const customer = record(entry?.data.contact);
  const lines = Array.isArray(quote.lines) ? quote.lines.map(record) : [];
  const action = entry?.data.payment === 'paid' ? nextActions[text(entry.data.fulfillment)] : undefined;
  async function updateOrder(next: string) {
    const actor = auth?.currentUser?.uid;
    const resolving = ['resolve-exception','close-refund-review'].includes(next);
    if (resolving && note.trim().length < 5) { setError('Record the investigation outcome first.'); return; }
    if (!entry || !actor || busy || !window.confirm('Confirm ' + title(next) + ' for ' + text(entry.data.reference) + '?')) return;
    const changes: Record<string,RecordData> = {
      'refund-review':{refundReview:true}, 'close-refund-review':{refundReview:false},
      'resolve-exception':{exceptionResolved:true,exceptionAt:Number.MAX_SAFE_INTEGER},
      'revoke-session':{revoked:true}, 'cancel-requested':{cancelRequested:true,authorization:null},
    };
    setBusy(true); setError(''); setMessage('');
    try {
      await runTransaction(database, async (transaction) => {
        const order = doc(database, 'checkout_orders', entry.id);
        const latest = (await transaction.get(order)).data();
        if (!latest || ['staffEvent','payment','fulfillment','hold','refundReview','cancelRequested','revoked','exception','exceptionAt','lastAttempt']
          .some(key => latest[key] !== entry.data[key])) throw new Error('The order changed. Review it again.');
        const audit = doc(collection(database, 'checkout_audit'));
        transaction.update(order, {staffEvent:audit.id, ...(changes[next] ?? {fulfillment:next})});
        transaction.set(audit, {order:entry.id, action:next, actor, at:serverTimestamp(), ...(resolving ? {note:note.trim()} : {})});
      });
      setNote('');
      setMessage(resolving ? 'Investigation recorded. No money was moved. Payment verification continues.'
        : changes[next] ? title(next) + ' recorded.' : 'Fulfillment updated.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The order could not be updated.'); }
    finally { setBusy(false); }
  }

  async function saveZone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const id = text(fields.get('slug')).trim();
    const label = text(fields.get('label')).trim();
    const cities = [...new Set(text(fields.get('cities')).split(',').map((value) => value.trim().toLowerCase()).filter(Boolean))];
    const fee = Math.round(Number(fields.get('fee')) * 100);
    const freeAbove = Math.round(Number(fields.get('freeAbove')) * 100);
    if (!/^[a-z0-9-]{1,48}$/.test(id) || !label || !cities.length || cities.length > 12 || cities.some((city) => city.length > 80) || ![fee, freeAbove].every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 5000000)) {
      setError('Enter a valid zone, delivery fee and free-delivery threshold.');
      return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      await runTransaction(database, async (transaction) => {
        const ref = doc(database, 'checkout_zones', id);
        const existing = (await transaction.get(ref)).data();
        if (zoneEdit ? !existing || ['label', 'cities', 'fee', 'freeAbove', 'enabled'].some((key) => JSON.stringify(existing[key]) !== JSON.stringify(zoneEdit.data[key])) : !!existing) {
          throw new Error('That zone changed or already exists. Open the latest version before saving.');
        }
        if (!zoneEdit && zones.length >= 30) throw new Error('The test environment supports at most 30 zones.');
        transaction.set(doc(database, 'checkout_config/zones'), { updated: serverTimestamp() });
        transaction.set(ref, { label, cities, fee, freeAbove, enabled: fields.get('enabled') === 'on' });
      });
      setZoneEdit(undefined); setMessage('Delivery zone saved.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The zone could not be saved.'); }
    finally { setBusy(false); }
  }

  return <div className="space-y-6">
    <h1 className="text-4xl">Orders</h1>
    <p role="status" className="break-words text-sm">
      Recovery {health.healthy === true && clock - number(health.at) <= 180000 ? 'operational' : 'paused or awaiting checks'} · Last check {date(health.at)}
      {' · '}Last batch · Verified {number(health.verifiedPayments)} · Verified late {number(health.verifiedLate)}
      {' · '}Deferred {number(health.deferred)} · Stock released {number(health.released)} · Setup escalations {number(health.initializationExceptions)}
      {' · '}Verification failures {number(health.verificationFailures)} · Processing failures {number(health.processingFailures)}
      {number(health.exception) > 0 && number(health.exception) <= clock && ' · Oldest investigation ' + date(health.exception)}
      {number(health.hold) > 0 && number(health.hold) <= clock && ' · Oldest overdue reservation ' + date(health.hold)}
      {number(health.fault) > 0 && number(health.fault) <= clock && ' · Verification issue since ' + date(health.fault)}
      {number(health.event) > 0 && number(health.event) <= clock && ' · Notification processing due since ' + date(health.event)}
    </p>
    {error && <p role="alert" className="text-sm text-burgundy">{error}</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    <section className="space-y-4 rounded-xl bg-white p-4 sm:p-6" aria-label="Order overview">
      <div className="flex flex-wrap items-center gap-2">
        {queues.map(label => <button key={label} aria-pressed={view === label && !reference}
          className={view === label && !reference ? adminPrimary : adminButton}
          onClick={() => { resetList(); setView(label); setFilter(''); setFulfillment(''); }}>{label}</button>)}
      </div>
      <div className="text-sm"><button className={adminButton} onClick={() => void countOpen()}>Count unresolved payments</button> {counts}</div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault(); resetList(); setReference(search.trim()); setSearch(search.trim());
      }}>
        <label className="min-w-0 flex-1 text-sm">Exact order reference<input type="search" className={adminInput} required maxLength={100}
          value={search} onChange={event => setSearch(event.target.value)} /></label>
        <button className={adminButton}>Find order</button>
      </form>
      {view === 'Orders' && !reference && <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Payment status<select className={adminInput} value={filter} onChange={event => {resetList(); setFilter(event.target.value);}}>
          <option value="">All statuses</option>{statuses.map(status => <option key={status}>{status}</option>)}
        </select></label>
        <label className="text-sm">Fulfillment status<select className={adminInput} value={fulfillment} onChange={event => {resetList(); setFulfillment(event.target.value);}}>
          <option value="">All stages</option>{['unfulfilled','processing','dispatched','delivered'].map(status => <option key={status}>{status}</option>)}
        </select></label>
      </div>}
      {listError ? <p role="alert">Cannot load this queue. Check access and indexes.</p> : loading ? <p role="status">Loading orders…</p>
        : !orders.length && <p>No matching orders.</p>}
      <ul className="divide-y divide-ink/10">
        {orders.slice(0,pageSize).map(snapshot => {
          const data = record(snapshot.data());
          const notification = !reference && view === 'Notifications';
          const id = notification ? text(data.orderId) : snapshot.id;
          return <li key={snapshot.id}><button disabled={!id || id.includes('/')} className="w-full break-words py-3 text-left text-sm hover:text-burgundy"
            aria-pressed={selected === id} onClick={() => {
              if (selected === id) return;
              setEntry(undefined); setNote(''); setMessage(''); setHistory([]); setHistoryPages([]); setLocks([]); setSelected(id);
            }}>
            <span className="block font-medium">{notification ? 'Unresolved payment notification' : text(data.reference) || 'Order requiring review'}</span>
            {notification ? 'Received ' + date(data.receivedAt) + ' · Retry ' + date(data.nextAt)
              : [date(data.createdAt),amount(record(data.quote).total),title(data.payment),title(data.fulfillment),title(data.exception)].join(' · ')}
          </button></li>;
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button className={adminButton} disabled={!pages.length || loading} onClick={() => setPages(pages.slice(0,-1))}>Previous page</button>
        Page {pages.length + 1}
        <button className={adminButton} disabled={orders.length <= pageSize || loading} onClick={() => setPages([...pages,orders[pageSize-1]])}>Next page</button>
      </div>
    </section>
    {entry && <section className="space-y-4 rounded-xl bg-white p-4 sm:p-6" aria-label="Order details">
      <h2 className="break-words text-2xl">{text(entry.data.reference)}</h2>
      <div className="grid gap-4 text-sm sm:grid-cols-2">
        <div className="break-words"><h3 className="font-semibold">Delivery details</h3>
          <p>{text(customer.name)} · {text(customer.phone)}</p><p>{text(customer.email)}</p>
          <p>{text(customer.address)}, {text(customer.city)} · {text(quote.zoneLabel)}</p><p>{text(customer.notes)}</p></div>
        <div><h3 className="font-semibold">Payment and fulfillment</h3>
          <p>{amount(quote.total)} · {title(entry.data.payment)} · {title(entry.data.method)}</p>
          <p>{title(entry.data.fulfillment)} · Stock {title(entry.data.hold)}</p>
          <p>Payment setup {title(entry.data.initialization)} · Recovery failures {number(entry.data.failures) || 0}</p>
          <p>Last verification {date(entry.data.lastAttempt)} · Next retry {date(entry.data.nextAt)}</p>
          {number(entry.data.exceptionAt) > 0 && number(entry.data.exceptionAt) <= clock &&
            <p>First detected {date(entry.data.exceptionAt)} · {Math.floor((clock-number(entry.data.exceptionAt))/60000)} minutes open</p>}
          {entry.data.exceptionResolved === true && <p>Investigation closed</p>}
          {entry.data.cancelRequested === true && <p>Cancellation requested</p>}
          {entry.data.refundReview === true && <p>Refund review requested</p>}
          {text(entry.data.exception) && <p className="text-burgundy">Exception: {title(entry.data.exception)}</p>}
        </div>
      </div>
      <ul className="space-y-1 text-sm">{lines.map((line, index) => <li key={index}>{text(line.name)} · {text(line.size)} {text(line.colour)} · Qty {number(line.quantity) || '—'} · {amount(line.unit)}</li>)}</ul>
      {!!locks.length && <div className="space-y-1 text-sm"><h3 className="font-semibold">Inventory reservations</h3>{locks.map((lock) => <p key={lock.id}>{lock.id} · {number(lock.data.count) || 0} held orders</p>)}
        <LinkToStock /></div>}
      <div className="flex flex-wrap gap-2">
        {entry.data.revoked !== true && <button className={adminButton} disabled={busy} onClick={() => void updateOrder('revoke-session')}>Revoke guest access</button>}
        {entry.data.payment === 'pending' && entry.data.hold === 'held' && entry.data.cancelRequested !== true &&
          <button className={adminButton} disabled={busy} onClick={() => void updateOrder('cancel-requested')}>Request cancellation</button>}
        {action && <button className={adminButton} disabled={busy} onClick={() => void updateOrder(action)}>Mark {action}</button>}
        {['paid', 'review'].includes(text(entry.data.payment)) && entry.data.refundReview !== true &&
          <button className={adminButton} disabled={busy} onClick={() => void updateOrder('refund-review')}>Flag refund review</button>}
      </div>
      {(entry.data.refundReview === true || (entry.data.hold === 'released' && number(entry.data.exceptionAt) > 0 && number(entry.data.exceptionAt) <= clock)) &&
        <div className="space-y-2 text-sm">
          <label>Investigation outcome<textarea className={adminInput} value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></label>
          <p>Closing a review does not confirm payment, authorize fulfillment, stop verification or issue a refund.</p>
          {entry.data.refundReview === true && <button className={adminButton} disabled={busy} onClick={() => void updateOrder('close-refund-review')}>Close refund review</button>}
          {entry.data.hold === 'released' && number(entry.data.exceptionAt) > 0 && number(entry.data.exceptionAt) <= clock &&
            <button className={adminButton} disabled={busy} onClick={() => void updateOrder('resolve-exception')}>Resolve investigation</button>}
        </div>}
      <h3 className="font-semibold">Order history</h3>
      <ul className="space-y-1 text-sm">{history.map((event) => <li key={event.id}>{title(event.data.action)} · {
        date(event.data.at instanceof Timestamp ? event.data.at.toMillis() : event.data.at)
      } · {text(event.data.actor) || 'Checkout service'} {text(event.data.note)}</li>)}</ul>
      {!!historyPages.length && <button className={adminButton} onClick={() => setHistoryPages(historyPages.slice(0,-1))}>Newer events</button>}
      {nextHistory && <button className={adminButton} onClick={() => setHistoryPages([...historyPages,nextHistory])}>Older events</button>}
    </section>}
    <section className="space-y-4 rounded-xl bg-white p-4 sm:p-6">
      <h2 className="text-2xl">Ghana delivery zones</h2>
      <p className="text-sm">Customers outside active zones are directed to contact the store for a delivery quote.</p>
      <div className="flex flex-wrap gap-2">{zones.map((item) => <button className={adminButton} key={item.id} onClick={() => setZoneEdit(item)}>
        {text(item.data.label)} · {amount(item.data.fee)}{item.data.enabled === false ? ' · Disabled' : ''}</button>)}</div>
      <form key={zoneEdit?.id ?? 'new'} onSubmit={(event) => void saveZone(event)} className="space-y-3">
        <h3 className="font-semibold">{zoneEdit ? 'Edit zone' : 'Add zone'}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Zone ID<input name="slug" className={adminInput} defaultValue={zoneEdit?.id} required maxLength={48} readOnly={!!zoneEdit} /></label>
          <label className="text-sm">Zone name<input name="label" className={adminInput} defaultValue={text(zoneEdit?.data.label)} required maxLength={70} /></label>
          <label className="text-sm">Delivery fee (GH₵)<input name="fee" type="number" min="0" step="0.01" className={adminInput} defaultValue={number(zoneEdit?.data.fee ?? 0) / 100} required /></label>
          <label className="text-sm">Free delivery above (GH₵), 0 to disable<input name="freeAbove" type="number" min="0" step="0.01" className={adminInput} defaultValue={number(zoneEdit?.data.freeAbove ?? 0) / 100} required /></label>
        </div>
        <label className="block text-sm">Supported towns or cities, separated by commas<input name="cities" className={adminInput}
          defaultValue={Array.isArray(zoneEdit?.data.cities) ? zoneEdit.data.cities.map(text).join(', ') : ''} required maxLength={960} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={zoneEdit?.data.enabled !== false} /> Available at checkout</label>
        <div className="flex gap-2"><button className={adminPrimary} disabled={busy}>Save zone</button>
          {zoneEdit && <button type="button" className={adminButton} onClick={() => setZoneEdit(undefined)}>Add a different zone</button>}</div>
      </form>
    </section>
  </div>;
}

function LinkToStock() {
  return <a className="underline" href="/admin/products">Manage stock in Products</a>;
}

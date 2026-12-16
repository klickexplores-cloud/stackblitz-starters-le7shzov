import { useEffect, useState, type FormEvent } from 'react';
import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, where } from 'firebase/firestore';
import { auth } from '../../lib/firebase';
import { money } from '../../lib/format';
import { adminButton, adminInput, adminPrimary, useAdmin } from './AdminShell';

type RecordData = Record<string, unknown>;
const record = (value: unknown): RecordData => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : {};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const amount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) ? money(value / 100) : '—';
const date = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? new Date(value).toLocaleString('en-GH', { timeZone: 'Africa/Accra' }) : '—';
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
  const [orders, setOrders] = useState<Entry[]>([]);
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
    const fail = () => { setOrders([]); setZones([]); setHistory([]); setLocks([]); setError('Orders could not be read. Check your administrator access.'); setLoading(false); };
    const cancelOrders = onSnapshot(query(collection(database, 'checkout_orders'), orderBy('createdAt', 'desc'), limit(50)),
      (list) => { setOrders(list.docs.map(wrapped)); setLoading(false); }, fail);
    const cancelZones = onSnapshot(query(collection(database, 'checkout_zones'), limit(30)), (list) => setZones(list.docs.map(wrapped)), fail);
    const cancelHealth = onSnapshot(doc(database, 'checkout_health/current'), (snapshot) => setHealth(record(snapshot.data())), () => setHealth({}));
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => { window.clearInterval(timer); cancelHealth(); cancelOrders(); cancelZones(); };
  }, [database]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    const cancel = onSnapshot(query(collection(database, 'checkout_audit'), where('order', '==', selected), limit(50)),
      (list) => setHistory(list.docs.map(wrapped)), () => { setHistory([]); setError('Order history is unavailable.'); });
    const current = orders.find(({ id }) => id === selected);
    const ids = current?.data.productIds;
    if (Array.isArray(ids) && ids.length && ids.length <= 3 && ids.every((id) => typeof id === 'string' && id && !id.includes('/'))) {
      void getDocs(query(collection(database, 'checkout_stock'), where('__name__', 'in', ids as string[]), limit(3)))
        .then((list) => { if (active) setLocks(list.docs.map(wrapped)); })
        .catch(() => { if (active) setLocks([]); });
    }
    return () => { active = false; cancel(); };
  }, [database, selected, orders]);

  const entry = orders.find((row) => row.id === selected);
  const quote = record(entry?.data.quote);
  const customer = record(entry?.data.contact);
  const lines = Array.isArray(quote.lines) ? quote.lines.map(record) : [];
  const action = entry?.data.payment === 'paid' ? nextActions[text(entry.data.fulfillment)] : undefined;
  const filtered = orders.filter(({ data }) => (!filter || data.payment === filter) &&
    [data.reference, record(data.contact).name, record(data.contact).email].some((value) => text(value).toLowerCase().includes(search.trim().toLowerCase())));

  async function updateOrder(next: string) {
    const actor = auth?.currentUser?.uid;
    if (!entry || !actor || busy || !window.confirm(next === 'revoke-session' ? 'Revoke access from the customer’s current checkout tab?' : next === 'refund-review' ? 'Flag this order for refund review?' : next === 'cancel-requested' ? 'Request cancellation of this order?' : 'Update this order’s fulfillment status?')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await runTransaction(database, async (transaction) => {
        const order = doc(database, 'checkout_orders', entry.id);
        const latest = (await transaction.get(order)).data();
        if (!latest || latest.payment !== entry.data.payment || latest.fulfillment !== entry.data.fulfillment
          || latest.refundReview !== entry.data.refundReview || latest.cancelRequested !== entry.data.cancelRequested) throw new Error('The order changed. Review it again.');
        const audit = doc(collection(database, 'checkout_audit'));
        transaction.update(order, { staffEvent: audit.id, ...(next === 'revoke-session' ? { revoked:true } : next === 'refund-review' ? { refundReview: true } : next === 'cancel-requested' ? { cancelRequested: true, authorization: null } : { fulfillment: next }) });
        transaction.set(audit, { order: entry.id, action: next, actor, at: serverTimestamp() });
      });
      setMessage(next === 'revoke-session' ? 'Guest access revoked.' : next === 'refund-review' ? 'Refund review flagged. No refund was sent.' : next === 'cancel-requested' ? 'Cancellation requested. Payment verification is still active.' : 'Fulfillment updated.');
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
      Recovery {health.healthy === true && clock - Number(health.at) <= 180000 ? 'operational' : 'paused or awaiting checks'} · Last check {date(health.at)}
      {' · '}Processed {Number(health.progressed) || 0} · Failed {Number(health.failed) || 0}
      {Number(health.hold) <= clock && ' · Oldest overdue reservation ' + date(health.hold)}
      {Number(health.fault) <= clock && ' · Verification issue since ' + date(health.fault)}
      {Number(health.event) <= clock && ' · Unresolved event since ' + date(health.event)}
    </p>
    {error && <p role="alert" className="text-sm text-burgundy">{error}</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    <section className="space-y-4 rounded-xl bg-white p-4 sm:p-6" aria-label="Order overview">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Search recent orders<input type="search" className={adminInput} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label className="text-sm">Payment status<select className={adminInput} value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="">All statuses</option>{statuses.map((status) => <option key={status}>{status}</option>)}
        </select></label>
      </div>
      <p className="text-sm text-ink/65">{loading ? 'Loading orders…' : 'Showing up to 50 recent orders.'}</p>
      <ul className="divide-y divide-ink/10">
        {filtered.map(({ id, data }) => <li key={id}>
          <button className="w-full break-words py-3 text-left text-sm hover:text-burgundy" aria-pressed={selected === id}
            onClick={() => { setHistory([]); setLocks([]); setSelected(id); }}>
            <span className="block font-medium">{text(data.reference) || 'Order requiring review'}</span>
            <span>{date(data.createdAt)} · {amount(record(data.quote).total)} · {title(data.payment)} · {title(data.fulfillment)}</span>
          </button>
        </li>)}
      </ul>
      {!loading && !filtered.length && <p className="text-sm">No matching orders.</p>}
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
          <p>Payment setup {title(entry.data.initialization)} · Recovery failures {Number(entry.data.failures) || 0}</p>
          {entry.data.cancelRequested === true && <p>Cancellation requested</p>}
          {entry.data.refundReview === true && <p>Refund review requested</p>}
          {text(entry.data.exception) && <p className="text-burgundy">Exception: {title(entry.data.exception)}</p>}
        </div>
      </div>
      <ul className="space-y-1 text-sm">{lines.map((line, index) => <li key={index}>{text(line.name)} · {text(line.size)} {text(line.colour)} · Qty {Number(line.quantity) || '—'} · {amount(line.unit)}</li>)}</ul>
      {!!locks.length && <div className="space-y-1 text-sm"><h3 className="font-semibold">Inventory reservations</h3>{locks.map((lock) => <p key={lock.id}>{lock.id} · {Number(lock.data.count) || 0} held orders</p>)}
        <LinkToStock /></div>}
      <div className="flex flex-wrap gap-2">
        {entry.data.revoked !== true && <button className={adminButton} disabled={busy} onClick={() => void updateOrder('revoke-session')}>Revoke guest access</button>}
        {entry.data.payment === 'pending' && entry.data.hold === 'held' && entry.data.cancelRequested !== true &&
          <button className={adminButton} disabled={busy} onClick={() => void updateOrder('cancel-requested')}>Request cancellation</button>}
        {action && <button className={adminButton} disabled={busy} onClick={() => void updateOrder(action)}>Mark {action}</button>}
        {['paid', 'review'].includes(text(entry.data.payment)) && entry.data.refundReview !== true &&
          <button className={adminButton} disabled={busy} onClick={() => void updateOrder('refund-review')}>Flag refund review</button>}
      </div>
      <h3 className="font-semibold">Order history</h3>
      <ul className="space-y-1 text-sm">{history.map((event) => <li key={event.id}>{title(event.data.action)} · {
        date(typeof record(event.data.at).seconds === 'number' ? Number(record(event.data.at).seconds) * 1000 : event.data.at)
      }</li>)}</ul>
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
          <label className="text-sm">Delivery fee (GH₵)<input name="fee" type="number" min="0" step="0.01" className={adminInput} defaultValue={Number(zoneEdit?.data.fee ?? 0) / 100} required /></label>
          <label className="text-sm">Free delivery above (GH₵), 0 to disable<input name="freeAbove" type="number" min="0" step="0.01" className={adminInput} defaultValue={Number(zoneEdit?.data.freeAbove ?? 0) / 100} required /></label>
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

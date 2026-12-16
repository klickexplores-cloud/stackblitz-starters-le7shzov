import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import Img from '../components/common/Img';
import { Empty } from '../components/common/ui';
import { useCart } from '../context/CartContext';
import { useSeo } from '../hooks/useSeo';
import { money } from '../lib/format';
import { CheckoutRequestError, checkoutRequest, checkoutSessionKey, checkoutUrl, goToPaystack, newGuestToken,
  type DeliveryZone, type GuestOrder, type Quote } from '../services/checkout';

const issue = (failure: unknown) => failure instanceof Error ? failure.message : 'Checkout could not be completed.';
const existing = () => sessionStorage.getItem(checkoutSessionKey) || '';
const contactFields = [
  { name: 'name', title: 'Full name', autoComplete: 'name', length: 100 },
  { name: 'email', title: 'Email address', autoComplete: 'email', type: 'email', length: 254 },
  { name: 'phone', title: 'Telephone', autoComplete: 'tel', type: 'tel', length: 32 },
  { name: 'address', title: 'Street address and landmark', autoComplete: 'street-address', length: 220 },
  { name: 'city', title: 'Town or city', autoComplete: 'address-level2', length: 80 },
];

export default function Checkout({ returned = false }: { returned?: boolean }) {
  useSeo({ title: returned ? 'Order status' : 'Checkout' });
  const { lines, remove } = useCart();
  const [token, setToken] = useState(existing);
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [zoneRequest, retryZones] = useState(0);
  const [zone, setZone] = useState('');
  const [city, setCity] = useState('');
  const [quote, setQuote] = useState<Quote>();
  const [order, setOrder] = useState<GuestOrder>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [resume, setResume] = useState(returned || !!token);
  const picks = lines.map((line) => ({ productId: line.productId, size: line.size, colour: line.colour ?? '', quantity: line.qty }));
  const cartKey = JSON.stringify(picks);
  const [quotedCart, setQuotedCart] = useState('');
  const blocked = !lines.length || lines.some((line) => line.issue);
  const confirmedQuote = quote && quotedCart === cartKey ? quote : undefined;

  useEffect(() => {
    if (!checkoutUrl || resume) return;
    let active = true;
    checkoutRequest<DeliveryZone[]>('/zones').then((value) => { if (active) setZones(value); })
      .catch((failure) => { if (active) setMessage(issue(failure)); });
    return () => { active = false; };
  }, [zoneRequest, resume]);

  useEffect(() => {
    if (!checkoutUrl || !token || !resume) return;
    let active = true;
    const check = () => checkoutRequest<GuestOrder>('/refresh', {}, token)
      .then((value) => { if (active) setOrder(value); })
      .catch((failure) => { if (active) {
        if (failure instanceof CheckoutRequestError && failure.status === 404) setOrder(undefined);
        setNotFound(failure instanceof CheckoutRequestError && failure.status === 404);
        setMessage(issue(failure));
      } });
    void check();
    const interval = window.setInterval(check, 30_000);
    return () => { active = false; clearInterval(interval); };
  }, [resume, token]);

  useEffect(() => {
    if (order?.payment !== 'paid' || !Array.isArray(order.purchased)) return;
    const marker = 'klick-processed-' + order.reference;
    if (sessionStorage.getItem(marker)) return;
    sessionStorage.setItem(marker, 'true');
    for (const item of order.purchased) {
      const match = lines.find((line) => line.productId === item.productId && line.size === item.size
        && (line.colour ?? '') === item.colour && line.qty === item.quantity);
      if (match) remove(match.key);
    }
  }, [order, lines, remove]);

  async function getQuote() {
    setBusy(true);
    setMessage('');
    try {
      setQuote(await checkoutRequest<Quote>('/quote', { lines: picks, zone, city }));
      setQuotedCart(cartKey);
    } catch (failure) { setQuote(undefined); setMessage(issue(failure)); }
    finally { setBusy(false); }
  }

  async function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmedQuote || blocked || busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const key = token || newGuestToken();
    sessionStorage.setItem(checkoutSessionKey, key);
    setToken(key);
    setBusy(true);
    setMessage('');
    try {
      const value = await checkoutRequest<GuestOrder>('/checkout', {
        lines: picks, zone, version: confirmedQuote.version, contact: fields,
      }, key);
      setOrder(value);
      setResume(true);
      if (value.authorization) goToPaystack(value.authorization);
    } catch (failure) { setMessage(issue(failure)); }
    finally { setBusy(false); }
  }

  async function cancel() {
    if (!window.confirm('Request cancellation of this checkout? A payment already sent may still need review.')) return;
    setBusy(true);
    try { setOrder(await checkoutRequest<GuestOrder>('/cancel', {}, token)); }
    catch (failure) { setMessage(issue(failure)); }
    finally { setBusy(false); }
  }

  if (!checkoutUrl) return <Empty title="Checkout isn't live yet" text="Your cart is saved. Contact us if you’d like help with an order."
    action={<Link className="btn-pill" to="/cart">Back to cart</Link>} />;
  if (blocked && !resume) return <Empty title="Review your cart" text="Add an item or review unavailable selections before checkout."
    action={<Link className="btn-pill" to="/cart">Back to cart</Link>} />;

  if (resume) {
    const titles = {
      pending: 'Payment pending', paid: 'Payment confirmed', review: 'Order needs review', failed: 'Payment failed',
      cancelled: 'Checkout cancelled', expired: 'Checkout expired',
    };
    return <div className="container-x py-14"><section className="mx-auto max-w-xl bg-soft p-6 sm:p-10" aria-live="polite">
      <h1 className="text-4xl">{order ? titles[order.payment] : 'Checking order status'}</h1>
      {!token && <p className="mt-4">Open this page in the tab where you started checkout, or contact us for help.</p>}
      {order && <>
        <p className="mt-4 break-all text-sm">Reference {order.reference}</p>
        <p className="mt-3">{money(order.total / 100)}</p>
        {order.payment === 'paid' && <p className="mt-3">Your payment has been verified. We’ll use your contact details to arrange delivery.</p>}
        {order.payment === 'review' && <p className="mt-3">Please contact us with your reference before attempting another payment.</p>}
        {order.payment === 'pending' && (order.released || order.initialization !== 'ready') &&
          <p className="mt-3">{order.released ? 'Your stock reservation ended.' : 'We could not confirm your payment link.'} We’re checking this reference. Contact us before paying again.</p>}
        {order.cancelRequested && order.payment === 'pending' && <p className="mt-3">Cancellation requested. We’re checking for a payment before releasing stock.</p>}
      </>}
      {message && <p role="alert" className="mt-3 text-burgundy">{message}</p>}
      <div className="mt-6 flex flex-wrap gap-3">
        {order?.authorization && <button className="btn-solid" onClick={() => {
          try { goToPaystack(order.authorization!); } catch (failure) { setMessage(issue(failure)); }
        }}>Continue to Paystack</button>}
        {order?.payment === 'pending' && !order.released && !order.cancelRequested && <button className="btn-pill" disabled={busy} onClick={() => void cancel()}>Request cancellation</button>}
        {order && ['cancelled', 'expired', 'failed', 'paid'].includes(order.payment) && <button className="btn-pill" onClick={() => {
          sessionStorage.removeItem(checkoutSessionKey);
          setToken(''); setOrder(undefined); setResume(false); setMessage('');
        }}>Start a new checkout</button>}
        {notFound && <p>Guest access may have expired. If you attempted payment, contact us before trying again.</p>}
        {notFound && <button className="btn-pill" onClick={() => {
          sessionStorage.removeItem(checkoutSessionKey); setToken(''); setNotFound(false); setResume(false); setMessage('');
        }}>Return to checkout form</button>}
        <Link className="btn-pill" to="/shop">Continue shopping</Link>
      </div>
    </section></div>;
  }

  return <div className="container-x py-10 md:py-16">
    <h1 className="mb-8 text-4xl md:text-5xl">Checkout</h1>
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <form className="min-w-0 space-y-6" onSubmit={(event) => void pay(event)}>
        <h2 className="text-2xl">Contact and delivery</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {contactFields.map(({ name, title, type, autoComplete, length }) => <label className="text-sm" key={name}>{title}
            <input name={name} className="field mt-2" type={type ?? 'text'} autoComplete={autoComplete} maxLength={length} required
              {...(name === 'city' ? { value: city, onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                setCity(event.target.value); setQuote(undefined);
              } } : {})} />
          </label>)}
          <label className="text-sm">Ghana delivery zone
            <select name="zone" className="field mt-2" value={zone} required onChange={(event) => { setZone(event.target.value); setQuote(undefined); }}>
              <option value="">Choose a zone</option>
              {zones.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </div>
        {!zones.length && message && <button type="button" className="btn-pill" onClick={() => {
          setMessage(''); retryZones((value) => value + 1);
        }}>Reload delivery zones</button>}
        <p className="text-sm">Outside the available delivery zones? <Link className="underline" to="/contact">Contact us to confirm delivery</Link>.</p>
        <label className="block text-sm">Delivery notes (optional)<textarea name="notes" maxLength={250} className="field mt-2" /></label>
        {message && <p role="alert" className="text-sm text-burgundy">{message}</p>}
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn-pill" disabled={!zone || !city.trim() || busy || blocked} onClick={() => void getQuote()}>Review final total</button>
          <button className="btn-solid" disabled={!confirmedQuote || busy || blocked}>Continue to Paystack</button>
          {token && <button type="button" className="btn-pill" onClick={() => setResume(true)}>Check payment status</button>}
        </div>
        <p className="text-sm text-ink/65">Test checkout uses Paystack’s hosted page for eligible Ghana Mobile Money and card payments. No real payment will be taken.</p>
      </form>
      <aside aria-label="Order summary" className="h-fit min-w-0 bg-soft p-6">
        <h2 className="text-2xl">Order summary</h2>
        <ul className="my-4 space-y-3">
          {(confirmedQuote?.lines ?? lines.map((line) => ({
            name: line.product?.name ?? line.name ?? 'Saved item', size: line.size, colour: line.colour,
            quantity: line.qty, unit: Math.round(line.unit * 100), imageId: line.product?.imageIds[0],
          }))).map((line, index) => <li key={index} className="grid grid-cols-[52px_1fr_auto] items-center gap-3 text-sm">
            <Img mediaId={line.imageId} width={120} className="h-16 w-14 object-cover" />
            <div className="min-w-0 break-words"><p>{line.name}</p><p className="text-xs text-ink/65">{line.size}{line.colour ? ' · ' + line.colour : ''} · Qty {line.quantity}</p></div>
            <span>{money(line.unit * line.quantity / 100)}</span>
          </li>)}
        </ul>
        <dl className="space-y-2 border-t border-ink/15 pt-4 text-sm">
          <div className="flex justify-between gap-2"><dt>Delivery</dt><dd>{confirmedQuote ? money(confirmedQuote.fee / 100) : 'Confirm your zone'}</dd></div>
          <div className="flex justify-between gap-2 font-medium"><dt>Payable total</dt><dd>{confirmedQuote ? money(confirmedQuote.total / 100) : 'Awaiting quote'}</dd></div>
        </dl>
      </aside>
    </div>
  </div>;
}

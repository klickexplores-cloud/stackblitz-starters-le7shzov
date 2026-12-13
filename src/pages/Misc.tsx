import { Link } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { Empty } from '../components/common/ui';

export const NotFound = () => <Empty title="Page not found" text="The page you're looking for doesn't exist." action={<Link className="btn-pill" to="/">Back home</Link>} />;

/** Checkout is Phase 5 (Paystack + order creation). Shown honestly rather than faking a flow. */
export function CheckoutPending() {
  const { lines } = useCart();
  if (lines.some(({ issue }) => issue)) {
    return <Empty title="Review your cart" text="Check unavailable items and choose any missing colours before checkout."
      action={<Link className="btn-pill" to="/cart">Review cart selections</Link>} />;
  }
  return <Empty title="Checkout isn't live yet" text="Secure checkout with Mobile Money and cards is being built next. Your cart is saved."
    action={<Link className="btn-pill" to="/cart">Back to cart</Link>} />;
}

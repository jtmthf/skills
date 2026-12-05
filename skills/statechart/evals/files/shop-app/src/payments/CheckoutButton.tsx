import { useState } from 'react';
import { api } from '../api';

type Props = { cartId: string; onPaid: (orderId: string) => void };

export function CheckoutButton({ cartId, onPaid }: Props) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);

  async function handleClick() {
    // Guard against double submit.
    if (isSubmitting || orderId) return;
    setIsSubmitting(true);
    setError(null);

    try {
      const order = await api.orders.create(cartId);
      const charge = await api.payments.charge(order.id);
      if (charge.status === 'requires_action') {
        setError('Your bank needs to confirm this payment.');
        return;
      }
      setOrderId(order.id);
      onPaid(order.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Payment failed');
    } finally {
      setIsSubmitting(false);
    }
  }

  if (orderId) return <p className="paid">Paid. Order {orderId}</p>;

  return (
    <div>
      <button onClick={handleClick} disabled={isSubmitting}>
        {isSubmitting ? 'Paying…' : 'Pay now'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export const api = {
  orders: {
    // Creates a new order for the cart every time it is called (no idempotency key).
    create: async (cartId: string) => post<{ id: string }>('/orders', { cartId }),
  },
  payments: {
    // Charges the order's total to the saved card.
    charge: async (orderId: string) => post<{ status: 'succeeded' | 'requires_action' }>(`/orders/${orderId}/charge`, {}),
  },
  avatars: {
    upload: async (file: File) => post<{ url?: string }>('/me/avatar', file),
  },
};

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: 'POST', body: body instanceof File ? body : JSON.stringify(body) });
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json() as Promise<T>;
}

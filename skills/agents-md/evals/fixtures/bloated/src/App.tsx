import { apiGet } from './lib/api';
import { toUtc } from './lib/time';

interface Order {
  id: string;
  placedAt: string;
  total: number;
}

export async function loadOrders(): Promise<Order[]> {
  const orders = await apiGet<Order[]>('/v1/orders');
  return orders.map((o) => ({ ...o, placedAt: toUtc(o.placedAt) }));
}

export function App() {
  return <div className="app">Dashboard</div>;
}

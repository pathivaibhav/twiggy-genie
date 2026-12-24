import { useEffect, useState } from 'react';
import { Package, RotateCcw } from 'lucide-react';
import { api } from '../api';
import type { Cart, OrderRecord, User, UsualOrder } from '../types';
import { OrderTrackerCard } from '../components/OrderTrackerCard';

export function OrdersPage({
  user,
  onCartChange,
  onOpenAuth,
  onGoGenie,
  onToast,
}: {
  user: User | null;
  onCartChange: (cart: Cart) => void;
  onOpenAuth: () => void;
  onGoGenie: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}) {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [usual, setUsual] = useState<UsualOrder | null>(null);
  const [loading, setLoading] = useState(false);

  const load = () => {
    if (!user) return;
    setLoading(true);
    api
      .orders()
      .then((res) => {
        setOrders(res.orders);
        setUsual(res.usual);
      })
      .finally(() => setLoading(false));
  };

  useEffect(load, [user?.id]);

  const handleReorder = async (order: OrderRecord) => {
    try {
      let cart: Cart | null = null;
      for (let i = 0; i < order.items.length; i++) {
        cart = await api.addToCart(order.items[i].dish_id, order.items[i].quantity, i === 0);
      }
      if (cart) onCartChange(cart);
      onToast(`Loaded ${order.restaurant_name} items into cart`);
      onGoGenie();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Reorder blocked by guardrail', true);
    }
  };

  if (!user) {
    return (
      <div className="page-container">
        <div className="panel" style={{ textAlign: 'center', padding: 52 }}>
          <Package size={32} color="var(--ink-muted)" />
          <h2 style={{ fontSize: 24, marginTop: 12 }}>Track your orders</h2>
          <p style={{ color: 'var(--ink-secondary)', margin: '8px 0 18px' }}>
            Sign in to watch live kitchen progress streamed over SSE and reorder favourites.
          </p>
          <button className="btn btn-primary" onClick={onOpenAuth}>Sign in</button>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <div className="explore-header">
        <div>
          <h1>Your orders</h1>
          <p style={{ color: 'var(--ink-secondary)', marginTop: 4 }}>
            Live lifecycle updates pushed over Server-Sent Events (PLACED → DELIVERED).
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load}>
          <RotateCcw size={13} /> Refresh
        </button>
      </div>

      {usual && (
        <div className="usual-card" style={{ marginBottom: 20 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--accent)' }}>
              Preference memory · ordered {usual.times_ordered}×
            </div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>
              {usual.restaurant_name} — {usual.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
            </div>
          </div>
          <span className="mono" style={{ fontWeight: 700 }}>₹{usual.total}</span>
        </div>
      )}

      {loading ? (
        <p style={{ color: 'var(--ink-muted)' }}>Loading orders…</p>
      ) : orders.length === 0 ? (
        <div className="panel" style={{ textAlign: 'center', padding: 48 }}>
          <h3>No orders yet</h3>
          <p style={{ color: 'var(--ink-muted)', marginTop: 6 }}>Ask Genie for something tasty to see live tracking here.</p>
          <button className="btn btn-primary btn-sm" style={{ marginTop: 14 }} onClick={onGoGenie}>
            Order with Genie
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(420px, 1fr))', gap: 16 }}>
          {orders.map((o) => (
            <div key={o.id} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <OrderTrackerCard
                initialOrder={o}
                onOrderUpdated={(updated) => setOrders((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))}
                onToast={onToast}
              />
              {o.status === 'DELIVERED' && (
                <button className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => handleReorder(o)}>
                  Reorder from {o.restaurant_name}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

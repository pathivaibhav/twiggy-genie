import { useEffect, useState } from 'react';
import { Clock, FastForward, MapPin, XCircle } from 'lucide-react';
import { api, subscribeOrderStream } from '../api';
import type { OrderRecord } from '../types';

const STAGES = [
  { key: 'PLACED', label: 'Placed' },
  { key: 'ACCEPTED', label: 'Accepted' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way' },
  { key: 'DELIVERED', label: 'Delivered' },
];

export function OrderTrackerCard({
  initialOrder,
  onOrderUpdated,
  onToast,
}: {
  initialOrder: OrderRecord;
  onOrderUpdated?: (order: OrderRecord) => void;
  onToast?: (msg: string, isError?: boolean) => void;
}) {
  const [order, setOrder] = useState<OrderRecord>(initialOrder);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setOrder(initialOrder);
    if (initialOrder.status === 'DELIVERED' || initialOrder.status === 'CANCELLED') return;
    const unsub = subscribeOrderStream(initialOrder.id, (updated) => {
      setOrder(updated);
      onOrderUpdated?.(updated);
    });
    return unsub;
  }, [initialOrder.id]);

  const currentIdx = STAGES.findIndex((s) => s.key === order.status);
  const canCancel = ['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status);
  const isFinal = order.status === 'DELIVERED' || order.status === 'CANCELLED';

  const handleCancel = async () => {
    setBusy(true);
    try {
      const updated = await api.cancelOrder(order.id, 'Cancelled by user');
      setOrder(updated);
      onOrderUpdated?.(updated);
      onToast?.(`Order ${order.id} cancelled`);
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : 'Unable to cancel', true);
    } finally {
      setBusy(false);
    }
  };

  const handleAdvance = async () => {
    setBusy(true);
    try {
      const updated = await api.advanceOrder(order.id);
      setOrder(updated);
      onOrderUpdated?.(updated);
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tracker-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 15 }}>{order.restaurant_name}</strong>
            <span
              className={`badge ${
                order.status === 'CANCELLED'
                  ? 'badge-danger'
                  : order.status === 'DELIVERED'
                    ? 'badge-veg'
                    : 'badge-amber'
              }`}
            >
              {order.status.replace(/_/g, ' ')}
            </span>
          </div>
          <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
            {order.id} · ₹{order.total}
          </div>
        </div>

        {!isFinal && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5, fontWeight: 600, color: 'var(--accent)' }}>
            <Clock size={14} />
            <span className="tabular">{order.eta_minutes} min</span>
          </div>
        )}
      </div>

      {order.status !== 'CANCELLED' ? (
        <div className="stage-track">
          {STAGES.map((stage, i) => {
            const cls = i < currentIdx ? 'done' : i === currentIdx ? (order.status === 'DELIVERED' ? 'done' : 'active') : '';
            return (
              <div className={`stage-step ${cls}`} key={stage.key}>
                <div className="stage-bar" />
                <span className="stage-label">{stage.label}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="badge badge-danger" style={{ alignSelf: 'flex-start' }}>
          <XCircle size={13} />
          {order.cancelled_reason || 'Order cancelled'}
        </div>
      )}

      <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
        <MapPin size={13} />
        <span>{order.delivery_address}</span>
      </div>

      <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
        {order.items.map((i) => `${i.quantity}× ${i.name}`).join(' · ')}
      </div>

      {!isFinal && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
          <button className="btn btn-secondary btn-sm" onClick={handleAdvance} disabled={busy}>
            <FastForward size={13} />
            Next stage (live demo)
          </button>
          {canCancel && (
            <button className="btn btn-danger-soft btn-sm" onClick={handleCancel} disabled={busy}>
              Cancel order
            </button>
          )}
        </div>
      )}
    </div>
  );
}

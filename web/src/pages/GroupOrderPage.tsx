import { useEffect, useState } from 'react';
import { ArrowLeft, Copy, Plus, ShoppingCart, Users } from 'lucide-react';
import { api } from '../api';
import type { Cart, Dish, GroupOrderView, User } from '../types';

export function GroupOrderPage({
  code,
  user,
  onBack,
  onCartChange,
  onOpenAuth,
  onToast,
}: {
  code: string;
  user: User | null;
  onBack: () => void;
  onCartChange: (cart: Cart) => void;
  onOpenAuth: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}) {
  const [group, setGroup] = useState<GroupOrderView | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [guestName, setGuestName] = useState(user?.name.split(' ')[0] || 'Priya');
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    api
      .getGroup(code)
      .then((res) => {
        setGroup(res.group);
        setDishes(res.menu.dishes);
      })
      .catch((e) => onToast(e instanceof Error ? e.message : 'Group not found', true));
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [code]);

  const shareUrl = `${window.location.origin}/?group=${code}`;

  const handleCopy = () => {
    navigator.clipboard?.writeText(shareUrl);
    onToast('Group share link copied!');
  };

  const handleAdd = async (dish: Dish) => {
    setBusy(true);
    try {
      const updated = await api.addGroupItem(code, {
        participant_name: guestName.trim() || 'Guest',
        dish_id: dish.id,
        quantity: 1,
      });
      setGroup(updated);
      onToast(`${guestName} added ${dish.name}`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Failed to add item', true);
    } finally {
      setBusy(false);
    }
  };

  const handlePullToCart = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    try {
      const cart = await api.syncGroup(code);
      onCartChange(cart);
      onToast('Group basket synced to your cart!');
      onBack();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Sync blocked by guardrail', true);
    } finally {
      setBusy(false);
    }
  };

  if (!group) {
    return (
      <div className="page-container">
        <button className="btn btn-ghost btn-sm" onClick={onBack}>
          <ArrowLeft size={14} /> Back
        </button>
        <p style={{ marginTop: 20, color: 'var(--ink-muted)' }}>Loading group table {code}…</p>
      </div>
    );
  }

  return (
    <div className="page-container">
      <button className="btn btn-ghost btn-sm" onClick={onBack} style={{ marginBottom: 14 }}>
        <ArrowLeft size={14} /> Back to Genie
      </button>

      <div className="panel" style={{ marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <span className="badge badge-jain" style={{ marginBottom: 6 }}>
            <Users size={12} /> Group Table · {group.code}
          </span>
          <h1 style={{ fontSize: 28 }}>{group.title}</h1>
          <p style={{ color: 'var(--ink-secondary)', marginTop: 4 }}>
            {group.restaurant_name} · {group.city} · Hosted by {group.host_name}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary btn-sm" onClick={handleCopy}>
            <Copy size={13} /> Copy share link
          </button>
          {user?.id === group.host_user_id && group.items.length > 0 && (
            <button className="btn btn-primary btn-sm" onClick={handlePullToCart} disabled={busy}>
              <ShoppingCart size={13} /> Pull to checkout (₹{group.subtotal})
            </button>
          )}
        </div>
      </div>

      <div className="two-col">
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h2 style={{ fontSize: 20 }}>Add your items</h2>
            <input
              className="input"
              style={{ width: 150 }}
              placeholder="Your name"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
            />
          </div>
          {dishes.slice(0, 14).map((d) => (
            <div className="dish-row" key={d.id}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className={`diet-square ${d.veg_type === 'veg' ? '' : d.veg_type}`} />
                  <strong>{d.name}</strong>
                </div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                  ₹{d.price} · spice {d.spice_level}/5
                </div>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={() => handleAdd(d)} disabled={busy}>
                <Plus size={13} /> Add
              </button>
            </div>
          ))}
        </div>

        <div className="panel">
          <h2 style={{ fontSize: 20, marginBottom: 12 }}>
            Shared basket ({group.items.length} items · ₹{group.subtotal})
          </h2>
          {group.items.length === 0 ? (
            <p style={{ color: 'var(--ink-muted)' }}>Share the link with friends — dishes added show up right here every 5 seconds.</p>
          ) : (
            group.items.map((item) => (
              <div className="dish-row" key={item.id}>
                <div>
                  <span className="badge badge-neutral" style={{ marginBottom: 4 }}>{item.participant_name}</span>
                  <div style={{ fontWeight: 600 }}>{item.quantity}× {item.dish_name}</div>
                </div>
                <span className="mono" style={{ fontWeight: 600 }}>₹{item.line_total}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

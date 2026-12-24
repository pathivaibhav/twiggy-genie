import { useEffect, useState } from 'react';
import { Clock, Flame, Lock, Plus, ShieldAlert, Star, Users, X } from 'lucide-react';
import { api, ApiError } from '../api';
import type { Cart, Dish, Restaurant, User } from '../types';

interface MenuDrawerProps {
  restaurantId: string;
  user: User | null;
  onClose: () => void;
  onCartChange: (cart: Cart) => void;
  onGroupCreated: (code: string) => void;
  onOpenAuth: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function MenuDrawer({
  restaurantId,
  user,
  onClose,
  onCartChange,
  onGroupCreated,
  onOpenAuth,
  onToast,
}: MenuDrawerProps) {
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [securityNote, setSecurityNote] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [safeOnly, setSafeOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .menu(restaurantId, { safe_only: safeOnly, q: query || undefined })
      .then((res) => {
        setRestaurant(res.restaurant);
        setDishes(res.dishes);
        setSecurityNote(res.security_note);
      })
      .catch((e) => onToast(e instanceof Error ? e.message : 'Failed to load menu', true))
      .finally(() => setLoading(false));
  }, [restaurantId, safeOnly, query]);

  const handleAdd = async (dish: Dish) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setBusyId(dish.id);
    try {
      const cart = await api.addToCart(dish.id, 1, false);
      onCartChange(cart);
      onToast(`Added ${dish.name}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DIFFERENT_RESTAURANT') {
        if (window.confirm(`${e.message}\n\nSwitch restaurant and replace your cart?`)) {
          const cart = await api.addToCart(dish.id, 1, true);
          onCartChange(cart);
          onToast(`Switched cart to ${restaurant?.name}`);
        }
      } else {
        onToast(e instanceof Error ? e.message : 'Blocked by guardrail', true);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleStartGroup = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    try {
      const grp = await api.createGroup(restaurantId, `${user.name.split(' ')[0]}'s table at ${restaurant?.name}`);
      onClose();
      onGroupCreated(grp.code);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not start group order', true);
    }
  };

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 23 }}>{restaurant?.name || 'Loading menu…'}</h2>
              {restaurant && !restaurant.is_open && <span className="badge badge-danger">Closed</span>}
            </div>
            {restaurant && (
              <div style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 4, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <span>{restaurant.cuisine} · {restaurant.city}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  <Star size={12} fill="currentColor" /> {restaurant.rating}
                </span>
                <span className="tabular" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  <Clock size={12} /> {restaurant.eta_minutes} min ({restaurant.distance_km} km)
                </span>
              </div>
            )}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>

        <div className="drawer-body">
          {securityNote && (
            <div className="guardrail-alert-card" style={{ marginBottom: 14, maxWidth: '100%' }}>
              <ShieldAlert size={17} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>Prompt injection quarantined:</strong> {securityNote}
              </div>
            </div>
          )}

          {restaurant && (
            <p style={{ fontSize: 13.5, color: 'var(--ink-secondary)', marginBottom: 14 }}>
              {restaurant.safe_description}
            </p>
          )}

          <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 160 }}
              placeholder="Search dishes…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              className={`chip-toggle ${safeOnly ? 'active' : ''}`}
              onClick={() => setSafeOnly((s) => !s)}
            >
              Safe for me only
            </button>
            {restaurant?.is_open && (
              <button className="btn btn-secondary btn-sm" onClick={handleStartGroup}>
                <Users size={13} />
                Group link
              </button>
            )}
          </div>

          {loading ? (
            <p style={{ color: 'var(--ink-muted)', padding: '24px 0' }}>Loading menu…</p>
          ) : dishes.length === 0 ? (
            <p style={{ color: 'var(--ink-muted)', padding: '24px 0' }}>No matching dishes found.</p>
          ) : (
            dishes.map((dish) => (
              <div className={`dish-row ${!dish.is_safe ? 'unsafe' : ''}`} key={dish.id}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                    <span className={`diet-square ${dish.veg_type === 'veg' ? '' : dish.veg_type}`} />
                    <strong style={{ fontSize: 14.5 }}>{dish.name}</strong>
                    {dish.jain_friendly && <span className="badge badge-jain">Jain</span>}
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      {dish.id}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 5, fontSize: 12.5, color: 'var(--ink-secondary)', flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
                      ₹{dish.price}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Star size={11} /> {dish.rating}
                    </span>
                    {dish.spice_level > 0 && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--accent)' }}>
                        <Flame size={12} /> {dish.spice_level}/5
                      </span>
                    )}
                    <span className="tabular">{dish.eta_minutes}m</span>
                    {dish.allergens.map((a) => (
                      <span key={a} className="badge badge-neutral" style={{ fontSize: 10.5 }}>
                        {a.replace('_', ' ')}
                      </span>
                    ))}
                  </div>

                  {!dish.is_safe && dish.safety_reasons.length > 0 && (
                    <div style={{ fontSize: 11.5, color: 'var(--danger)', marginTop: 5, display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Lock size={11} />
                      <span>{dish.safety_reasons[0]}</span>
                    </div>
                  )}
                </div>

                <button
                  className={`btn btn-sm ${dish.is_safe ? 'btn-secondary' : 'btn-danger-soft'}`}
                  onClick={() => handleAdd(dish)}
                  disabled={busyId === dish.id}
                  title={dish.is_safe ? 'Add to cart' : 'Test guardrail block on server'}
                >
                  {dish.is_safe ? (
                    <>
                      <Plus size={13} /> Add
                    </>
                  ) : (
                    <>
                      <Lock size={12} /> Guarded
                    </>
                  )}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

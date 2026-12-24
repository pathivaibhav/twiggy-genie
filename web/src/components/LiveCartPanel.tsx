import { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../api';
import type { Cart, OrderPreview, OrderRecord, User } from '../types';

interface LiveCartPanelProps {
  cart: Cart | null;
  user: User | null;
  onCartChange: (cart: Cart) => void;
  onOrderPlaced: (order: OrderRecord) => void;
  onGroupCreated: (code: string) => void;
  onOpenAuth: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export function LiveCartPanel({
  cart,
  user,
  onCartChange,
  onOrderPlaced,
  onGroupCreated,
  onOpenAuth,
  onToast,
}: LiveCartPanelProps) {
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [busy, setBusy] = useState(false);

  const handleQty = async (dishId: string, nextQty: number) => {
    setPreview(null);
    setBusy(true);
    try {
      const updated = await api.setCartQty(dishId, nextQty);
      onCartChange(updated);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Failed to update cart', true);
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setPreview(null);
    setBusy(true);
    try {
      onCartChange(await api.clearCart());
      onToast('Cart cleared');
    } finally {
      setBusy(false);
    }
  };

  const handlePreview = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    try {
      const pv = await api.previewOrder();
      setPreview(pv);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not preview order', true);
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceOrder = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const order = await api.placeOrder(preview.confirmation_id, preview.requires_high_value_confirm);
      setPreview(null);
      onOrderPlaced(order);
      onCartChange(await api.cart());
      onToast(`Order ${order.id} placed!`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Order failed', true);
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateGroup = async () => {
    if (!user || !cart?.restaurant_id) {
      onOpenAuth();
      return;
    }
    setBusy(true);
    try {
      const grp = await api.createGroup(cart.restaurant_id, `${user.name.split(' ')[0]}'s table at ${cart.restaurant_name}`);
      onGroupCreated(grp.code);
      onToast(`Group link ready! Code: ${grp.code}`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not create group link', true);
    } finally {
      setBusy(false);
    }
  };

  const items = cart?.items || [];
  const budgetPct = cart ? Math.min(100, Math.round((cart.total / Math.max(1, cart.budget)) * 100)) : 0;

  return (
    <div className="cart-panel-wrapper">
      <div className="cart-panel">
        <div className="cart-head">
          <div>
            <div className="cart-title">Your Order</div>
            <div className="cart-subtitle">
              {cart?.restaurant_name ? (
                <span>
                  {cart.restaurant_name} ·{' '}
                  <span className="tabular" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <Clock size={11} /> {cart.eta_minutes}m
                  </span>
                </span>
              ) : (
                'Live cart synced via MCP'
              )}
            </div>
          </div>

          {items.length > 0 && (
            <button className="btn btn-ghost btn-sm" onClick={handleClear} title="Clear cart" disabled={busy}>
              <Trash2 size={14} />
            </button>
          )}
        </div>

        <div className="cart-body">
          {!user ? (
            <div className="cart-empty">
              <ShoppingBag size={28} strokeWidth={1.5} />
              <p>Sign in to keep a personalized cart shielded by your diet & allergen profile.</p>
              <button className="btn btn-primary btn-sm" onClick={onOpenAuth}>
                Sign in / Try Demo
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="cart-empty">
              <ShoppingBag size={28} strokeWidth={1.5} />
              <p style={{ fontSize: 13.5 }}>Your kitchen ticket is empty.</p>
              <p style={{ fontSize: 12 }}>Ask Genie to find something tasty or browse Explore.</p>
            </div>
          ) : (
            <>
              <div className="badge badge-veg" style={{ alignSelf: 'flex-start' }}>
                <ShieldCheck size={12} />
                Verified safe · {user.diet}
                {user.allergens.length > 0 ? ` · no ${user.allergens.join(', ')}` : ''}
              </div>

              {items.map((item) => (
                <div className="cart-item" key={item.dish_id}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className={`diet-square ${item.veg_type === 'veg' ? '' : item.veg_type}`} />
                      <span style={{ fontWeight: 600, fontSize: 13.5 }}>{item.name}</span>
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                      ₹{item.unit_price} each · spice {item.spice_level}/5
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5 }}>
                    <div className="qty-stepper">
                      <button type="button" onClick={() => handleQty(item.dish_id, item.quantity - 1)} disabled={busy}>
                        <Minus size={11} />
                      </button>
                      <span>{item.quantity}</span>
                      <button type="button" onClick={() => handleQty(item.dish_id, item.quantity + 1)} disabled={busy}>
                        <Plus size={11} />
                      </button>
                    </div>
                    <span className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
                      ₹{item.line_total}
                    </span>
                  </div>
                </div>
              ))}

              {cart && cart.requires_high_value_confirm && (
                <div className="guardrail-alert-card danger" style={{ padding: '9px 11px', fontSize: 12 }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <strong>High-value gate (&gt;₹2,000)</strong> — requires explicit double confirmation before checkout.
                  </div>
                </div>
              )}

              {preview && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--veg-soft)',
                    border: '1px solid rgba(38,106,70,0.2)',
                    fontSize: 12,
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--veg)' }}>Confirmation token issued</div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)', marginTop: 2 }}>
                    {preview.confirmation_id}
                  </div>
                  <div style={{ color: 'var(--ink-muted)', marginTop: 2 }}>Expires in 10 min · single-use</div>
                </div>
              )}
            </>
          )}
        </div>

        {cart && items.length > 0 && (
          <>
            <div className="bill-rows">
              <div className="bill-row">
                <span>Item subtotal</span>
                <span className="mono">₹{cart.subtotal}</span>
              </div>
              <div className="bill-row">
                <span>Taxes (5% GST)</span>
                <span className="mono">₹{cart.taxes}</span>
              </div>
              <div className="bill-row">
                <span>Delivery fee</span>
                <span className="mono">{cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}</span>
              </div>
              <div className="bill-row">
                <span>Platform fee</span>
                <span className="mono">₹{cart.platform_fee}</span>
              </div>
              <div className="bill-row total">
                <span>To pay</span>
                <span className="mono">₹{cart.total}</span>
              </div>

              <div style={{ marginTop: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ink-muted)' }}>
                  <span>Default budget (₹{cart.budget})</span>
                  <span className="mono">{budgetPct}%</span>
                </div>
                <div className="budget-meter">
                  <div
                    className={`budget-meter-fill ${cart.requires_high_value_confirm ? 'high' : cart.exceeds_budget ? 'warn' : ''}`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="cart-actions">
              {!preview ? (
                <button className="btn btn-primary" onClick={handlePreview} disabled={busy} id="cart-preview-btn">
                  Preview & Get Confirmation
                </button>
              ) : (
                <button className="btn btn-dark" onClick={handlePlaceOrder} disabled={busy} id="cart-confirm-btn">
                  {preview.requires_high_value_confirm
                    ? `Confirm High-Value (₹${preview.total})`
                    : `Confirm & Place Order (₹${preview.total})`}
                </button>
              )}

              <button className="btn btn-secondary btn-sm" onClick={handleCreateGroup} disabled={busy} id="cart-group-btn">
                <Users size={13} />
                Invite friends (Group link)
              </button>
            </div>
          </>
        )}
      </div>
      <div className="cart-ticket-edge" />
    </div>
  );
}

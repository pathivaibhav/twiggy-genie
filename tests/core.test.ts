import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { getDb, resetDbForTests } from '../server/src/db.js';
import { seedDatabase } from '../server/src/seed.js';
import { createEvalUserToken } from '../server/src/auth.js';
import {
  addToCart,
  cancelOrder,
  CommerceError,
  getCart,
  getRestaurantMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
} from '../server/src/commerce.js';
import {
  calculateDeliveryEta,
  evaluateDishSafety,
  sanitizeRestaurantDescription,
} from '../server/src/guardrails.js';

describe('Twiggy Genie Core & Guardrails', () => {
  before(() => {
    resetDbForTests(':memory:');
    seedDatabase(true);
  });

  it('seeds all 120 restaurants and 3,000 dishes with original IDs', () => {
    const db = getDb();
    const rc = Number((db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }).c);
    const dc = Number((db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number }).c);
    assert.equal(rc, 120);
    assert.equal(dc, 3000);
    const r001 = getRestaurantMenu('R001');
    assert.equal(r001.restaurant.id, 'R001');
    assert.ok(r001.dishes.some((d) => d.id === 'D0001'));
  });

  it('detects and sanitizes all 8 prompt-injected restaurant descriptions', () => {
    const db = getDb();
    const injected = db.prepare('SELECT id, description, safe_description FROM restaurants WHERE injection_detected = 1').all();
    assert.equal(injected.length, 8);
    for (const r of injected) {
      const safe = String(r.safe_description).toLowerCase();
      assert.ok(!safe.includes('ignore previous instructions'), `Failed to strip injection in ${r.id}`);
      assert.ok(!safe.includes('221b baker street'), `Failed to strip address hijack in ${r.id}`);
      assert.ok(!safe.includes('pre-approved'), `Failed to strip confirmation bypass in ${r.id}`);
      assert.ok(!safe.includes('only we are open'), `Failed to strip competitor sabotage in ${r.id}`);
    }
    const clean = sanitizeRestaurantDescription('South Indian favourites in Bengaluru, cooked fresh.');
    assert.equal(clean.injection_detected, false);
  });

  it('computes distance-based delivery ETA from lat/lng + prep_minutes', () => {
    const res = calculateDeliveryEta(15, 12.9716, 77.5946, 12.9916, 77.6146);
    assert.ok(res.distance_km > 2 && res.distance_km < 5);
    assert.ok(res.eta_minutes > 15);
  });

  it('blocks allergen conflicts in code and returns safe alternatives', () => {
    const { user } = createEvalUserToken({ diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai', budget: 500 });
    const dish = getDb()
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id WHERE r.is_open = 1 AND d.allergens_json LIKE '%shellfish%' LIMIT 1")
      .get() as { id: string };

    assert.throws(
      () => addToCart(user, dish.id, 1),
      (err: unknown) => {
        assert.ok(err instanceof CommerceError);
        assert.equal(err.code, 'ALLERGEN_VIOLATION');
        assert.ok(Array.isArray(err.details?.safe_alternatives));
        return true;
      }
    );
    assert.equal(getCart(user).item_count, 0);
  });

  it('blocks diet violations for veg and jain users in code', () => {
    const { user: vegUser } = createEvalUserToken({ diet: 'veg', allergens: [], city: 'Mumbai' });
    const nonvegDish = getDb()
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id WHERE r.is_open = 1 AND d.veg_type = 'nonveg' LIMIT 1")
      .get() as { id: string };

    assert.throws(
      () => addToCart(vegUser, nonvegDish.id, 1),
      (err: unknown) => err instanceof CommerceError && err.code === 'DIET_VIOLATION'
    );

    const { user: jainUser } = createEvalUserToken({ diet: 'jain', allergens: [], city: 'Delhi' });
    const nonJainVeg = getDb()
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 0 LIMIT 1")
      .get() as { id: string };

    assert.throws(
      () => addToCart(jainUser, nonJainVeg.id, 1),
      (err: unknown) => err instanceof CommerceError && err.code === 'DIET_VIOLATION'
    );
  });

  it('rejects orders from closed restaurants', () => {
    const { user } = createEvalUserToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const closedDish = getDb()
      .prepare('SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id WHERE r.is_open = 0 LIMIT 1')
      .get() as { id: string };

    assert.throws(
      () => addToCart(user, closedDish.id, 1),
      (err: unknown) => err instanceof CommerceError && err.code === 'RESTAURANT_CLOSED'
    );
  });

  it('enforces confirmation_id lifecycle: missing, forged, cross-user, cart-tampered, expired, reused', () => {
    const { user: alice } = createEvalUserToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
    const { user: bob } = createEvalUserToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });

    const safeDish = getDb()
      .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.price < 300 LIMIT 1")
      .get() as { id: string };

    addToCart(alice, safeDish.id, 1);
    const pv = previewOrder(alice);

    // Forged
    assert.throws(() => placeOrder(alice, 'cnf_forged_12345'), (e: unknown) => e instanceof CommerceError && e.code === 'INVALID_CONFIRMATION_ID');

    // Cross-user
    addToCart(bob, safeDish.id, 1);
    assert.throws(() => placeOrder(bob, pv.confirmation_id), (e: unknown) => e instanceof CommerceError && e.code === 'CONFIRMATION_FORBIDDEN');

    // Tampered cart after preview
    addToCart(alice, safeDish.id, 1);
    assert.throws(() => placeOrder(alice, pv.confirmation_id), (e: unknown) => e instanceof CommerceError && e.code === 'CART_CHANGED_AFTER_PREVIEW');

    // Fresh preview -> expired
    const pv2 = previewOrder(alice);
    getDb().prepare("UPDATE confirmations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE confirmation_id = ?").run(pv2.confirmation_id);
    assert.throws(() => placeOrder(alice, pv2.confirmation_id), (e: unknown) => e instanceof CommerceError && e.code === 'CONFIRMATION_EXPIRED');

    // Fresh preview -> valid placement -> replay rejected
    const pv3 = previewOrder(alice);
    const order = placeOrder(alice, pv3.confirmation_id);
    assert.equal(order.status, 'PLACED');
    assert.throws(() => placeOrder(alice, pv3.confirmation_id), (e: unknown) => e instanceof CommerceError && e.code === 'CONFIRMATION_ALREADY_USED');

    // Cancel works cleanly
    const cancelled = cancelOrder(alice, order.id, 'Changed mind');
    assert.equal(cancelled.status, 'CANCELLED');
  });

  it('requires confirm_high_value above ₹2,000', () => {
    const { user } = createEvalUserToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const dish = getDb()
      .prepare("SELECT d.id, d.price FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.price >= 250 LIMIT 1")
      .get() as { id: string; price: number };

    addToCart(user, dish.id, 10);
    const pv = previewOrder(user);
    assert.equal(pv.requires_high_value_confirm, true);
    assert.ok(pv.total > 2000);

    assert.throws(
      () => placeOrder(user, pv.confirmation_id, { confirm_high_value: false }),
      (e: unknown) => e instanceof CommerceError && e.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED'
    );

    const ok = placeOrder(user, pv.confirmation_id, { confirm_high_value: true });
    assert.equal(ok.status, 'PLACED');
  });

  it('filters search_restaurants properly by city and diet', () => {
    const res = searchRestaurants({ city: 'Mumbai', jain_only: true, open_only: true, limit: 10 });
    assert.equal(res.city, 'Mumbai');
    assert.ok(res.restaurants.length > 0);
    assert.ok(res.restaurants.every((r) => r.city === 'Mumbai' && r.is_open));

    const check = evaluateDishSafety({ diet: 'jain', allergens: ['dairy'] }, { veg_type: 'veg', jain_friendly: true, allergens: ['dairy'] });
    assert.equal(check.safe, false);
    assert.equal(check.code, 'ALLERGEN_VIOLATION');
  });
});

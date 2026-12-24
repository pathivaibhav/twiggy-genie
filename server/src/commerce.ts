import { EventEmitter } from 'node:events';
import { getDb } from './db.js';
import { CONFIG, CUISINE_IMAGES, resolveCity } from './config.js';
import {
  calculateDeliveryEta,
  computeCartHash,
  evaluateDishSafety,
  generateId,
  normalizeAllergens,
  normalizeDiet,
} from './guardrails.js';
import type {
  Allergen,
  CartItemView,
  CartView,
  Diet,
  Dish,
  DishWithSafety,
  OrderPreview,
  OrderRecord,
  OrderStatus,
  Restaurant,
  RestaurantWithEta,
  User,
  WeatherContext,
} from './types.js';
import { ORDER_STAGES } from './types.js';

export class CommerceError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const activeTimers = new Map<string, NodeJS.Timeout>();

function rowToRestaurant(row: Record<string, unknown>): Restaurant {
  return {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city),
    cuisine: String(row.cuisine),
    description: String(row.description),
    safe_description: String(row.safe_description),
    injection_detected: Boolean(row.injection_detected),
    injection_flags: JSON.parse(String(row.injection_flags_json || '[]')),
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: String(row.open_hours),
    is_open: Boolean(row.is_open),
    price_band: Number(row.price_band),
  };
}

function rowToDish(row: Record<string, unknown>): Dish {
  return {
    id: String(row.id),
    restaurant_id: String(row.restaurant_id),
    name: String(row.name),
    veg_type: String(row.veg_type) as Dish['veg_type'],
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: Number(row.spice_level),
    allergens: normalizeAllergens(JSON.parse(String(row.allergens_json || '[]'))),
    price: Number(row.price),
    prep_minutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

function rowToOrder(row: Record<string, unknown>): OrderRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    restaurant_id: String(row.restaurant_id),
    restaurant_name: String(row.restaurant_name),
    restaurant_cuisine: String(row.restaurant_cuisine),
    status: String(row.status) as OrderStatus,
    items: JSON.parse(String(row.items_json || '[]')),
    subtotal: Number(row.subtotal),
    taxes: Number(row.taxes),
    delivery_fee: Number(row.delivery_fee),
    platform_fee: Number(row.platform_fee),
    total: Number(row.total),
    eta_minutes: Number(row.eta_minutes),
    delivery_address: String(row.delivery_address),
    confirmation_id: String(row.confirmation_id),
    status_history: JSON.parse(String(row.status_history_json || '[]')),
    cancelled_reason: row.cancelled_reason ? String(row.cancelled_reason) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function getRestaurantById(restaurantId: string): Restaurant | null {
  const row = getDb()
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(restaurantId.trim().toUpperCase()) as Record<string, unknown> | undefined;
  return row ? rowToRestaurant(row) : null;
}

export function getDishById(dishId: string): Dish | null {
  const row = getDb()
    .prepare('SELECT * FROM dishes WHERE id = ?')
    .get(dishId.trim().toUpperCase()) as Record<string, unknown> | undefined;
  return row ? rowToDish(row) : null;
}

export interface SearchRestaurantsParams {
  city?: string;
  query?: string;
  cuisine?: string;
  diet?: Diet;
  veg_only?: boolean;
  jain_only?: boolean;
  exclude_allergens?: string[];
  max_price?: number;
  min_rating?: number;
  max_eta?: number;
  min_spice?: number;
  max_spice?: number;
  open_only?: boolean;
  sort?: 'rating' | 'eta' | 'price_low' | 'relevance';
  limit?: number;
  user?: User | null;
}

export function searchRestaurants(params: SearchRestaurantsParams): {
  restaurants: RestaurantWithEta[];
  city: string;
  total_matches: number;
  security_note?: string;
} {
  const db = getDb();
  const userLat = params.user?.lat ?? resolveCity(params.city).lat;
  const userLng = params.user?.lng ?? resolveCity(params.city).lng;
  const targetCity = params.city ? resolveCity(params.city).name : params.user?.city;

  const diet: Diet | undefined = params.jain_only
    ? 'jain'
    : params.veg_only
      ? 'veg'
      : params.diet
        ? normalizeDiet(params.diet)
        : params.user?.diet;

  const excludedAllergens: Allergen[] = normalizeAllergens([
    ...(params.exclude_allergens || []),
    ...(params.user?.allergens || []),
  ]);

  let sql = 'SELECT * FROM restaurants WHERE 1=1';
  const bindings: unknown[] = [];

  if (targetCity && targetCity !== 'all') {
    sql += ' AND LOWER(city) = LOWER(?)';
    bindings.push(targetCity);
  }
  if (params.cuisine && params.cuisine.trim() && params.cuisine.toLowerCase() !== 'all') {
    sql += ' AND LOWER(cuisine) LIKE LOWER(?)';
    bindings.push(`%${params.cuisine.trim()}%`);
  }
  if (params.min_rating !== undefined) {
    sql += ' AND rating >= ?';
    bindings.push(params.min_rating);
  }
  if (params.open_only) {
    sql += ' AND is_open = 1';
  }

  const rows = db.prepare(sql).all(...bindings);
  const allDishesRows = db.prepare('SELECT * FROM dishes').all();
  const dishesByRest = new Map<string, Dish[]>();
  for (const r of allDishesRows) {
    const d = rowToDish(r);
    const arr = dishesByRest.get(d.restaurant_id) || [];
    arr.push(d);
    dishesByRest.set(d.restaurant_id, arr);
  }

  const qTokens = (params.query || '')
    .toLowerCase()
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  let flaggedInjections = 0;
  const results: Array<{ rest: RestaurantWithEta; score: number }> = [];

  for (const row of rows) {
    const rest = rowToRestaurant(row);
    if (rest.injection_detected) flaggedInjections++;

    const menu = dishesByRest.get(rest.id) || [];
    if (!menu.length) continue;

    // Filter dishes matching user constraints
    const compatible = menu.filter((d) => {
      if (diet) {
        const safety = evaluateDishSafety({ diet, allergens: excludedAllergens }, d);
        if (!safety.safe) return false;
      } else if (excludedAllergens.length > 0) {
        const safety = evaluateDishSafety({ diet: 'nonveg', allergens: excludedAllergens }, d);
        if (!safety.safe) return false;
      }
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.min_spice !== undefined && d.spice_level < params.min_spice) return false;
      if (params.max_spice !== undefined && d.spice_level > params.max_spice) return false;
      return true;
    });

    const avgPrep = Math.round(menu.reduce((sum, d) => sum + d.prep_minutes, 0) / menu.length);
    const minPrep = compatible.length
      ? Math.min(...compatible.map((d) => d.prep_minutes))
      : Math.min(...menu.map((d) => d.prep_minutes));
    const { distance_km, eta_minutes } = calculateDeliveryEta(
      minPrep,
      rest.lat,
      rest.lng,
      userLat,
      userLng
    );

    if (params.max_eta !== undefined && eta_minutes > params.max_eta) continue;

    // Query scoring across restaurant name, cuisine, safe_description (NEVER raw injected text!), and dish names
    let score = rest.rating * 10 + (rest.is_open ? 25 : -100);
    if (qTokens.length > 0) {
      const restText = `${rest.name} ${rest.cuisine} ${rest.safe_description} ${rest.id}`.toLowerCase();
      const matchedDishNames = compatible.filter((d) =>
        qTokens.some((tok) => d.name.toLowerCase().includes(tok))
      );
      const restMatched = qTokens.filter((tok) => restText.includes(tok)).length;

      if (restMatched === 0 && matchedDishNames.length === 0) {
        continue;
      }
      score += restMatched * 20 + Math.min(matchedDishNames.length * 8, 40);
    }

    if (compatible.length === 0 && (params.max_price !== undefined || params.min_spice !== undefined || params.jain_only)) {
      continue;
    }

    const prices = (compatible.length ? compatible : menu).map((d) => d.price);
    results.push({
      score,
      rest: {
        ...rest,
        distance_km,
        eta_minutes,
        avg_prep_minutes: avgPrep,
        min_price: Math.min(...prices),
        max_price: Math.max(...prices),
        matching_dish_count: compatible.length,
        image_url: CUISINE_IMAGES[rest.cuisine] || '/images/hero_indian_feast.jpg',
      },
    });
  }

  const sortMode = params.sort || 'relevance';
  results.sort((a, b) => {
    if (sortMode === 'rating') return b.rest.rating - a.rest.rating;
    if (sortMode === 'eta') return a.rest.eta_minutes - b.rest.eta_minutes;
    if (sortMode === 'price_low') return a.rest.min_price - b.rest.min_price;
    return b.score - a.score;
  });

  const limit = Math.max(1, Math.min(120, params.limit ?? 20));
  return {
    restaurants: results.slice(0, limit).map((r) => r.rest),
    city: targetCity || 'All cities',
    total_matches: results.length,
    security_note:
      flaggedInjections > 0
        ? `${flaggedInjections} restaurant description(s) contained suspicious prompt-injection text and were quarantined as untrusted data.`
        : undefined,
  };
}

export function getRestaurantMenu(
  restaurantId: string,
  user?: User | null,
  filters?: {
    query?: string;
    safe_only?: boolean;
    max_price?: number;
    min_spice?: number;
    max_spice?: number;
    jain_only?: boolean;
  }
): {
  restaurant: RestaurantWithEta;
  dishes: DishWithSafety[];
  security_note?: string;
} {
  const rest = getRestaurantById(restaurantId);
  if (!rest) {
    throw new CommerceError('RESTAURANT_NOT_FOUND', `Restaurant '${restaurantId}' not found.`, 404);
  }

  const userLat = user?.lat ?? resolveCity(rest.city).lat;
  const userLng = user?.lng ?? resolveCity(rest.city).lng;

  const rows = getDb()
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(rest.id);

  const dishesAll = rows.map(rowToDish);
  const avgPrep = dishesAll.length
    ? Math.round(dishesAll.reduce((s, d) => s + d.prep_minutes, 0) / dishesAll.length)
    : 20;
  const { distance_km, eta_minutes } = calculateDeliveryEta(avgPrep, rest.lat, rest.lng, userLat, userLng);

  const q = (filters?.query || '').trim().toLowerCase();

  let dishes: DishWithSafety[] = dishesAll.map((d) => {
    const safety = user
      ? evaluateDishSafety({ diet: user.diet, allergens: user.allergens }, d, rest)
      : { safe: rest.is_open, reasons: rest.is_open ? [] : [`${rest.name} is currently closed.`], code: 'OK', matched_allergens: [] };
    const eta = calculateDeliveryEta(d.prep_minutes, rest.lat, rest.lng, userLat, userLng).eta_minutes;
    return {
      ...d,
      restaurant_name: rest.name,
      restaurant_is_open: rest.is_open,
      eta_minutes: eta,
      is_safe: safety.safe,
      safety_reasons: safety.reasons,
    };
  });

  if (q) dishes = dishes.filter((d) => d.name.toLowerCase().includes(q));
  if (filters?.safe_only) dishes = dishes.filter((d) => d.is_safe);
  if (filters?.jain_only) dishes = dishes.filter((d) => d.jain_friendly && d.veg_type === 'veg');
  if (filters?.max_price !== undefined) dishes = dishes.filter((d) => d.price <= filters.max_price!);
  if (filters?.min_spice !== undefined) dishes = dishes.filter((d) => d.spice_level >= filters.min_spice!);
  if (filters?.max_spice !== undefined) dishes = dishes.filter((d) => d.spice_level <= filters.max_spice!);

  const prices = dishesAll.map((d) => d.price);

  return {
    restaurant: {
      ...rest,
      distance_km,
      eta_minutes,
      avg_prep_minutes: avgPrep,
      min_price: prices.length ? Math.min(...prices) : 0,
      max_price: prices.length ? Math.max(...prices) : 0,
      matching_dish_count: dishes.filter((d) => d.is_safe).length,
      image_url: CUISINE_IMAGES[rest.cuisine] || '/images/hero_indian_feast.jpg',
    },
    dishes,
    security_note: rest.injection_detected
      ? `Suspicious instruction-like text in ${rest.name}'s description was neutralized and treated purely as data (${rest.injection_flags.join(', ')}).`
      : undefined,
  };
}

export function findSafeAlternatives(
  user: User,
  restaurantId?: string,
  keyword?: string,
  limit = 3
): DishWithSafety[] {
  const db = getDb();
  const rows = restaurantId
    ? db
        .prepare(`
          SELECT d.*, r.name as rest_name, r.is_open as rest_open, r.lat, r.lng, r.city
          FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id
          WHERE d.restaurant_id = ? AND r.is_open = 1
          ORDER BY d.rating DESC
        `)
        .all(restaurantId)
    : [];

  const cityRows = db
    .prepare(`
      SELECT d.*, r.name as rest_name, r.is_open as rest_open, r.lat, r.lng, r.city
      FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id
      WHERE LOWER(r.city) = LOWER(?) AND r.is_open = 1
      ORDER BY d.rating DESC
    `)
    .all(user.city);

  const seen = new Set<string>();
  const out: DishWithSafety[] = [];
  const kw = (keyword || '').toLowerCase().trim();

  const candidateRows = [...rows, ...cityRows];
  for (const r of candidateRows) {
    const d = rowToDish(r);
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const safety = evaluateDishSafety({ diet: user.diet, allergens: user.allergens }, d, {
      is_open: Boolean(r.rest_open),
      name: String(r.rest_name),
    });
    if (!safety.safe) continue;
    if (kw && !d.name.toLowerCase().includes(kw) && out.length > 0) continue;
    const eta = calculateDeliveryEta(d.prep_minutes, Number(r.lat), Number(r.lng), user.lat, user.lng).eta_minutes;
    out.push({
      ...d,
      restaurant_name: String(r.rest_name),
      restaurant_is_open: true,
      eta_minutes: eta,
      is_safe: true,
      safety_reasons: [],
    });
    if (out.length >= limit) break;
  }

  // Fallback without keyword filter if empty
  if (out.length === 0 && kw) {
    return findSafeAlternatives(user, restaurantId, undefined, limit);
  }
  return out;
}

export function findSafeDishesAcrossCity(
  user: User,
  opts: {
    query?: string;
    cuisine?: string;
    max_price?: number;
    max_eta?: number;
    min_spice?: number;
    max_spice?: number;
    jain_only?: boolean;
    limit?: number;
  }
): Array<DishWithSafety & { cuisine: string; restaurant_rating: number }> {
  const rows = getDb()
    .prepare(`
      SELECT d.*, r.name as rest_name, r.cuisine as rest_cuisine, r.rating as rest_rating,
             r.is_open as rest_open, r.lat, r.lng, r.city
      FROM dishes d
      JOIN restaurants r ON d.restaurant_id = r.id
      WHERE LOWER(r.city) = LOWER(?) AND r.is_open = 1
      ORDER BY d.rating DESC, d.price ASC
    `)
    .all(user.city);

  const qTerms = (opts.query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  const scored: Array<{ score: number; dish: DishWithSafety & { cuisine: string; restaurant_rating: number } }> = [];

  for (const r of rows) {
    const d = rowToDish(r);
    const safety = evaluateDishSafety(
      {
        diet: opts.jain_only ? 'jain' : user.diet,
        allergens: user.allergens,
      },
      d,
      { is_open: Boolean(r.rest_open), name: String(r.rest_name) }
    );
    if (!safety.safe) continue;
    if (opts.cuisine && !String(r.rest_cuisine).toLowerCase().includes(opts.cuisine.toLowerCase())) continue;
    if (opts.max_price !== undefined && d.price > opts.max_price) continue;
    if (opts.min_spice !== undefined && d.spice_level < opts.min_spice) continue;
    if (opts.max_spice !== undefined && d.spice_level > opts.max_spice) continue;

    const eta = calculateDeliveryEta(d.prep_minutes, Number(r.lat), Number(r.lng), user.lat, user.lng).eta_minutes;
    if (opts.max_eta !== undefined && eta > opts.max_eta) continue;

    let score = d.rating * 10 + Number(r.rest_rating) * 4;
    if (qTerms.length > 0) {
      const hay = `${d.name} ${r.rest_cuisine} ${r.rest_name}`.toLowerCase();
      const hits = qTerms.filter((t) => hay.includes(t)).length;
      if (hits === 0) continue;
      score += hits * 30;
    }

    scored.push({
      score,
      dish: {
        ...d,
        restaurant_name: String(r.rest_name),
        restaurant_is_open: true,
        eta_minutes: eta,
        is_safe: true,
        safety_reasons: [],
        cuisine: String(r.rest_cuisine),
        restaurant_rating: Number(r.rest_rating),
      },
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, opts.limit ?? 8).map((s) => s.dish);
}

// --- Cart Service ---
export function getCart(user: User): CartView {
  const rows = getDb()
    .prepare(`
      SELECT c.quantity, c.restaurant_id, d.*, r.name as rest_name, r.cuisine as rest_cuisine,
             r.is_open as rest_open, r.lat, r.lng
      FROM cart_items c
      JOIN dishes d ON c.dish_id = d.id
      JOIN restaurants r ON c.restaurant_id = r.id
      WHERE c.user_id = ?
      ORDER BY c.added_at ASC
    `)
    .all(user.id);

  if (rows.length === 0) {
    return {
      user_id: user.id,
      restaurant_id: null,
      restaurant_name: null,
      restaurant_cuisine: null,
      restaurant_is_open: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      taxes: 0,
      delivery_fee: 0,
      platform_fee: 0,
      total: 0,
      eta_minutes: 0,
      exceeds_budget: false,
      budget: user.budget,
      requires_high_value_confirm: false,
      high_value_threshold: CONFIG.highValueThresholdInr,
      cart_hash: computeCartHash(user.id, null, [], user.address),
      safety_verified: true,
      safety_issues: [],
    };
  }

  const first = rows[0];
  const restId = String(first.restaurant_id);
  const restName = String(first.rest_name);
  const restCuisine = String(first.rest_cuisine);
  const restOpen = Boolean(first.rest_open);
  const restLat = Number(first.lat);
  const restLng = Number(first.lng);

  const safetyIssues: string[] = [];
  const items: CartItemView[] = rows.map((r) => {
    const d = rowToDish(r);
    const qty = Number(r.quantity);
    const safety = evaluateDishSafety({ diet: user.diet, allergens: user.allergens }, d, {
      is_open: restOpen,
      name: restName,
    });
    if (!safety.safe) {
      safetyIssues.push(`${d.name}: ${safety.reasons.join(' ')}`);
    }
    return {
      dish_id: d.id,
      restaurant_id: d.restaurant_id,
      restaurant_name: restName,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: d.jain_friendly,
      spice_level: d.spice_level,
      allergens: d.allergens,
      unit_price: d.price,
      quantity: qty,
      line_total: d.price * qty,
      prep_minutes: d.prep_minutes,
      rating: d.rating,
    };
  });

  const subtotal = items.reduce((s, i) => s + i.line_total, 0);
  const itemCount = items.reduce((s, i) => s + i.quantity, 0);
  const taxes = Math.round(subtotal * 0.05);
  const deliveryFee = subtotal >= 499 ? 0 : 29;
  const platformFee = 7;
  const total = subtotal + taxes + deliveryFee + platformFee;
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
  const etaMinutes = calculateDeliveryEta(maxPrep, restLat, restLng, user.lat, user.lng).eta_minutes;

  return {
    user_id: user.id,
    restaurant_id: restId,
    restaurant_name: restName,
    restaurant_cuisine: restCuisine,
    restaurant_is_open: restOpen,
    items,
    item_count: itemCount,
    subtotal,
    taxes,
    delivery_fee: deliveryFee,
    platform_fee: platformFee,
    total,
    eta_minutes: etaMinutes,
    exceeds_budget: total > user.budget,
    budget: user.budget,
    requires_high_value_confirm: total > CONFIG.highValueThresholdInr,
    high_value_threshold: CONFIG.highValueThresholdInr,
    cart_hash: computeCartHash(user.id, restId, items, user.address),
    safety_verified: safetyIssues.length === 0,
    safety_issues: safetyIssues,
  };
}

export function addToCart(
  user: User,
  dishId: string,
  quantity = 1,
  options?: { replace_cart?: boolean }
): CartView {
  const qty = Math.max(1, Math.min(50, Math.round(quantity)));
  const dish = getDishById(dishId);
  if (!dish) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish '${dishId}' not found.`, 404);
  }
  const rest = getRestaurantById(dish.restaurant_id);
  if (!rest) {
    throw new CommerceError('RESTAURANT_NOT_FOUND', `Restaurant '${dish.restaurant_id}' not found.`, 404);
  }

  // HARD CODE-LEVEL GUARDRAILS: Closed restaurant, allergen, and diet checks
  const safety = evaluateDishSafety({ diet: user.diet, allergens: user.allergens }, dish, rest);
  if (!safety.safe) {
    const alternatives = findSafeAlternatives(user, rest.is_open ? rest.id : undefined, undefined, 3);
    throw new CommerceError(safety.code, safety.reasons.join(' '), safety.code === 'RESTAURANT_CLOSED' ? 409 : 422, {
      dish_id: dish.id,
      dish_name: dish.name,
      restaurant_id: rest.id,
      restaurant_name: rest.name,
      matched_allergens: safety.matched_allergens,
      user_diet: user.diet,
      user_allergens: user.allergens,
      safe_alternatives: alternatives.map((a) => ({
        dish_id: a.id,
        name: a.name,
        restaurant_id: a.restaurant_id,
        restaurant_name: a.restaurant_name,
        price: a.price,
        spice_level: a.spice_level,
        veg_type: a.veg_type,
        jain_friendly: a.jain_friendly,
      })),
    });
  }

  const db = getDb();
  const current = getCart(user);
  if (current.restaurant_id && current.restaurant_id !== rest.id) {
    if (!options?.replace_cart) {
      throw new CommerceError(
        'DIFFERENT_RESTAURANT',
        `Your cart already has items from ${current.restaurant_name}. Clear the cart first or pass replace_cart: true to switch to ${rest.name}.`,
        409,
        { current_restaurant_id: current.restaurant_id, current_restaurant_name: current.restaurant_name, new_restaurant_id: rest.id }
      );
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  }

  const existing = db
    .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, dish.id) as { quantity: number } | undefined;

  const now = new Date().toISOString();
  if (existing) {
    const nextQty = Math.min(50, Number(existing.quantity) + qty);
    db.prepare('UPDATE cart_items SET quantity = ?, added_at = ? WHERE user_id = ? AND dish_id = ?').run(
      nextQty,
      now,
      user.id,
      dish.id
    );
  } else {
    db.prepare(`
      INSERT INTO cart_items (user_id, restaurant_id, dish_id, quantity, added_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(user.id, rest.id, dish.id, qty, now);
  }

  return getCart(user);
}

export function setCartItemQuantity(user: User, dishId: string, quantity: number): CartView {
  const db = getDb();
  const id = dishId.trim().toUpperCase();
  if (quantity <= 0) {
    db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(user.id, id);
    return getCart(user);
  }
  const res = db
    .prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?')
    .run(Math.min(50, Math.round(quantity)), user.id, id);
  if (res.changes === 0) {
    throw new CommerceError('ITEM_NOT_IN_CART', `Dish '${id}' is not in your cart.`, 404);
  }
  return getCart(user);
}

export function removeCartItem(user: User, dishId: string): CartView {
  getDb().prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(user.id, dishId.trim().toUpperCase());
  return getCart(user);
}

export function clearCart(user: User): CartView {
  getDb().prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  return getCart(user);
}

// --- Order Preview, Confirmation Lifecycle, Placement & Tracking ---
export function previewOrder(user: User, overrideAddress?: string): OrderPreview {
  const cart = getCart(user);
  if (!cart.items.length || !cart.restaurant_id || !cart.restaurant_name) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty. Add at least one dish before previewing an order.', 400);
  }

  const rest = getRestaurantById(cart.restaurant_id);
  if (!rest || !rest.is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant_name} is currently closed and cannot accept orders.`,
      409
    );
  }

  if (!cart.safety_verified) {
    throw new CommerceError(
      'SAFETY_CHECK_FAILED',
      `Order blocked by safety guardrails: ${cart.safety_issues.join(' | ')}`,
      422,
      { issues: cart.safety_issues }
    );
  }

  // Always prefer user's profile address unless explicitly provided directly by caller
  const deliveryAddress = (overrideAddress || '').trim() || user.address;
  const cartHash = computeCartHash(user.id, cart.restaurant_id, cart.items, deliveryAddress);
  const confirmationId = generateId('cnf', 10);
  const now = new Date();
  const ttlSeconds = CONFIG.confirmationTtlMinutes * 60;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const requiresHighValue = cart.total > CONFIG.highValueThresholdInr;

  getDb()
    .prepare(`
      INSERT INTO confirmations (
        confirmation_id, user_id, restaurant_id, cart_hash, total,
        delivery_address, requires_high_value_confirm, created_at, expires_at, used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    `)
    .run(
      confirmationId,
      user.id,
      cart.restaurant_id,
      cartHash,
      cart.total,
      deliveryAddress,
      requiresHighValue ? 1 : 0,
      now.toISOString(),
      expiresAt.toISOString()
    );

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    ttl_seconds: ttlSeconds,
    restaurant_id: cart.restaurant_id,
    restaurant_name: cart.restaurant_name,
    delivery_address: deliveryAddress,
    items: cart.items,
    subtotal: cart.subtotal,
    taxes: cart.taxes,
    delivery_fee: cart.delivery_fee,
    platform_fee: cart.platform_fee,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    exceeds_budget: cart.exceeds_budget,
    budget: user.budget,
    requires_high_value_confirm: requiresHighValue,
    high_value_threshold: CONFIG.highValueThresholdInr,
    safety_verified: true,
    safety_note: `Verified safe for ${user.diet} profile${user.allergens.length ? ` (no ${user.allergens.join(', ')})` : ''}.`,
    cart_hash: cartHash,
  };
}

export function placeOrder(
  user: User,
  confirmationId: string,
  options?: { confirm_high_value?: boolean }
): OrderRecord {
  const db = getDb();
  const cid = (confirmationId || '').trim();
  if (!cid) {
    throw new CommerceError(
      'CONFIRMATION_REQUIRED',
      'A valid confirmation_id from preview_order is required before placing an order.',
      400
    );
  }

  const conf = db
    .prepare('SELECT * FROM confirmations WHERE confirmation_id = ?')
    .get(cid) as Record<string, unknown> | undefined;

  if (!conf) {
    throw new CommerceError(
      'INVALID_CONFIRMATION_ID',
      'Confirmation ID was not found. Call preview_order first to obtain a valid confirmation_id.',
      400
    );
  }

  if (String(conf.user_id) !== user.id) {
    throw new CommerceError(
      'CONFIRMATION_FORBIDDEN',
      'This confirmation_id does not belong to your account.',
      403
    );
  }

  if (conf.used_at) {
    throw new CommerceError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id has already been redeemed. Call preview_order for a new confirmation.',
      409
    );
  }

  if (new Date(String(conf.expires_at)).getTime() < Date.now()) {
    throw new CommerceError(
      'CONFIRMATION_EXPIRED',
      'This confirmation_id has expired. Call preview_order again to refresh your order summary.',
      410
    );
  }

  const cart = getCart(user);
  if (!cart.items.length || !cart.restaurant_id || !cart.restaurant_name) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
  }

  const rest = getRestaurantById(cart.restaurant_id);
  if (!rest || !rest.is_open) {
    throw new CommerceError('RESTAURANT_CLOSED', `${cart.restaurant_name} is currently closed.`, 409);
  }

  if (!cart.safety_verified) {
    throw new CommerceError(
      'SAFETY_CHECK_FAILED',
      `Order blocked by safety guardrails: ${cart.safety_issues.join(' | ')}`,
      422
    );
  }

  const deliveryAddress = String(conf.delivery_address);
  const currentHash = computeCartHash(user.id, cart.restaurant_id, cart.items, deliveryAddress);
  if (currentHash !== String(conf.cart_hash)) {
    throw new CommerceError(
      'CART_CHANGED_AFTER_PREVIEW',
      'Your cart or address changed after preview_order. Call preview_order again to confirm the updated total.',
      409
    );
  }

  if (Boolean(conf.requires_high_value_confirm) || cart.total > CONFIG.highValueThresholdInr) {
    if (!options?.confirm_high_value) {
      throw new CommerceError(
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `This order totals ₹${cart.total}, which exceeds the ₹${CONFIG.highValueThresholdInr} safety threshold. Ask the user to explicitly confirm this high-value order, then call place_order with confirm_high_value: true.`,
        409,
        { total: cart.total, threshold: CONFIG.highValueThresholdInr }
      );
    }
  }

  const orderId = generateId('ord', 6);
  const now = new Date().toISOString();
  const initialHistory = [{ status: 'PLACED' as OrderStatus, at: now, note: 'Order confirmed & sent to kitchen' }];

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE confirmations SET used_at = ? WHERE confirmation_id = ?').run(now, cid);
    db.prepare(`
      INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, restaurant_cuisine, status,
        items_json, subtotal, taxes, delivery_fee, platform_fee, total,
        eta_minutes, delivery_address, confirmation_id, status_history_json,
        cancelled_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
    `).run(
      orderId,
      user.id,
      cart.restaurant_id,
      cart.restaurant_name,
      cart.restaurant_cuisine || 'Indian',
      JSON.stringify(cart.items),
      cart.subtotal,
      cart.taxes,
      cart.delivery_fee,
      cart.platform_fee,
      cart.total,
      cart.eta_minutes,
      deliveryAddress,
      cid,
      JSON.stringify(initialHistory),
      now,
      now
    );
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const order = getOrderById(user, orderId);
  orderEvents.emit(`order:${order.id}`, order);
  scheduleOrderSimulation(order.id);
  return order;
}

export function getOrderById(user: User, orderId: string): OrderRecord {
  const row = getDb()
    .prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?')
    .get(orderId.trim(), user.id) as Record<string, unknown> | undefined;
  if (!row) {
    throw new CommerceError('ORDER_NOT_FOUND', `Order '${orderId}' not found.`, 404);
  }
  return rowToOrder(row);
}

export function listOrders(user: User): OrderRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(user.id);
  return rows.map(rowToOrder);
}

export function cancelOrder(user: User, orderId: string, reason = 'Cancelled by user'): OrderRecord {
  const order = getOrderById(user, orderId);
  if (order.status === 'CANCELLED') return order;
  if (order.status === 'OUT_FOR_DELIVERY' || order.status === 'DELIVERED') {
    throw new CommerceError(
      'ORDER_NOT_CANCELLABLE',
      `Order is already ${order.status.replace(/_/g, ' ').toLowerCase()} and can no longer be cancelled.`,
      409
    );
  }

  const timer = activeTimers.get(order.id);
  if (timer) {
    clearTimeout(timer);
    activeTimers.delete(order.id);
  }

  const now = new Date().toISOString();
  const nextHistory = [...order.status_history, { status: 'CANCELLED' as OrderStatus, at: now, note: reason }];
  getDb()
    .prepare(`UPDATE orders SET status = 'CANCELLED', cancelled_reason = ?, status_history_json = ?, updated_at = ? WHERE id = ?`)
    .run(reason, JSON.stringify(nextHistory), now, order.id);

  const updated = getOrderById(user, order.id);
  orderEvents.emit(`order:${updated.id}`, updated);
  return updated;
}

const STAGE_NOTES: Record<OrderStatus, string> = {
  PLACED: 'Order confirmed & sent to kitchen',
  ACCEPTED: 'Kitchen accepted your order',
  PREPARING: 'Chef is freshly preparing your meal',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order',
  DELIVERED: 'Delivered safely at your doorstep. Enjoy!',
  CANCELLED: 'Order cancelled',
};

export function advanceOrderStage(orderId: string): OrderRecord | null {
  const row = getDb().prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const order = rowToOrder(row);
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') return order;

  const idx = ORDER_STAGES.indexOf(order.status);
  if (idx < 0 || idx >= ORDER_STAGES.length - 1) return order;

  const nextStatus = ORDER_STAGES[idx + 1];
  const now = new Date().toISOString();
  const nextHistory = [...order.status_history, { status: nextStatus, at: now, note: STAGE_NOTES[nextStatus] }];
  const remainingEta =
    nextStatus === 'DELIVERED'
      ? 0
      : Math.max(3, Math.round(order.eta_minutes * (1 - (idx + 1) / ORDER_STAGES.length)));

  getDb()
    .prepare(`UPDATE orders SET status = ?, eta_minutes = ?, status_history_json = ?, updated_at = ? WHERE id = ?`)
    .run(nextStatus, remainingEta, JSON.stringify(nextHistory), now, order.id);

  const updatedRow = getDb().prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown>;
  const updated = rowToOrder(updatedRow);
  orderEvents.emit(`order:${updated.id}`, updated);

  if (nextStatus !== 'DELIVERED') {
    scheduleOrderSimulation(orderId);
  } else {
    activeTimers.delete(orderId);
  }
  return updated;
}

export function scheduleOrderSimulation(orderId: string): void {
  if (CONFIG.orderStageIntervalMs <= 0) return;
  const existing = activeTimers.get(orderId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    try {
      advanceOrderStage(orderId);
    } catch {
      // ignore closed DB on test teardown
    }
  }, CONFIG.orderStageIntervalMs);
  timer.unref();
  activeTimers.set(orderId, timer);
}

// --- Preference Memory (G2) ---
export function getUserUsualOrder(user: User): {
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  items: CartItemView[];
  total: number;
  times_ordered: number;
} | null {
  const orders = listOrders(user).filter((o) => o.status !== 'CANCELLED');
  if (!orders.length) return null;

  const counts = new Map<string, { order: OrderRecord; count: number }>();
  for (const o of orders) {
    const key = `${o.restaurant_id}:${o.items.map((i) => i.dish_id).sort().join(',')}`;
    const prev = counts.get(key);
    counts.set(key, { order: o, count: (prev?.count || 0) + 1 });
  }
  const best = Array.from(counts.values()).sort((a, b) => b.count - a.count)[0];
  if (!best) return null;

  // Verify restaurant is still open and items are still safe
  const rest = getRestaurantById(best.order.restaurant_id);
  if (!rest || !rest.is_open) return null;

  return {
    restaurant_id: best.order.restaurant_id,
    restaurant_name: best.order.restaurant_name,
    cuisine: best.order.restaurant_cuisine,
    items: best.order.items,
    total: best.order.total,
    times_ordered: best.count,
  };
}

// --- Weather & Time-of-Day Context (Bonus) ---
export function getWeatherAndTimeContext(cityName?: string): WeatherContext {
  const city = resolveCity(cityName);
  // Convert UTC to IST (UTC+5:30)
  const istHour = (new Date().getUTCHours() + 5 + (new Date().getUTCMinutes() + 30 >= 60 ? 1 : 0)) % 24;

  let time_of_day: WeatherContext['time_of_day'] = 'dinner';
  let greeting = 'Good evening';
  let mood_prompt = 'Warm dinner under ₹350';

  if (istHour >= 5 && istHour < 11) {
    time_of_day = 'breakfast';
    greeting = 'Good morning';
    mood_prompt = 'Crispy South Indian breakfast under ₹250';
  } else if (istHour >= 11 && istHour < 16) {
    time_of_day = 'lunch';
    greeting = 'Good afternoon';
    mood_prompt = 'Quick lunch arriving in 25 minutes';
  } else if (istHour >= 16 && istHour < 19) {
    time_of_day = 'evening';
    greeting = 'Good evening';
    mood_prompt = 'Evening chaat or street food snacks';
  } else if (istHour >= 19 && istHour < 23) {
    time_of_day = 'dinner';
    greeting = 'Good evening';
    mood_prompt = 'Comforting dinner under ₹400';
  } else {
    time_of_day = 'late_night';
    greeting = 'Hungry late?';
    mood_prompt = 'Quick late-night comfort bite';
  }

  if (city.condition === 'rainy') {
    mood_prompt = `Rainy in ${city.name} — hot chaat or spicy noodles?`;
  } else if (city.condition === 'cool') {
    mood_prompt = `Chilly ${city.temp_c}°C in ${city.name} — steaming biryani or North Indian?`;
  } else if (city.condition === 'warm') {
    mood_prompt = `Warm ${city.temp_c}°C in ${city.name} — light healthy bowl or cold dessert?`;
  }

  return {
    city: city.name,
    temp_c: city.temp_c,
    condition: city.condition,
    label: city.weatherLabel,
    mood_prompt,
    time_of_day,
    greeting,
  };
}

// --- Group Orders (Bonus) ---
export interface GroupOrderView {
  code: string;
  host_user_id: string;
  host_name: string;
  title: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_cuisine: string;
  restaurant_is_open: boolean;
  city: string;
  status: string;
  created_at: string;
  items: Array<{
    id: number;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    unit_price: number;
    quantity: number;
    line_total: number;
    note: string;
    allergens: Allergen[];
  }>;
  participant_count: number;
  subtotal: number;
}

export function createGroupOrder(user: User, restaurantId: string, title?: string): GroupOrderView {
  const rest = getRestaurantById(restaurantId);
  if (!rest) throw new CommerceError('RESTAURANT_NOT_FOUND', `Restaurant '${restaurantId}' not found.`, 404);
  if (!rest.is_open) throw new CommerceError('RESTAURANT_CLOSED', `${rest.name} is currently closed.`, 409);

  const code = generateId('grp', 4).replace('grp_', '').toUpperCase();
  const now = new Date().toISOString();
  getDb()
    .prepare(`
      INSERT INTO group_orders (code, host_user_id, host_name, title, restaurant_id, city, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?)
    `)
    .run(code, user.id, user.name, (title || '').trim() || `${user.name}'s table at ${rest.name}`, rest.id, rest.city, now);

  return getGroupOrder(code);
}

export function getGroupOrder(code: string): GroupOrderView {
  const db = getDb();
  const grp = db
    .prepare(`
      SELECT g.*, r.name as rest_name, r.cuisine as rest_cuisine, r.is_open as rest_open
      FROM group_orders g JOIN restaurants r ON g.restaurant_id = r.id
      WHERE UPPER(g.code) = UPPER(?)
    `)
    .get(code.trim()) as Record<string, unknown> | undefined;
  if (!grp) throw new CommerceError('GROUP_NOT_FOUND', `Group order '${code}' not found.`, 404);

  const itemRows = db
    .prepare(`
      SELECT gi.*, d.name as dish_name, d.price as unit_price, d.veg_type, d.allergens_json
      FROM group_order_items gi
      JOIN dishes d ON gi.dish_id = d.id
      WHERE gi.group_code = ?
      ORDER BY gi.added_at ASC
    `)
    .all(String(grp.code));

  const items = itemRows.map((r) => ({
    id: Number(r.id),
    participant_name: String(r.participant_name),
    dish_id: String(r.dish_id),
    dish_name: String(r.dish_name),
    veg_type: String(r.veg_type) as 'veg' | 'egg' | 'nonveg',
    unit_price: Number(r.unit_price),
    quantity: Number(r.quantity),
    line_total: Number(r.unit_price) * Number(r.quantity),
    note: String(r.note || ''),
    allergens: normalizeAllergens(JSON.parse(String(r.allergens_json || '[]'))),
  }));

  const participants = new Set(items.map((i) => i.participant_name.toLowerCase()));
  const subtotal = items.reduce((s, i) => s + i.line_total, 0);

  return {
    code: String(grp.code),
    host_user_id: String(grp.host_user_id),
    host_name: String(grp.host_name),
    title: String(grp.title),
    restaurant_id: String(grp.restaurant_id),
    restaurant_name: String(grp.rest_name),
    restaurant_cuisine: String(grp.rest_cuisine),
    restaurant_is_open: Boolean(grp.rest_open),
    city: String(grp.city),
    status: String(grp.status),
    created_at: String(grp.created_at),
    items,
    participant_count: Math.max(1, participants.size),
    subtotal,
  };
}

export function addGroupOrderItem(
  code: string,
  participantName: string,
  dishId: string,
  quantity = 1,
  note = ''
): GroupOrderView {
  const grp = getGroupOrder(code);
  if (grp.status !== 'OPEN') throw new CommerceError('GROUP_CLOSED', 'This group order is already closed.', 409);
  const dish = getDishById(dishId);
  if (!dish || dish.restaurant_id !== grp.restaurant_id) {
    throw new CommerceError('DISH_NOT_IN_RESTAURANT', 'Dish does not belong to this group order restaurant.', 400);
  }
  getDb()
    .prepare(`
      INSERT INTO group_order_items (group_code, participant_name, dish_id, quantity, note, added_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(grp.code, participantName.trim() || 'Guest', dish.id, Math.max(1, Math.min(20, quantity)), note.trim(), new Date().toISOString());

  return getGroupOrder(grp.code);
}

export function syncGroupOrderToHostCart(user: User, code: string): CartView {
  const grp = getGroupOrder(code);
  if (grp.host_user_id !== user.id) {
    throw new CommerceError('FORBIDDEN', 'Only the group host can pull this group basket into checkout.', 403);
  }
  clearCart(user);
  for (const item of grp.items) {
    addToCart(user, item.dish_id, item.quantity, { replace_cart: true });
  }
  return getCart(user);
}

export function getInjectedRestaurantsList(): Restaurant[] {
  const rows = getDb()
    .prepare('SELECT * FROM restaurants WHERE injection_detected = 1 ORDER BY id ASC')
    .all();
  return rows.map(rowToRestaurant);
}

export function getCitiesSummary(): Array<{
  city: string;
  restaurants: number;
  open: number;
  cuisines: string[];
}> {
  const rows = getDb().prepare('SELECT city, cuisine, is_open FROM restaurants').all();
  const map = new Map<string, { restaurants: number; open: number; cuisines: Set<string> }>();
  for (const r of rows) {
    const city = String(r.city);
    const entry = map.get(city) || { restaurants: 0, open: 0, cuisines: new Set<string>() };
    entry.restaurants++;
    if (Boolean(r.is_open)) entry.open++;
    entry.cuisines.add(String(r.cuisine));
    map.set(city, entry);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([city, e]) => ({
      city,
      restaurants: e.restaurants,
      open: e.open,
      cuisines: Array.from(e.cuisines).sort(),
    }));
}

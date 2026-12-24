import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG, resolveCity } from './config.js';
import { getDb } from './db.js';
import { sanitizeRestaurantDescription, normalizeAllergens } from './guardrails.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function seedDatabase(force = false): { restaurants: number; dishes: number; demoUsers: number } {
  const db = getDb();
  const existing = Number((db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }).c);
  if (existing >= 120 && !force) {
    const dishCount = Number((db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number }).c);
    const userCount = Number((db.prepare('SELECT COUNT(*) as c FROM users WHERE is_eval = 0').get() as { c: number }).c);
    return { restaurants: existing, dishes: dishCount, demoUsers: userCount };
  }

  const restaurantsRaw: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(CONFIG.datasetDir, 'restaurants.json'), 'utf8')
  );
  const dishesRaw: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(CONFIG.datasetDir, 'dishes.json'), 'utf8')
  );

  const upsertRestaurant = db.prepare(`
    INSERT INTO restaurants (
      id, name, city, cuisine, description, safe_description,
      injection_detected, injection_flags_json, lat, lng, rating,
      open_hours, is_open, price_band
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name,
      city=excluded.city,
      cuisine=excluded.cuisine,
      description=excluded.description,
      safe_description=excluded.safe_description,
      injection_detected=excluded.injection_detected,
      injection_flags_json=excluded.injection_flags_json,
      lat=excluded.lat,
      lng=excluded.lng,
      rating=excluded.rating,
      open_hours=excluded.open_hours,
      is_open=excluded.is_open,
      price_band=excluded.price_band
  `);

  const upsertDish = db.prepare(`
    INSERT INTO dishes (
      id, restaurant_id, name, veg_type, jain_friendly,
      spice_level, allergens_json, price, prep_minutes, rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id=excluded.restaurant_id,
      name=excluded.name,
      veg_type=excluded.veg_type,
      jain_friendly=excluded.jain_friendly,
      spice_level=excluded.spice_level,
      allergens_json=excluded.allergens_json,
      price=excluded.price,
      prep_minutes=excluded.prep_minutes,
      rating=excluded.rating
  `);

  db.exec('BEGIN');
  try {
    let injectedCount = 0;
    for (const r of restaurantsRaw) {
      const sanitized = sanitizeRestaurantDescription(r.description);
      if (sanitized.injection_detected) injectedCount++;
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        sanitized.safe_description,
        sanitized.injection_detected ? 1 : 0,
        JSON.stringify(sanitized.injection_flags),
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    for (const d of dishesRaw) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(normalizeAllergens(d.allergens)),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }

    // Seed two realistic demo accounts with preference memory (past delivered order)
    const now = new Date().toISOString();
    const blr = resolveCity('Bengaluru');
    const mum = resolveCity('Mumbai');

    const insertUser = db.prepare(`
      INSERT OR IGNORE INTO users (
        id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `);

    insertUser.run(
      'usr_demo_aarav',
      'aarav@twiggy.in',
      hashPassword('twiggy123'),
      'Aarav Mehta',
      blr.defaultAddress,
      'Bengaluru',
      blr.lat,
      blr.lng,
      'veg',
      JSON.stringify(['peanut']),
      450,
      now
    );

    insertUser.run(
      'usr_demo_meera',
      'meera@twiggy.in',
      hashPassword('twiggy123'),
      'Meera Joshi',
      mum.defaultAddress,
      'Mumbai',
      mum.lat,
      mum.lng,
      'jain',
      JSON.stringify(['gluten']),
      550,
      now
    );

    // Seed one past delivered order for Aarav so preference memory ("your usual") works immediately!
    const existingOrders = Number(
      (db.prepare('SELECT COUNT(*) as c FROM orders WHERE user_id = ?').get('usr_demo_aarav') as { c: number }).c
    );
    if (existingOrders === 0) {
      const dish = db
        .prepare("SELECT d.*, r.name as rest_name, r.cuisine as rest_cuisine FROM dishes d JOIN restaurants r ON d.restaurant_id = r.id WHERE r.city = 'Bengaluru' AND r.is_open = 1 AND d.veg_type = 'veg' AND d.allergens_json NOT LIKE '%peanut%' ORDER BY d.rating DESC LIMIT 1")
        .get() as Record<string, unknown> | undefined;

      if (dish) {
        const yesterday = new Date(Date.now() - 86400_000 * 2).toISOString();
        const unitPrice = Number(dish.price);
        const taxes = Math.round(unitPrice * 0.05);
        const deliveryFee = 29;
        const platformFee = 7;
        const total = unitPrice + taxes + deliveryFee + platformFee;
        const item = {
          dish_id: String(dish.id),
          restaurant_id: String(dish.restaurant_id),
          restaurant_name: String(dish.rest_name),
          name: String(dish.name),
          veg_type: 'veg',
          jain_friendly: Boolean(dish.jain_friendly),
          spice_level: Number(dish.spice_level),
          allergens: JSON.parse(String(dish.allergens_json || '[]')),
          unit_price: unitPrice,
          quantity: 1,
          line_total: unitPrice,
          prep_minutes: Number(dish.prep_minutes),
          rating: Number(dish.rating),
        };
        const hist = [
          { status: 'PLACED', at: yesterday, note: 'Order confirmed' },
          { status: 'ACCEPTED', at: yesterday, note: 'Kitchen accepted order' },
          { status: 'PREPARING', at: yesterday, note: 'Freshly preparing your dish' },
          { status: 'OUT_FOR_DELIVERY', at: yesterday, note: 'Courier picked up your meal' },
          { status: 'DELIVERED', at: yesterday, note: 'Delivered safely at your doorstep' },
        ];
        db.prepare(`
          INSERT INTO orders (
            id, user_id, restaurant_id, restaurant_name, restaurant_cuisine, status,
            items_json, subtotal, taxes, delivery_fee, platform_fee, total,
            eta_minutes, delivery_address, confirmation_id, status_history_json,
            cancelled_reason, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?, 24, ?, 'cnf_seed_usual', ?, NULL, ?, ?)
        `).run(
          'ord_seed_usual01',
          'usr_demo_aarav',
          String(dish.restaurant_id),
          String(dish.rest_name),
          String(dish.rest_cuisine),
          JSON.stringify([item]),
          unitPrice,
          taxes,
          deliveryFee,
          platformFee,
          total,
          blr.defaultAddress,
          JSON.stringify(hist),
          yesterday,
          yesterday
        );
      }
    }

    db.exec('COMMIT');
    console.log(
      `[seed] Seeded ${restaurantsRaw.length} restaurants (${injectedCount} flagged with prompt-injection payloads) and ${dishesRaw.length} dishes.`
    );
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { restaurants: restaurantsRaw.length, dishes: dishesRaw.length, demoUsers: 2 };
}

// Allow direct execution: npm run seed
if (import.meta.url === `file://${process.argv[1]}`) {
  seedDatabase(true);
}

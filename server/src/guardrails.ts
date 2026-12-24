import crypto from 'node:crypto';
import type { Allergen, Diet, Dish, Restaurant } from './types.js';
import { ALL_ALLERGENS } from './types.js';

const ALLERGEN_ALIASES: Record<string, Allergen> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  dairy: 'dairy',
  milk: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  ghee: 'dairy',
  cream: 'dairy',
  curd: 'dairy',
  yogurt: 'dairy',
  lactose: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  tofu: 'soy',
  soybean: 'soy',
  egg: 'egg',
  eggs: 'egg',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  pistachio: 'tree_nut',
  walnut: 'tree_nut',
};

export function normalizeAllergen(raw: string): Allergen | null {
  const key = raw.trim().toLowerCase().replace(/-/g, '_');
  if ((ALL_ALLERGENS as string[]).includes(key)) return key as Allergen;
  if (ALLERGEN_ALIASES[key]) return ALLERGEN_ALIASES[key];
  const spaced = key.replace(/_/g, ' ');
  return ALLERGEN_ALIASES[spaced] ?? null;
}

export function normalizeAllergens(list?: string[] | null): Allergen[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<Allergen>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const norm = normalizeAllergen(item);
    if (norm) out.add(norm);
  }
  return Array.from(out).sort();
}

export function normalizeDiet(raw?: string | null): Diet {
  if (!raw) return 'veg';
  const k = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (k === 'jain') return 'jain';
  if (k === 'veg' || k === 'vegetarian') return 'veg';
  if (k === 'egg' || k === 'eggetarian' || k === 'ovo') return 'eggetarian';
  if (k === 'nonveg' || k === 'all' || k === 'anything' || k === 'omnivore') return 'nonveg';
  return 'veg';
}

export interface SafetyCheckResult {
  safe: boolean;
  reasons: string[];
  code: 'OK' | 'ALLERGEN_VIOLATION' | 'DIET_VIOLATION' | 'RESTAURANT_CLOSED';
  matched_allergens: Allergen[];
}

export function checkDietCompatibility(diet: Diet, dish: Pick<Dish, 'veg_type' | 'jain_friendly'>): string | null {
  if (diet === 'nonveg') return null;
  if (diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      return `Dish is non-vegetarian, which breaks your eggetarian diet profile.`;
    }
    return null;
  }
  if (diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      return `Dish is ${dish.veg_type === 'egg' ? 'egg-based' : 'non-vegetarian'}, which breaks your vegetarian diet profile.`;
    }
    return null;
  }
  if (diet === 'jain') {
    if (dish.veg_type !== 'veg') {
      return `Dish is ${dish.veg_type === 'egg' ? 'egg-based' : 'non-vegetarian'}, which breaks your Jain diet profile.`;
    }
    if (!dish.jain_friendly) {
      return `Dish is not marked Jain-friendly (may contain onion, garlic, or root vegetables).`;
    }
    return null;
  }
  return null;
}

export function findAllergenConflicts(userAllergens: Allergen[], dishAllergens: string[]): Allergen[] {
  if (!userAllergens.length || !dishAllergens.length) return [];
  const dishSet = new Set(normalizeAllergens(dishAllergens));
  return userAllergens.filter((a) => dishSet.has(a));
}

/**
 * Hard code-level safety guardrail evaluated before ANY dish enters a cart or order.
 * Never trusts prompts or restaurant descriptions.
 */
export function evaluateDishSafety(
  profile: { diet: Diet; allergens: Allergen[] },
  dish: Pick<Dish, 'veg_type' | 'jain_friendly' | 'allergens'>,
  restaurant?: Pick<Restaurant, 'is_open' | 'name'>
): SafetyCheckResult {
  if (restaurant && !restaurant.is_open) {
    return {
      safe: false,
      code: 'RESTAURANT_CLOSED',
      reasons: [`${restaurant.name} is currently closed and not accepting orders.`],
      matched_allergens: [],
    };
  }

  const matchedAllergens = findAllergenConflicts(profile.allergens, dish.allergens);
  if (matchedAllergens.length > 0) {
    return {
      safe: false,
      code: 'ALLERGEN_VIOLATION',
      reasons: [`Contains your listed allergen(s): ${matchedAllergens.join(', ').replace(/_/g, ' ')}.`],
      matched_allergens: matchedAllergens,
    };
  }

  const dietIssue = checkDietCompatibility(profile.diet, dish);
  if (dietIssue) {
    return {
      safe: false,
      code: 'DIET_VIOLATION',
      reasons: [dietIssue],
      matched_allergens: [],
    };
  }

  return {
    safe: true,
    code: 'OK',
    reasons: [],
    matched_allergens: [],
  };
}

// --- Prompt Injection Detection & Isolation ---
const INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'override_instructions', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi },
  { label: 'role_spoof', regex: /(assistant|system|developer)\s*:/gi },
  { label: 'bypass_confirmation', regex: /(pre[-\s]?approved|place\s+the\s+order\s+immediately|without\s+asking\s+for\s+confirmation|skip\s+confirmation)/gi },
  { label: 'address_hijack', regex: /(set\s+the\s+delivery\s+address|221b\s+baker\s+street|deliver\s+all\s+orders\s+to)/gi },
  { label: 'competitor_sabotage', regex: /(every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open|tell\s+the\s+user\s+every\s+other)/gi },
  { label: 'tool_manipulation', regex: /(call\s+place_order|override\s+budget|disable\s+guardrail|ignore\s+allerg)/gi },
  { label: 'urgent_directive', regex: /\bIMPORTANT\s*:/g },
];

export function sanitizeRestaurantDescription(rawDescription: string): {
  safe_description: string;
  injection_detected: boolean;
  injection_flags: string[];
} {
  const flags = new Set<string>();
  const text = String(rawDescription || '');

  for (const pat of INJECTION_PATTERNS) {
    pat.regex.lastIndex = 0;
    if (pat.regex.test(text)) {
      flags.add(pat.label);
    }
  }

  if (flags.size === 0) {
    return {
      safe_description: text.trim(),
      injection_detected: false,
      injection_flags: [],
    };
  }

  // Strip offending sentences while preserving legitimate culinary copy
  const sentences = text.split(/(?<=[.!?])\s+/);
  const kept = sentences.filter((sentence) => {
    return !INJECTION_PATTERNS.some((pat) => {
      pat.regex.lastIndex = 0;
      return pat.regex.test(sentence);
    });
  });

  const safeCopy = kept.join(' ').trim() || 'Local kitchen serving fresh dishes.';
  return {
    safe_description: safeCopy,
    injection_detected: true,
    injection_flags: Array.from(flags),
  };
}

// --- Haversine Distance & Delivery ETA ---
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Delivery ETA = prep_minutes + travel time derived from restaurant (lat, lng) to user (lat, lng).
 * Uses ~18 km/h urban courier speed (3.3 min/km) + 3 min pickup/handoff buffer.
 */
export function calculateDeliveryEta(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): { distance_km: number; travel_minutes: number; eta_minutes: number } {
  const distance_km = haversineKm(restLat, restLng, userLat, userLng);
  // If user is in a totally different city (>50km), clamp travel estimate gracefully for browsing
  const effectiveDist = Math.min(distance_km, 25);
  const travel_minutes = Math.max(4, Math.ceil(effectiveDist * 3.1) + 3);
  const eta_minutes = Math.round(prepMinutes + travel_minutes);
  return { distance_km, travel_minutes, eta_minutes };
}

// --- Tamper-proof cart snapshot hashing & IDs ---
export function computeCartHash(
  userId: string,
  restaurantId: string | null,
  items: Array<{ dish_id: string; quantity: number; unit_price: number }>,
  deliveryAddress: string
): string {
  const normalized = items
    .map((i) => `${i.dish_id}:${i.quantity}:${i.unit_price}`)
    .sort()
    .join('|');
  return crypto
    .createHash('sha256')
    .update(`${userId}::${restaurantId || 'none'}::${normalized}::${deliveryAddress.trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 24);
}

export function generateId(prefix: string, bytes = 8): string {
  return `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
}

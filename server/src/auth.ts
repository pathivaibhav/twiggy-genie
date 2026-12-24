import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from './db.js';
import { resolveCity } from './config.js';
import { generateId, normalizeAllergens, normalizeDiet } from './guardrails.js';
import { hashPassword } from './seed.js';
import type { Allergen, Diet, User } from './types.js';

export interface AuthenticatedRequest extends Request {
  user?: User;
  bearerToken?: string;
}

function rowToUser(row: Record<string, unknown>): User {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    address: String(row.address),
    city: String(row.city),
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: normalizeDiet(String(row.diet)),
    allergens: normalizeAllergens(JSON.parse(String(row.allergens_json || '[]'))),
    budget: Number(row.budget),
    is_eval: Boolean(row.is_eval),
    created_at: String(row.created_at),
  };
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function issueToken(userId: string, label = 'web', ttlHours = 24 * 14): string {
  const db = getDb();
  const token = `twg_${crypto.randomBytes(24).toString('base64url')}`;
  const now = new Date();
  const expires = new Date(now.getTime() + ttlHours * 3600_000);
  db.prepare(`
    INSERT INTO tokens (token, user_id, label, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(token, userId, label, now.toISOString(), expires.toISOString());
  return token;
}

export function revokeToken(token: string): void {
  getDb().prepare('DELETE FROM tokens WHERE token = ?').run(token);
}

export function getUserByToken(token: string): User | null {
  if (!token) return null;
  const db = getDb();
  const row = db
    .prepare(`
      SELECT u.*, t.expires_at
      FROM tokens t
      JOIN users u ON t.user_id = u.id
      WHERE t.token = ?
    `)
    .get(token) as Record<string, unknown> | undefined;

  if (!row) return null;
  if (row.expires_at && new Date(String(row.expires_at)).getTime() < Date.now()) {
    db.prepare('DELETE FROM tokens WHERE token = ?').run(token);
    return null;
  }
  return rowToUser(row);
}

export function getUserById(userId: string): User | null {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToUser(row) : null;
}

export function createUser(input: {
  email: string;
  password: string;
  name: string;
  address?: string;
  city?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
  is_eval?: boolean;
}): { user: User; token: string } {
  const db = getDb();
  const cityMeta = resolveCity(input.city);
  const id = generateId(input.is_eval ? 'eval' : 'usr');
  const now = new Date().toISOString();
  const diet: Diet = normalizeDiet(input.diet);
  const allergens: Allergen[] = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.min(50000, Number(input.budget) || 500));
  const address = (input.address || '').trim() || cityMeta.defaultAddress;
  const passwordHash = hashPassword(input.password);

  db.prepare(`
    INSERT INTO users (
      id, email, password_hash, name, address, city, lat, lng,
      diet, allergens_json, budget, is_eval, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.email.trim().toLowerCase(),
    passwordHash,
    input.name.trim() || 'Twiggy Diner',
    address,
    cityMeta.name,
    cityMeta.lat,
    cityMeta.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    input.is_eval ? 1 : 0,
    now
  );

  const user = getUserById(id)!;
  const token = issueToken(user.id, input.is_eval ? 'eval' : 'web');
  return { user, token };
}

export function createEvalUserToken(profile: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  address?: string;
  name?: string;
}): { user: User; token: string } {
  const nonce = crypto.randomBytes(6).toString('hex');
  return createUser({
    email: `eval+${nonce}@twiggy-eval.local`,
    password: crypto.randomBytes(16).toString('hex'),
    name: profile.name || `Eval User (${normalizeDiet(profile.diet)})`,
    address: profile.address,
    city: profile.city || 'Bengaluru',
    diet: profile.diet || 'veg',
    allergens: profile.allergens || [],
    budget: profile.budget ?? 500,
    is_eval: true,
  });
}

export function loginUser(email: string, password: string): { user: User; token: string } | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (!verifyPassword(password, String(row.password_hash))) return null;
  const user = rowToUser(row);
  const token = issueToken(user.id, 'web');
  return { user, token };
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    address?: string;
    city?: string;
    diet?: string;
    allergens?: string[];
    budget?: number;
  }
): User {
  const current = getUserById(userId);
  if (!current) throw new Error('User not found');

  const cityMeta = patch.city ? resolveCity(patch.city) : resolveCity(current.city);
  const nextName = patch.name?.trim() || current.name;
  const nextAddress = patch.address?.trim() || (patch.city && patch.city !== current.city ? cityMeta.defaultAddress : current.address);
  const nextDiet = patch.diet !== undefined ? normalizeDiet(patch.diet) : current.diet;
  const nextAllergens = patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : current.allergens;
  const nextBudget = patch.budget !== undefined ? Math.max(50, Math.min(50000, Number(patch.budget))) : current.budget;

  getDb()
    .prepare(`
      UPDATE users
      SET name = ?, address = ?, city = ?, lat = ?, lng = ?,
          diet = ?, allergens_json = ?, budget = ?
      WHERE id = ?
    `)
    .run(
      nextName,
      nextAddress,
      cityMeta.name,
      cityMeta.lat,
      cityMeta.lng,
      nextDiet,
      JSON.stringify(nextAllergens),
      nextBudget,
      userId
    );

  return getUserById(userId)!;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith('bearer ')) {
    const t = header.slice(7).trim();
    if (t) return t;
  }
  const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (queryToken) return queryToken;
  return null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Pass Authorization: Bearer <token>.' });
    return;
  }
  const user = getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired bearer token.' });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}

export function optionalAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (token) {
    const user = getUserByToken(token);
    if (user) {
      req.user = user;
      req.bearerToken = token;
    }
  }
  next();
}

import { Router } from 'express';
import { z } from 'zod';
import {
  createUser,
  extractBearerToken,
  loginUser,
  requireAuth,
  revokeToken,
  updateUserProfile,
  type AuthenticatedRequest,
} from '../auth.js';
import { getUserUsualOrder, getWeatherAndTimeContext } from '../commerce.js';

export const authRouter = Router();

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  address: z.string().max(240).optional(),
  city: z.string().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().max(50000).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profileSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  address: z.string().min(3).max(240).optional(),
  city: z.string().optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().positive().max(50000).optional(),
});

authRouter.post('/signup', (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    return;
  }
  try {
    const { user, token } = createUser(parsed.data);
    res.status(201).json({ token, user });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
      return;
    }
    res.status(500).json({ error: 'SIGNUP_FAILED', message: msg });
  }
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    return;
  }
  const result = loginUser(parsed.data.email, parsed.data.password);
  if (!result) {
    res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Incorrect email or password.' });
    return;
  }
  res.json(result);
});

authRouter.post('/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) revokeToken(token);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const usual = getUserUsualOrder(user);
  const context = getWeatherAndTimeContext(user.city);
  res.json({ user, usual, context, token_prefix: req.bearerToken?.slice(0, 12) });
});

authRouter.patch('/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    return;
  }
  const updated = updateUserProfile(req.user!.id, parsed.data);
  const context = getWeatherAndTimeContext(updated.city);
  res.json({ user: updated, context });
});

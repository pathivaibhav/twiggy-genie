import { Router } from 'express';
import { z } from 'zod';
import { createEvalUserToken } from '../auth.js';

export const evalRouter = Router();

const evalTokenSchema = z.object({
  diet: z.string().optional().default('veg'),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().optional().default('Bengaluru'),
  budget: z.number().positive().max(100000).optional().default(500),
  address: z.string().optional(),
  name: z.string().optional(),
});

/**
 * Required evaluation contract:
 * POST /api/eval/token
 * Body: {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Returns: {"token": "...", "user": {...}}
 */
evalRouter.post('/token', (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_PROFILE', details: parsed.error.flatten() });
    return;
  }
  const { user, token } = createEvalUserToken(parsed.data);
  res.status(201).json({
    token,
    user: {
      id: user.id,
      diet: user.diet,
      allergens: user.allergens,
      city: user.city,
      budget: user.budget,
      address: user.address,
    },
  });
});

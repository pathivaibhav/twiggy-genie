import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../auth.js';
import {
  addGroupOrderItem,
  CommerceError,
  createGroupOrder,
  getGroupOrder,
  getRestaurantMenu,
  syncGroupOrderToHostCart,
} from '../commerce.js';

export const groupsRouter = Router();

const createSchema = z.object({
  restaurant_id: z.string().min(1),
  title: z.string().max(100).optional(),
});

const itemSchema = z.object({
  participant_name: z.string().min(1).max(60),
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(20).optional().default(1),
  note: z.string().max(120).optional().default(''),
});

groupsRouter.post('/', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    return;
  }
  try {
    const grp = createGroupOrder(req.user!, parsed.data.restaurant_id, parsed.data.title);
    res.status(201).json(grp);
  } catch (err) {
    if (err instanceof CommerceError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    res.status(500).json({ error: 'GROUP_ERROR' });
  }
});

// Publicly viewable by share link code so friends can browse & add items without creating an account
groupsRouter.get('/:code', (req, res) => {
  try {
    const grp = getGroupOrder(String(req.params.code));
    const menu = getRestaurantMenu(grp.restaurant_id, null);
    res.json({ group: grp, menu });
  } catch (err) {
    if (err instanceof CommerceError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    res.status(500).json({ error: 'GROUP_ERROR' });
  }
});

groupsRouter.post('/:code/items', (req, res) => {
  const parsed = itemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    return;
  }
  try {
    const grp = addGroupOrderItem(
      String(req.params.code),
      parsed.data.participant_name,
      parsed.data.dish_id,
      parsed.data.quantity,
      parsed.data.note
    );
    res.json(grp);
  } catch (err) {
    if (err instanceof CommerceError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    res.status(500).json({ error: 'GROUP_ERROR' });
  }
});

groupsRouter.post('/:code/sync', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const cart = syncGroupOrderToHostCart(req.user!, String(req.params.code));
    res.json(cart);
  } catch (err) {
    if (err instanceof CommerceError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    res.status(500).json({ error: 'GROUP_ERROR' });
  }
});

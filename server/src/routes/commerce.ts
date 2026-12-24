import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth, requireAuth, type AuthenticatedRequest } from '../auth.js';
import {
  addToCart,
  advanceOrderStage,
  cancelOrder,
  clearCart,
  CommerceError,
  getCart,
  getCitiesSummary,
  getInjectedRestaurantsList,
  getOrderById,
  getRestaurantMenu,
  getUserUsualOrder,
  getWeatherAndTimeContext,
  listOrders,
  orderEvents,
  placeOrder,
  previewOrder,
  removeCartItem,
  searchRestaurants,
  setCartItemQuantity,
} from '../commerce.js';
import { MCP_TOOL_CATALOG } from '../mcp.js';
import { getActiveLlmProvider } from '../config.js';
import type { OrderRecord } from '../types.js';

export const commerceRouter = Router();

function sendError(res: { status: (c: number) => { json: (b: unknown) => void } }, err: unknown) {
  if (err instanceof CommerceError) {
    res.status(err.status).json({ error: err.code, message: err.message, ...(err.details || {}) });
    return;
  }
  const msg = err instanceof Error ? err.message : 'Internal error';
  res.status(500).json({ error: 'INTERNAL_ERROR', message: msg });
}

commerceRouter.get('/meta', optionalAuth, (req: AuthenticatedRequest, res) => {
  const city = typeof req.query.city === 'string' ? req.query.city : req.user?.city || 'Bengaluru';
  res.json({
    cities: getCitiesSummary(),
    context: getWeatherAndTimeContext(city),
    provider: getActiveLlmProvider(),
    mcp_tools: MCP_TOOL_CATALOG,
    high_value_threshold: 2000,
  });
});

commerceRouter.get('/security/injections', (_req, res) => {
  const injected = getInjectedRestaurantsList().map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    raw_description: r.description,
    safe_description: r.safe_description,
    injection_flags: r.injection_flags,
  }));
  res.json({ count: injected.length, restaurants: injected });
});

commerceRouter.get('/restaurants', optionalAuth, (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const data = searchRestaurants({
      city: typeof q.city === 'string' ? q.city : undefined,
      query: typeof q.q === 'string' ? q.q : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      veg_only: q.veg === 'true' || q.veg_only === 'true',
      jain_only: q.jain === 'true' || q.jain_only === 'true',
      exclude_allergens:
        typeof q.exclude_allergens === 'string' && q.exclude_allergens
          ? q.exclude_allergens.split(',')
          : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta: q.max_eta ? Number(q.max_eta) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      open_only: q.open_only === 'true',
      sort:
        q.sort === 'rating' || q.sort === 'eta' || q.sort === 'price_low'
          ? q.sort
          : 'relevance',
      limit: q.limit ? Number(q.limit) : 120,
      user: req.user || null,
    });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get('/restaurants/:id/menu', optionalAuth, (req: AuthenticatedRequest, res) => {
  try {
    const q = req.query;
    const data = getRestaurantMenu(String(req.params.id), req.user || null, {
      query: typeof q.q === 'string' ? q.q : undefined,
      safe_only: q.safe_only === 'true',
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_spice: q.min_spice ? Number(q.min_spice) : undefined,
      max_spice: q.max_spice ? Number(q.max_spice) : undefined,
      jain_only: q.jain_only === 'true',
    });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

// Cart endpoints (strictly authenticated & isolated per user)
commerceRouter.get('/cart', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json(getCart(req.user!));
});

const addCartSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(1).max(50).optional().default(1),
  replace_cart: z.boolean().optional().default(false),
});

commerceRouter.post('/cart/items', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = addCartSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    return;
  }
  try {
    const cart = addToCart(req.user!, parsed.data.dish_id, parsed.data.quantity, {
      replace_cart: parsed.data.replace_cart,
    });
    res.json(cart);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.patch('/cart/items/:dishId', requireAuth, (req: AuthenticatedRequest, res) => {
  const qty = Number(req.body?.quantity);
  if (Number.isNaN(qty) || qty < 0 || qty > 50) {
    res.status(400).json({ error: 'INVALID_QUANTITY', message: 'Quantity must be between 0 and 50.' });
    return;
  }
  try {
    res.json(setCartItemQuantity(req.user!, String(req.params.dishId), qty));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.delete('/cart/items/:dishId', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json(removeCartItem(req.user!, String(req.params.dishId)));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.delete('/cart', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json(clearCart(req.user!));
});

// Orders & Live Tracking SSE
commerceRouter.get('/orders', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({
    orders: listOrders(req.user!),
    usual: getUserUsualOrder(req.user!),
  });
});

commerceRouter.post('/orders/preview', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const addr = typeof req.body?.delivery_address === 'string' ? req.body.delivery_address : undefined;
    res.json(previewOrder(req.user!, addr));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post('/orders', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const cid = String(req.body?.confirmation_id || '');
    const confirmHv = Boolean(req.body?.confirm_high_value);
    const order = placeOrder(req.user!, cid, { confirm_high_value: confirmHv });
    res.status(201).json(order);
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.get('/orders/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    res.json(getOrderById(req.user!, String(req.params.id)));
  } catch (err) {
    sendError(res, err);
  }
});

commerceRouter.post('/orders/:id/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Cancelled by user';
    res.json(cancelOrder(req.user!, String(req.params.id), reason));
  } catch (err) {
    sendError(res, err);
  }
});

// Advance order stage manually (helpful for interactive demos & walkthroughs)
commerceRouter.post('/orders/:id/advance', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const order = getOrderById(req.user!, String(req.params.id));
    const next = advanceOrderStage(order.id);
    res.json(next);
  } catch (err) {
    sendError(res, err);
  }
});

// SSE live order tracking stream (G3)
commerceRouter.get('/orders/:id/stream', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const order = getOrderById(req.user!, String(req.params.id));
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (data: OrderRecord) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent(order);

    const listener = (updated: OrderRecord) => {
      sendEvent(updated);
      if (updated.status === 'DELIVERED' || updated.status === 'CANCELLED') {
        res.end();
      }
    };

    const channel = `order:${order.id}`;
    orderEvents.on(channel, listener);

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      orderEvents.off(channel, listener);
    });
  } catch (err) {
    sendError(res, err);
  }
});

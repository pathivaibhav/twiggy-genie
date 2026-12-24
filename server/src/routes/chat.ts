import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthenticatedRequest } from '../auth.js';
import { getSessionMessages, listUserSessions, runGenieTurn } from '../agent/index.js';
import { getCart, getUserUsualOrder, getWeatherAndTimeContext } from '../commerce.js';

export const chatRouter = Router();

const messageSchema = z.object({
  text: z.string().min(1).max(1000),
  session_id: z.string().optional(),
});

chatRouter.get('/sessions', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({
    sessions: listUserSessions(req.user!),
    usual: getUserUsualOrder(req.user!),
    context: getWeatherAndTimeContext(req.user!.city),
  });
});

chatRouter.get('/sessions/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const messages = getSessionMessages(req.user!, String(req.params.id));
  res.json({ session_id: String(req.params.id), messages });
});

// Standard JSON chat turn (great for eval scripts & API callers)
chatRouter.post('/message', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = messageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    return;
  }
  try {
    const result = await runGenieTurn(req.user!, req.bearerToken!, parsed.data.text, parsed.data.session_id);
    const cart = getCart(req.user!);
    res.json({ ...result, cart });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Agent error';
    res.status(500).json({ error: 'AGENT_ERROR', message: msg });
  }
});

// Streaming SSE chat turn (G1: live tool-call trace + streamed reply tokens + rich cards)
chatRouter.post('/stream', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = messageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const emit = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    emit('status', { phase: 'thinking', text: 'Checking your profile & calling Twiggy MCP…' });

    const result = await runGenieTurn(req.user!, req.bearerToken!, parsed.data.text, parsed.data.session_id);
    emit('session', { session_id: result.session_id });

    // Stream each tool call trace step with crisp pacing
    for (const step of result.assistant_message.tool_trace) {
      emit('trace', step);
      await new Promise((r) => setTimeout(r, 45));
    }

    // Stream reply in smooth readable chunks
    const words = result.assistant_message.content.split(/(\s+)/);
    const chunkSize = 3;
    for (let i = 0; i < words.length; i += chunkSize) {
      const chunk = words.slice(i, i + chunkSize).join('');
      emit('token', { delta: chunk });
      await new Promise((r) => setTimeout(r, 18));
    }

    // Emit structured cards (previews, dishes, guardrail alerts, live order tracker)
    for (const card of result.assistant_message.cards) {
      emit('card', card);
    }

    const cart = getCart(req.user!);
    emit('done', {
      session_id: result.session_id,
      assistant_message: result.assistant_message,
      cart,
      meta: result.meta,
    });
    res.end();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Streaming agent error';
    emit('error', { message: msg });
    res.end();
  }
});

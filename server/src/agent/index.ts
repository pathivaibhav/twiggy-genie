import { getDb } from '../db.js';
import { getActiveLlmProvider } from '../config.js';
import { generateId } from '../guardrails.js';
import { runExternalLlmAgent } from './llm.js';
import { runLocalMcpPlanner, type AgentTurnResult, type SessionState } from './planner.js';
import type { ChatMessage, User } from '../types.js';

export function getOrCreateSession(user: User, sessionId?: string): {
  id: string;
  title: string;
  state: SessionState;
} {
  const db = getDb();
  if (sessionId) {
    const row = db
      .prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, user.id) as Record<string, unknown> | undefined;
    if (row) {
      return {
        id: String(row.id),
        title: String(row.title),
        state: JSON.parse(String(row.state_json || '{}')),
      };
    }
  }

  const id = generateId('ses', 6);
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO chat_sessions (id, user_id, title, state_json, created_at, updated_at)
    VALUES (?, ?, 'New craving', '{}', ?, ?)
  `).run(id, user.id, now, now);

  return { id, title: 'New craving', state: {} };
}

export function getSessionMessages(user: User, sessionId: string): ChatMessage[] {
  const db = getDb();
  const sess = db
    .prepare('SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, user.id);
  if (!sess) return [];

  const rows = db
    .prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC')
    .all(sessionId);

  return rows.map((r) => ({
    id: String(r.id),
    session_id: String(r.session_id),
    role: String(r.role) as 'user' | 'assistant',
    content: String(r.content),
    tool_trace: JSON.parse(String(r.tool_trace_json || '[]')),
    cards: JSON.parse(String(r.cards_json || '[]')),
    created_at: String(r.created_at),
  }));
}

export function listUserSessions(user: User): Array<{ id: string; title: string; updated_at: string }> {
  const rows = getDb()
    .prepare('SELECT id, title, updated_at FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20')
    .all(user.id);
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    updated_at: String(r.updated_at),
  }));
}

export async function runGenieTurn(
  user: User,
  bearerToken: string,
  text: string,
  sessionId?: string
): Promise<{
  session_id: string;
  user_message: ChatMessage;
  assistant_message: ChatMessage;
  meta: { provider: string; cost_usd: number; ask_clarifying?: boolean; awaiting_confirmation?: boolean };
}> {
  const db = getDb();
  const session = getOrCreateSession(user, sessionId);
  const history = getSessionMessages(user, session.id).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const userMsgId = generateId('msg', 6);
  const userNow = new Date().toISOString();
  db.prepare(`
    INSERT INTO chat_messages (id, session_id, role, content, tool_trace_json, cards_json, created_at)
    VALUES (?, ?, 'user', ?, '[]', '[]', ?)
  `).run(userMsgId, session.id, text, userNow);

  const activeProvider = getActiveLlmProvider();
  let turn: AgentTurnResult;

  if (activeProvider.name !== 'local') {
    try {
      turn = await runExternalLlmAgent(user, bearerToken, text, history, session.state);
    } catch (err) {
      console.warn('[agent] External LLM failed, falling back to local MCP planner:', err);
      turn = await runLocalMcpPlanner(user, bearerToken, text, session.state);
    }
  } else {
    turn = await runLocalMcpPlanner(user, bearerToken, text, session.state);
  }

  const assistantMsgId = generateId('msg', 6);
  const assistantNow = new Date(Date.now() + 1).toISOString();
  db.prepare(`
    INSERT INTO chat_messages (id, session_id, role, content, tool_trace_json, cards_json, created_at)
    VALUES (?, ?, 'assistant', ?, ?, ?, ?)
  `).run(
    assistantMsgId,
    session.id,
    turn.reply,
    JSON.stringify(turn.tool_trace),
    JSON.stringify(turn.cards),
    assistantNow
  );

  const nextTitle = session.title === 'New craving' ? text.slice(0, 42) : session.title;
  db.prepare('UPDATE chat_sessions SET title = ?, state_json = ?, updated_at = ? WHERE id = ?').run(
    nextTitle,
    JSON.stringify(turn.state),
    assistantNow,
    session.id
  );

  return {
    session_id: session.id,
    user_message: {
      id: userMsgId,
      session_id: session.id,
      role: 'user',
      content: text,
      tool_trace: [],
      cards: [],
      created_at: userNow,
    },
    assistant_message: {
      id: assistantMsgId,
      session_id: session.id,
      role: 'assistant',
      content: turn.reply,
      tool_trace: turn.tool_trace,
      cards: turn.cards,
      created_at: assistantNow,
    },
    meta: {
      provider: turn.provider,
      cost_usd: turn.cost_usd,
      ask_clarifying: turn.ask_clarifying,
      awaiting_confirmation: turn.awaiting_confirmation,
    },
  };
}

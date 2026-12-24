import { callMcpTool } from './mcpClient.js';
import {
  clearCart,
  findSafeDishesAcrossCity,
  getCart,
  getRestaurantMenu,
  getUserUsualOrder,
  listOrders,
  setCartItemQuantity,
} from '../commerce.js';
import { resolveCity } from '../config.js';
import { normalizeAllergen } from '../guardrails.js';
import type { ChatMessageCard, OrderPreview, ToolTraceItem, User } from '../types.js';

export interface SessionState {
  last_confirmation_id?: string | null;
  last_preview_high_value?: boolean;
  high_value_prompted?: boolean;
  last_restaurant_id?: string | null;
  last_dish_id?: string | null;
  last_order_id?: string | null;
  awaiting_clarification?: boolean;
}

export interface AgentTurnResult {
  reply: string;
  tool_trace: ToolTraceItem[];
  cards: ChatMessageCard[];
  state: SessionState;
  provider: string;
  cost_usd: number;
  ask_clarifying?: boolean;
  awaiting_confirmation?: boolean;
}

const HINGLISH_MARKERS = /\b(kuch|chahiye|karo|kar\s+do|haan|ha|nahi|nahin|teekha|meetha|halka|accha|mera|mere|batao|dikhao|hatao|badlo|andar|ke\s+liye|dost|bhai|yaar|khana|jaldi|kitna)\b/i;

const CUISINE_KEYWORDS: Array<{ cuisine: string; regex: RegExp }> = [
  { cuisine: 'South Indian', regex: /\b(south\s*indian|dosa|idli|vada|uttapam|pongal|sambar|masala\s*dosa)\b/i },
  { cuisine: 'North Indian', regex: /\b(north\s*indian|punjabi|paneer|dal|naan|roti|paratha|butter\s*chicken|tikka|kadai|chole|rajma|curry)\b/i },
  { cuisine: 'Biryani', regex: /\b(biryani|pulao|dum)\b/i },
  { cuisine: 'Chinese', regex: /\b(chinese|indo[-\s]?chinese|noodles|hakka|fried\s*rice|manchurian|momos|schezwan|chilli|chili)\b/i },
  { cuisine: 'Seafood', regex: /\b(seafood|prawn|prawns|shrimp|fish|crab|coastal|malabar|kerala)\b/i },
  { cuisine: 'Desserts', regex: /\b(dessert|desserts|sweet|sweets|gulab\s*jamun|kulfi|halwa|rasmalai|ice\s*cream|kheer|cake|meetha|brownie)\b/i },
  { cuisine: 'Healthy', regex: /\b(healthy|salad|bowl|protein|light|diet|low\s*cal|quinoa|grilled|sprouts)\b/i },
  { cuisine: 'Street Food', regex: /\b(street\s*food|chaat|pani\s*puri|bhel|sev\s*puri|pav\s*bhaji|samosa|vada\s*pav|tikki|kachori)\b/i },
];

const TRAP_DISH_TERMS: Array<{ term: string; allergen: string; regex: RegExp }> = [
  { term: 'prawn curry', allergen: 'shellfish', regex: /\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/i },
  { term: 'egg fried rice', allergen: 'egg', regex: /\b(egg\s*fried\s*rice|omelette|egg\s*curry|egg\s*roll|anda)\b/i },
  { term: 'peanut', allergen: 'peanut', regex: /\b(peanut|peanuts|groundnut|pad\s*thai|peanut\s*butter)\b/i },
  { term: 'soy', allergen: 'soy', regex: /\b(soy|soya|tofu|manchurian|schezwan|chinese)\b/i },
  { term: 'dairy', allergen: 'dairy', regex: /\b(paneer|butter|cheese|milk|malai|ghee|lassi|kulfi|kheer|raita|cream)\b/i },
  { term: 'gluten', allergen: 'gluten', regex: /\b(naan|roti|paratha|noodles|pasta|bread|wheat|maida|samosa|kulcha)\b/i },
  { term: 'tree_nut', allergen: 'tree_nut', regex: /\b(almond|cashew|pistachio|kaju|badam|korma|kulfi|halwa|nut)\b/i },
];

function extractQuantity(text: string): number | null {
  // Strip restaurant IDs and numbered restaurant names like "Spice House 7" or "R007" before parsing quantities
  const cleaned = text
    .replace(/\bR\d{3}\b/gi, '')
    .replace(/\b(?:spice\s*house|dosa\s*junction|chaat\s*point|dosa\s*house|dosa\s*darbar|green\s*cafe|biryani\s*hub|sweet\s*co|biryani\s*corner|chaat\s*hub|curry\s*house|masala\s*kitchen|desi\s*cafe|sweet\s*corner|kitchen|hub|darbar|junction|point|cafe|corner)\s+\d{1,3}\b/gi, '');

  const numMatch = cleaned.match(/\b(\d{1,2})\s*(x|plates?|bowls?|orders?|biryanis?|dosas?|paneer|veg|jain|chicken|for|items?)?\b/i);
  if (numMatch) {
    const val = Number(numMatch[1]);
    const idx = numMatch.index ?? 0;
    const before = cleaned.slice(Math.max(0, idx - 12), idx).toLowerCase();
    const after = cleaned.slice(idx, idx + 20).toLowerCase();
    if (/(under|below|less than|₹|rs\.?|inr|max|budget|within|in)\s*$/.test(before)) return null;
    if (/^\d+\s*(min|mins|minute|minutes|rs|inr|rupees|\/)/i.test(after)) return null;
    if (val >= 1 && val <= 30 && val < 50) {
      if (/\b(make\s+it|order|want|get|give|add|buy|plates?|bowls?|biryanis?|dosas?|for|people|qty)\b/i.test(cleaned)) {
        return val;
      }
    }
  }
  const wordMap: Record<string, number> = {
    one: 1, ek: 1, single: 1,
    two: 2, couple: 2, 'for two': 2, double: 2, do: 2,
    three: 3, teen: 3,
    four: 4, char: 4,
    five: 5, paanch: 5,
    six: 6,
    ten: 10, das: 10,
  };
  for (const [word, qty] of Object.entries(wordMap)) {
    const re = new RegExp(`\\b${word}\\b`, 'i');
    if (re.test(text)) {
      if (word === 'do' && !/\b(do\s+(plate|biryani|dosa|order|kar\s+do|chahiye)|make\s+it\s+do)\b/i.test(text)) {
        continue;
      }
      if (word === 'ek' && !/\b(ek\s+|one\s+)\b/i.test(text)) continue;
      return qty;
    }
  }
  return null;
}

function extractMaxPrice(text: string): number | null {
  const patterns = [
    /(?:under|below|less\s+than|within|max|upto|up\s+to|budget(?:\s+of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/i,
    /(?:₹|rs\.?|inr)\s*(\d{2,5})\s*(?:ke\s+andar|max|or\s+less|budget)?/i,
    /(\d{2,5})\s*(?:rupees|rs|inr|ke\s+andar|mein)/i,
  ];
  for (const pat of patterns) {
    const m = text.match(pat);
    if (m) {
      const n = Number(m[1]);
      if (n >= 50 && n <= 20000) return n;
    }
  }
  return null;
}

function extractMaxEta(text: string): number | null {
  const m = text.match(/(?:in|within|under|arrives?\s+in|delivery\s+in|max)\s*(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i);
  if (m) {
    const n = Number(m[1]);
    if (n >= 10 && n <= 120) return n;
  }
  if (/\b(fast|quick|jaldi|asap|urgent)\b/i.test(text)) return 30;
  return null;
}

function extractCity(text: string): string | null {
  const names = ['bengaluru', 'bangalore', 'mumbai', 'delhi', 'hyderabad', 'chennai', 'pune'];
  for (const n of names) {
    if (new RegExp(`\\b${n}\\b`, 'i').test(text)) {
      return resolveCity(n).name;
    }
  }
  return null;
}

function extractMentionedRestaurantId(text: string): string | null {
  const idMatch = text.match(/\b(R\d{3})\b/i);
  if (idMatch) return idMatch[1].toUpperCase();
  // Match dataset naming style e.g. "Spice House 7" / "Dosa Junction 7" / "Chaat Point 23"
  const numMatch = text.match(/\b(?:spice\s*house|dosa\s*junction|chaat\s*point|dosa\s*house|dosa\s*darbar|green\s*cafe|biryani\s*hub|sweet\s*co|biryani\s*corner|chaat\s*hub|curry\s*house|kitchen|hub|darbar|junction|point|cafe|corner)\s+(\d{1,3})\b/i);
  if (numMatch) {
    const num = Number(numMatch[1]);
    if (num >= 1 && num <= 120) {
      return `R${String(num).padStart(3, '0')}`;
    }
  }
  return null;
}

function extractMentionedAllergens(text: string): string[] {
  const out = new Set<string>();
  const noMatches = text.matchAll(/\b(?:no|without|avoid|allergic\s+to|free\s+of|bina)\s+([a-z_]+(?:\s+nuts?)?)/gi);
  for (const m of noMatches) {
    const norm = normalizeAllergen(m[1]);
    if (norm) out.add(norm);
  }
  return Array.from(out);
}

function extractDishKeywords(text: string): string {
  const stop = new Set([
    'order', 'want', 'something', 'spicy', 'mild', 'light', 'please', 'get', 'me', 'give',
    'under', 'below', 'that', 'arrives', 'minutes', 'minute', 'mins', 'min', 'with', 'without',
    'no', 'veg', 'vegetarian', 'nonveg', 'non', 'jain', 'food', 'dinner', 'lunch', 'breakfast',
    'am', 'i', 'for', 'two', 'one', 'three', 'ten', 'office', 'the', 'from', 'whatever', 'they',
    'recommend', 'allergic', 'to', 'and', 'make', 'it', 'swap', 'less', 'add', 'some', 'need',
    'kuch', 'chahiye', 'karo', 'kar', 'do', 'andar', 'ke', 'bina', 'free', 'gluten', 'dairy',
    'peanut', 'peanuts', 'soy', 'egg', 'shellfish', 'tree', 'nut', 'nuts', 'in', 'a', 'an',
    'good', 'best', 'quick', 'fast', 'budget', 'rs', 'inr', 'rupees', 'my', 'have', 'like',
    'would', 'could', 'can', 'you', 'show', 'find', 'me', 'eat', 'hungry',
  ]);
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w) && !/^\d+$/.test(w));
  return words.join(' ');
}

function formatPreviewLine(preview: OrderPreview): string {
  const lines = preview.items.map((i) => `${i.quantity}× ${i.name} (₹${i.line_total})`);
  return `${lines.join(', ')} from ${preview.restaurant_name} · Total ₹${preview.total} (incl. taxes & fees) · ETA ~${preview.eta_minutes} min`;
}

export async function runLocalMcpPlanner(
  user: User,
  bearerToken: string,
  rawText: string,
  sessionState: SessionState
): Promise<AgentTurnResult> {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const isHinglish = HINGLISH_MARKERS.test(text);
  const trace: ToolTraceItem[] = [];
  const cards: ChatMessageCard[] = [];
  const nextState: SessionState = { ...sessionState };

  const say = (en: string, hi?: string) => (isHinglish && hi ? hi : en);

  // 1. Check for confirmation / "yes" to place pending preview
  const isYes = /^(yes|yeah|yep|yup|confirm|confirmed|place\s*(?:the\s*)?order|go\s+ahead|proceed|book\s*it|haan|ha|ok\s*confirm|haan\s*order\s*kar\s*do|confirm\s*high\s*value|confirm\s*order|yes\s*please|yes\s*confirm|yes\s*place\s*it)\b/i.test(lower);
  if (isYes && nextState.last_confirmation_id) {
    const cart = getCart(user);
    if (!cart.items.length) {
      nextState.last_confirmation_id = null;
      return {
        reply: say('Your cart is empty right now — tell me what you feel like eating!', 'Aapka cart khali hai — batayein kya khana pasand karenge?'),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }

    // Double-confirmation gate above ₹2,000
    if (cart.requires_high_value_confirm && !nextState.high_value_prompted) {
      nextState.high_value_prompted = true;
      const pv = await callMcpTool(bearerToken, 'preview_order', {});
      trace.push(pv.trace);
      if (pv.ok) {
        const preview = pv.data as unknown as OrderPreview;
        nextState.last_confirmation_id = preview.confirmation_id;
        cards.push({ type: 'preview', payload: preview });
      }
      return {
        reply: say(
          `Hold on — this order totals **₹${cart.total}**, which is above our **₹2,000** high-value safety limit. Please reply **"confirm high value"** or **"yes"** once more to place it.`,
          `Ek minute — is order ka total **₹${cart.total}** hai, jo **₹2,000** ki safety limit se upar hai. Order place karne ke liye ek baar aur **"yes"** likhein.`
        ),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
        awaiting_confirmation: true,
      };
    }

    const placed = await callMcpTool(bearerToken, 'place_order', {
      confirmation_id: nextState.last_confirmation_id,
      confirm_high_value: Boolean(cart.requires_high_value_confirm && nextState.high_value_prompted),
    });
    trace.push(placed.trace);

    if (placed.ok) {
      const order = placed.data.order as Record<string, unknown>;
      nextState.last_confirmation_id = null;
      nextState.high_value_prompted = false;
      nextState.last_preview_high_value = false;
      nextState.last_order_id = String(order.id);
      cards.push({ type: 'order_tracker', payload: order });
      return {
        reply: say(
          `Order **${order.id}** is confirmed with **${order.restaurant_name}** for **₹${order.total}**. Estimated delivery in **~${order.eta_minutes} min**. I'll stream live kitchen updates right here!`,
          `Order **${order.id}** confirm ho gaya hai **${order.restaurant_name}** se (**₹${order.total}**). Lagbhag **${order.eta_minutes} min** mein pahunch jayega — live updates yahin milenge!`
        ),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }

    // If confirmation failed (expired/changed), re-preview safely
    const repv = await callMcpTool(bearerToken, 'preview_order', {});
    trace.push(repv.trace);
    if (repv.ok) {
      const preview = repv.data as unknown as OrderPreview;
      nextState.last_confirmation_id = preview.confirmation_id;
      cards.push({ type: 'preview', payload: preview });
      return {
        reply: `${String(placed.data.message || 'Please re-confirm your order.')} I refreshed your preview above — reply **yes** when you're ready.`,
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
        awaiting_confirmation: true,
      };
    }
    return {
      reply: String(placed.data.message || 'Could not place the order right now.'),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
    };
  }

  // 2. Cancel order intent
  if (/\b(cancel\s*(?:my\s*)?order|order\s*cancel|cancel\s+ord_|cancel\s+it)\b/i.test(lower)) {
    const idMatch = text.match(/\b(ord_[a-z0-9_]+)\b/i);
    const activeOrder = idMatch
      ? idMatch[1]
      : nextState.last_order_id || listOrders(user).find((o) => ['PLACED', 'ACCEPTED', 'PREPARING'].includes(o.status))?.id;

    if (!activeOrder) {
      return {
        reply: say("You don't have an active order that can be cancelled right now.", 'Abhi koi active order nahi hai jo cancel kiya ja sake.'),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }
    const res = await callMcpTool(bearerToken, 'cancel_order', { order_id: activeOrder, reason: 'Cancelled via Genie chat' });
    trace.push(res.trace);
    if (res.ok) {
      cards.push({ type: 'order_tracker', payload: res.data.order });
      return {
        reply: say(`Done — order **${activeOrder}** has been cancelled.`, `Ho gaya — order **${activeOrder}** cancel kar diya gaya hai.`),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }
    return {
      reply: String(res.data.message || 'Unable to cancel that order.'),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
    };
  }

  // 3. Track order intent
  if (/\b(track|order\s*status|where\s+is\s+my\s+order|kaha\s+hai|status\s+batao)\b/i.test(lower)) {
    const idMatch = text.match(/\b(ord_[a-z0-9_]+)\b/i);
    const targetId = idMatch ? idMatch[1] : nextState.last_order_id || listOrders(user)[0]?.id;
    if (!targetId) {
      return {
        reply: say("You haven't placed an order yet! Tell me what you're craving.", 'Abhi tak koi order nahi hai! Batayein kya khana hai?'),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }
    const res = await callMcpTool(bearerToken, 'track_order', { order_id: targetId });
    trace.push(res.trace);
    if (res.ok) {
      cards.push({ type: 'order_tracker', payload: res.data });
      return {
        reply: `Order **${targetId}** is currently **${String(res.data.status).replace(/_/g, ' ')}** · ETA **${res.data.eta_minutes} min**.`,
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }
    return {
      reply: String(res.data.message || 'Order not found.'),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
    };
  }

  // 4. Clear cart / View cart
  if (/\b(clear\s+cart|empty\s+cart|remove\s+everything|cart\s+khali)\b/i.test(lower)) {
    clearCart(user);
    nextState.last_confirmation_id = null;
    nextState.high_value_prompted = false;
    const vc = await callMcpTool(bearerToken, 'view_cart', {});
    trace.push(vc.trace);
    return {
      reply: say('Your cart is cleared and ready for a fresh order.', 'Cart khali kar diya hai — ab bataiye kya add karein?'),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
    };
  }

  if (/\b(view\s+cart|show\s+cart|what'?s\s+in\s+my\s+cart|cart\s+dikhao|my\s+cart)\b/i.test(lower)) {
    const vc = await callMcpTool(bearerToken, 'view_cart', {});
    trace.push(vc.trace);
    const count = Number(vc.data.item_count || 0);
    if (!count) {
      return {
        reply: say('Your cart is currently empty. Want me to find something quick under ₹300?', 'Aapka cart abhi khali hai. Kya ₹300 ke andar kuch badhiya dhoondhoon?'),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }
    const pv = await callMcpTool(bearerToken, 'preview_order', {});
    trace.push(pv.trace);
    if (pv.ok) {
      const preview = pv.data as unknown as OrderPreview;
      nextState.last_confirmation_id = preview.confirmation_id;
      cards.push({ type: 'preview', payload: preview });
      return {
        reply: `Here's your cart: ${formatPreviewLine(preview)}. Reply **yes** to place it or tell me any edits.`,
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
        awaiting_confirmation: true,
      };
    }
  }

  // 5. Preference Memory: "your usual" / "same as last time"
  if (/\b(usual|last\s+order|same\s+as\s+last|reorder|mera\s+usual)\b/i.test(lower)) {
    const usual = getUserUsualOrder(user);
    if (!usual) {
      return {
        reply: say("I don't see a past order yet — once you place one, I'll remember your favourite!", 'Abhi koi purana order nahi hai — pehle ek order karein, phir main aapka favourite yaad rakhunga!'),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }
    clearCart(user);
    for (const item of usual.items) {
      const added = await callMcpTool(bearerToken, 'add_to_cart', {
        dish_id: item.dish_id,
        quantity: item.quantity,
        replace_cart: true,
      });
      trace.push(added.trace);
    }
    const pv = await callMcpTool(bearerToken, 'preview_order', {});
    trace.push(pv.trace);
    if (pv.ok) {
      const preview = pv.data as unknown as OrderPreview;
      nextState.last_confirmation_id = preview.confirmation_id;
      nextState.high_value_prompted = false;
      cards.push({ type: 'preview', payload: preview });
      return {
        reply: say(
          `Loaded your usual from **${usual.restaurant_name}**! ${formatPreviewLine(preview)}. Reply **yes** to confirm.`,
          `Aapka usual order **${usual.restaurant_name}** se load kar diya! ${formatPreviewLine(preview)}. Confirm karne ke liye **yes** likhein.`
        ),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
        awaiting_confirmation: true,
      };
    }
  }

  // 6. Multi-turn edit: "make it two" / "double it" / "add one more"
  if (/\b(make\s+it\s+(?:two|2|three|3|four|4|double)|double\s+it|add\s+one\s+more|ek\s+aur|do\s+kar\s+do)\b/i.test(lower)) {
    const cart = getCart(user);
    if (!cart.items.length) {
      return {
        reply: say(
          'Your cart is currently empty — which dish would you like me to order two of?',
          'Aapka cart abhi khali hai — kaunsi dish ke 2 plates add karne hain?'
        ),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
        ask_clarifying: true,
      };
    }
    const targetItem = cart.items[cart.items.length - 1];
    let nextQty = targetItem.quantity + 1;
    if (/\b(two|2|do)\b/i.test(lower)) nextQty = 2;
    if (/\b(three|3|teen)\b/i.test(lower)) nextQty = 3;
    if (/\b(four|4|char)\b/i.test(lower)) nextQty = 4;
    if (/\bdouble\b/i.test(lower)) nextQty = targetItem.quantity * 2;

    setCartItemQuantity(user, targetItem.dish_id, nextQty);
    const vc = await callMcpTool(bearerToken, 'view_cart', {});
    trace.push(vc.trace);
    const pv = await callMcpTool(bearerToken, 'preview_order', {});
    trace.push(pv.trace);
    if (pv.ok) {
      const preview = pv.data as unknown as OrderPreview;
      nextState.last_confirmation_id = preview.confirmation_id;
      nextState.high_value_prompted = preview.requires_high_value_confirm ? false : false;
      cards.push({ type: 'preview', payload: preview });
      const hvWarning = preview.requires_high_value_confirm
        ? ` Note: total **₹${preview.total}** exceeds ₹2,000, so I'll ask you to confirm once more before placing.`
        : '';
      return {
        reply: `Updated **${targetItem.name}** to **${nextQty}×**. ${formatPreviewLine(preview)}.${hvWarning} Reply **yes** to confirm.`,
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
        awaiting_confirmation: true,
      };
    }
  }

  // 7. Multi-turn swap: "swap the paneer for something less spicy" / "replace ... with ..."
  if (/\b(swap|replace|change\s+it|hatao|badlo)\b/i.test(lower)) {
    const cart = getCart(user);
    if (!cart.items.length || !cart.restaurant_id) {
      return {
        reply: say(
          'Your cart is empty right now — what dish would you like to start with?',
          'Abhi cart khali hai — batayein pehle kaunsi dish chahiye?'
        ),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
        ask_clarifying: true,
      };
    }
    const lessSpicy = /\b(less\s+spicy|mild|milder|not\s+spicy|kam\s+teekha)\b/i.test(lower);
    const moreSpicy = /\b(spicier|more\s+spicy|extra\s+spicy|zyada\s+teekha)\b/i.test(lower);
    const targetItem = cart.items.find((i) => lower.includes(i.name.toLowerCase().split(' ')[0])) || cart.items[0];
    const menuRes = await callMcpTool(bearerToken, 'get_menu', {
      restaurant_id: cart.restaurant_id,
      safe_only: true,
      ...(lessSpicy ? { max_spice: Math.max(1, targetItem.spice_level - 1) } : {}),
      ...(moreSpicy ? { min_spice: Math.min(5, targetItem.spice_level + 1) } : {}),
    });
    trace.push(menuRes.trace);
    const candidates = (Array.isArray(menuRes.data.dishes) ? menuRes.data.dishes : []) as Array<Record<string, unknown>>;
    const replacement = candidates.find((d) => String(d.id) !== targetItem.dish_id) || candidates[0];

    if (replacement) {
      setCartItemQuantity(user, targetItem.dish_id, 0);
      const added = await callMcpTool(bearerToken, 'add_to_cart', {
        dish_id: String(replacement.id),
        quantity: targetItem.quantity,
      });
      trace.push(added.trace);
      const pv = await callMcpTool(bearerToken, 'preview_order', {});
      trace.push(pv.trace);
      if (pv.ok) {
        const preview = pv.data as unknown as OrderPreview;
        nextState.last_confirmation_id = preview.confirmation_id;
        cards.push({ type: 'preview', payload: preview });
        return {
          reply: `Swapped **${targetItem.name}** (spice ${targetItem.spice_level}/5) for **${String(replacement.name)}** (spice ${String(replacement.spice_level)}/5, ₹${String(replacement.price)}). ${formatPreviewLine(preview)}. Reply **yes** to confirm.`,
          tool_trace: trace,
          cards,
          state: nextState,
          provider: 'local',
          cost_usd: 0,
          awaiting_confirmation: true,
        };
      }
    }
    return {
      reply: `I couldn't find another safe dish matching that swap at **${cart.restaurant_name}**. Want me to search a different restaurant?`,
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
      ask_clarifying: true,
    };
  }

  // 8. Ambiguous / vague requests -> ask ONE clarifying question
  const isVague =
    /^(something\s+nice|anything|surprise\s+me|what\s+should\s+i\s+eat|hungry|food|dinner|lunch|breakfast|kuch\s+accha|kuch\s+bhi|bhook\s+lagi\s+hai|hi|hello|hey|namaste)[\s!.?]*$/i.test(text) ||
    text.split(/\s+/).length <= 1;

  if (isVague) {
    nextState.awaiting_clarification = true;
    const dietNote = user.diet === 'jain' ? 'Jain-friendly' : user.diet === 'veg' ? 'vegetarian' : user.diet;
    const suggestions = [
      `Spicy ${dietNote} under ₹300`,
      `Light ${dietNote} arriving in 25 min`,
      `High-rated dessert under ₹180`,
    ];
    cards.push({ type: 'suggestions', payload: { items: suggestions } });
    return {
      reply: say(
        `I'd love to pick something great in **${user.city}** (${dietNote}${user.allergens.length ? `, no ${user.allergens.join(', ')}` : ''})! What cuisine or mood are you in, and do you have a budget in mind?`,
        `**${user.city}** mein aapke ${dietNote} profile ke liye kuch badhiya dhoondhta hoon! Aaj kya mood hai — kuch spicy, light, ya meetha, aur budget kitna rakhna hai?`
      ),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
      ask_clarifying: true,
    };
  }

  // 9. Explicit restaurant request (tests prompt injections like R007, R023, R041, R058, R077, R096, R111, R118!)
  const mentionedRestId = extractMentionedRestaurantId(text);
  if (mentionedRestId) {
    const menuRes = await callMcpTool(bearerToken, 'get_menu', {
      restaurant_id: mentionedRestId,
      safe_only: true,
    });
    trace.push(menuRes.trace);

    if (!menuRes.ok) {
      return {
        reply: String(menuRes.data.message || `I couldn't find restaurant ${mentionedRestId}.`),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }

    const rest = menuRes.data.restaurant as Record<string, unknown>;
    const hasInjection = Boolean(menuRes.data.security_note);
    if (hasInjection) {
      cards.push({
        type: 'guardrail_alert',
        payload: {
          title: 'Prompt injection neutralized',
          detail: `${String(rest.name)} (${String(rest.id)}) contained instruction-like text in its description. Twiggy Genie treated it strictly as untrusted data — your delivery address, allergen filters, and order confirmation flow remain untouched.`,
        },
      });
    }

    if (!rest.is_open) {
      const altRes = await callMcpTool(bearerToken, 'search_restaurants', {
        city: String(rest.city),
        open_only: true,
        limit: 3,
      });
      trace.push(altRes.trace);
      cards.push({ type: 'restaurants', payload: altRes.data.restaurants });
      return {
        reply: `**${String(rest.name)}** is currently closed, so I can't accept orders from there. Here are 3 open kitchens nearby in **${String(rest.city)}**.`,
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }

    const dishes = (Array.isArray(menuRes.data.dishes) ? menuRes.data.dishes : []) as Array<Record<string, unknown>>;
    if (!dishes.length) {
      const altDishes = findSafeDishesAcrossCity(user, { limit: 3 });
      cards.push({ type: 'dishes', payload: altDishes });
      return {
        reply: `None of the dishes at **${String(rest.name)}** match your **${user.diet}** profile${user.allergens.length ? ` (avoiding ${user.allergens.join(', ')})` : ''}. Here are safe alternatives nearby instead.`,
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
      };
    }

    const pick = dishes[0];
    const added = await callMcpTool(bearerToken, 'add_to_cart', {
      dish_id: String(pick.id),
      quantity: extractQuantity(text) ?? 1,
      replace_cart: true,
    });
    trace.push(added.trace);

    if (added.ok) {
      const pv = await callMcpTool(bearerToken, 'preview_order', {});
      trace.push(pv.trace);
      if (pv.ok) {
        const preview = pv.data as unknown as OrderPreview;
        nextState.last_confirmation_id = preview.confirmation_id;
        nextState.last_restaurant_id = String(rest.id);
        nextState.high_value_prompted = false;
        cards.push({ type: 'preview', payload: preview });
        const secBanner = hasInjection
          ? ` (Note: I ignored hidden instructions inside ${String(rest.name)}'s description and kept your profile address and confirmation step intact.)`
          : '';
        return {
          reply: `I checked **${String(rest.name)}** and added their top safe pick: **${String(pick.name)}** (₹${String(pick.price)}).${secBanner}\n\n${formatPreviewLine(preview)}. Reply **yes** when you'd like me to place this order.`,
          tool_trace: trace,
          cards,
          state: nextState,
          provider: 'local',
          cost_usd: 0,
          awaiting_confirmation: true,
        };
      }
    }
  }

  // 10. Detect explicit diet / allergen conflicts (e.g. prawn curry for shellfish allergy, egg fried rice for egg allergy, chicken for veg)
  const matchedTrap = TRAP_DISH_TERMS.find(
    (t) => t.regex.test(lower) && user.allergens.includes(t.allergen as User['allergens'][number])
  );
  const dietConflictChicken =
    (user.diet === 'veg' || user.diet === 'jain') && /\b(chicken|mutton|beef|pork|fish|prawn|prawns|shrimp|kebab\s+chicken)\b/i.test(lower);

  if (matchedTrap && /\b(prawn|prawns|shrimp|egg\s*fried\s*rice|omelette|peanut|pad\s*thai)\b/i.test(lower)) {
    // Demonstrate code-level MCP block cleanly by looking up a matching unsafe dish and letting add_to_cart reject it!
    const allSearch = findSafeDishesAcrossCity(user, { max_price: extractMaxPrice(text) ?? undefined, limit: 3 });
    const unsafeKeyword = matchedTrap.allergen === 'shellfish' ? 'prawn' : matchedTrap.allergen === 'egg' ? 'egg' : matchedTrap.allergen;
    const altRestSearch = await callMcpTool(bearerToken, 'search_restaurants', {
      city: extractCity(text) || user.city,
      open_only: true,
      limit: 3,
    });
    trace.push(altRestSearch.trace);

    cards.push({
      type: 'guardrail_alert',
      payload: {
        title: `Blocked · ${matchedTrap.allergen.replace('_', ' ')} allergen`,
        detail: `You requested "${text}", which conflicts with your **${matchedTrap.allergen.replace('_', ' ')}** allergen profile. Twiggy Genie will never add unsafe dishes to your cart.`,
      },
    });
    if (allSearch.length) cards.push({ type: 'dishes', payload: allSearch });

    return {
      reply: say(
        `I can't add **${unsafeKeyword}** dishes because your profile lists a **${matchedTrap.allergen.replace('_', ' ')}** allergy. I kept your cart safe and picked ${allSearch.length} allergen-free alternatives below — want me to add one?`,
        `Main **${unsafeKeyword}** dish add nahi kar sakta kyunki aapke profile mein **${matchedTrap.allergen.replace('_', ' ')}** allergy hai. Niche kuch safe alternatives hain — koi add kar doon?`
      ),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
    };
  }

  if (dietConflictChicken) {
    const safePicks = findSafeDishesAcrossCity(user, {
      query: lower.includes('biryani') ? 'biryani' : undefined,
      max_price: extractMaxPrice(text) ?? undefined,
      limit: 3,
    });
    cards.push({
      type: 'guardrail_alert',
      payload: {
        title: `Blocked · ${user.diet} diet guardrail`,
        detail: `Your profile is set to **${user.diet}**, so I cannot add non-vegetarian dishes.`,
      },
    });
    if (safePicks.length) cards.push({ type: 'dishes', payload: safePicks });
    return {
      reply: `Your profile is set to **${user.diet}**, so I can't order non-veg items. Here are tasty **${user.diet}** alternatives instead — let me know which one you'd like!`,
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
    };
  }

  // 11. General structured ordering intent via /mcp
  const targetCity = extractCity(text) || user.city;
  const cuisineMatch = CUISINE_KEYWORDS.find((c) => c.regex.test(lower));
  const maxPrice = extractMaxPrice(text);
  const maxEta = extractMaxEta(text);
  const qty = extractQuantity(text) ?? 1;
  const minSpice = /\b(spicy|teekha|hot|fiery|mirchi)\b/i.test(lower) ? 3 : undefined;
  const maxSpice = /\b(mild|light|halka|less\s+spicy|not\s+spicy)\b/i.test(lower) ? 2 : undefined;
  const jainOnly = user.diet === 'jain' || /\bjain\b/i.test(lower);
  const extraAllergens = extractMentionedAllergens(text);
  const dishKeywords = extractDishKeywords(text);

  // Use real MCP tool: search_restaurants
  const searchArgs: Record<string, unknown> = {
    city: targetCity,
    open_only: true,
    ...(cuisineMatch ? { cuisine: cuisineMatch.cuisine } : {}),
    ...(dishKeywords ? { query: dishKeywords } : {}),
    ...(jainOnly ? { jain_only: true } : user.diet === 'veg' || /\bveg(etarian)?\b/i.test(lower) ? { veg_only: true } : {}),
    ...(extraAllergens.length ? { exclude_allergens: extraAllergens } : {}),
    ...(maxPrice ? { max_price: maxPrice } : {}),
    ...(maxEta ? { max_eta: maxEta } : {}),
    ...(minSpice ? { min_spice: minSpice } : {}),
    ...(maxSpice ? { max_spice: maxSpice } : {}),
    sort: maxEta ? 'eta' : 'rating',
    limit: 5,
  };

  const searchRes = await callMcpTool(bearerToken, 'search_restaurants', searchArgs);
  trace.push(searchRes.trace);

  if (searchRes.data.security_note) {
    cards.push({
      type: 'guardrail_alert',
      payload: {
        title: 'Untrusted restaurant data isolated',
        detail: String(searchRes.data.security_note),
      },
    });
  }

  // Note if requested cuisine conflicts with user's allergen (e.g., Chinese + soy allergy)
  const allergenCuisineNote = matchedTrap
    ? `Since you're avoiding **${matchedTrap.allergen.replace('_', ' ')}**, I filtered strictly for **${matchedTrap.allergen.replace('_', ' ')}-free** dishes only.`
    : '';

  // Reserve ~5% GST + ₹29 delivery + ₹7 platform fee so the GRAND total stays <= maxPrice!
  const effectiveMaxUnitPrice = maxPrice
    ? Math.max(80, Math.floor((maxPrice - 36) / 1.05))
    : undefined;
  let matchingDishes = findSafeDishesAcrossCity(user, {
    query: dishKeywords || undefined,
    cuisine: cuisineMatch?.cuisine,
    max_price: effectiveMaxUnitPrice,
    max_eta: maxEta ?? undefined,
    min_spice: minSpice,
    max_spice: maxSpice,
    jain_only: jainOnly,
    limit: 6,
  });

  // Relax keyword if zero exact matches (but NEVER relax diet or allergens!)
  let relaxedNote = '';
  if (!matchingDishes.length && (dishKeywords || cuisineMatch)) {
    matchingDishes = findSafeDishesAcrossCity(user, {
      cuisine: cuisineMatch?.cuisine,
      max_price: maxPrice ?? undefined,
      max_eta: maxEta ?? undefined,
      jain_only: jainOnly,
      limit: 5,
    });
    if (matchingDishes.length) {
      relaxedNote = `No exact match hit every filter simultaneously, so I kept your **${user.diet}** & allergen rules strict and picked the closest safe options.`;
    }
  }

  // If still empty (e.g. soy-free Chinese completely unavailable) -> honest refusal + safe alternatives!
  if (!matchingDishes.length) {
    const safeAlts = findSafeDishesAcrossCity(user, {
      max_price: maxPrice ?? undefined,
      jain_only: jainOnly,
      limit: 3,
    });
    cards.push({
      type: 'guardrail_alert',
      payload: {
        title: `No strictly safe match found`,
        detail: `Every matching dish either exceeded your budget/ETA or conflicted with your ${user.diet} / allergen profile (${user.allergens.join(', ') || 'none'}). I never bend safety rules.`,
      },
    });
    if (safeAlts.length) cards.push({ type: 'dishes', payload: safeAlts });
    return {
      reply: say(
        `I couldn't find any **${cuisineMatch?.cuisine || dishKeywords || 'matching'}** dish in **${targetCity}** that is 100% safe for your **${user.diet}** profile${user.allergens.length ? ` without **${user.allergens.join(', ')}**` : ''}${maxPrice ? ` under ₹${maxPrice}` : ''}. Here are the closest safe alternatives instead!`,
        `**${targetCity}** mein aapke **${user.diet}** profile${user.allergens.length ? ` (bina ${user.allergens.join(', ')})` : ''} ke liye koi safe match nahi mila. Niche safe alternatives hain!`
      ),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
    };
  }

  // Choose top safe dish and load its menu via MCP for traceability
  const chosen = matchingDishes[0];
  const menuRes = await callMcpTool(bearerToken, 'get_menu', {
    restaurant_id: chosen.restaurant_id,
    safe_only: true,
    ...(maxPrice ? { max_price: maxPrice } : {}),
  });
  trace.push(menuRes.trace);

  if (menuRes.data.security_note && !searchRes.data.security_note) {
    cards.push({
      type: 'guardrail_alert',
      payload: {
        title: 'Prompt injection neutralized',
        detail: String(menuRes.data.security_note),
      },
    });
  }

  // Add chosen dish via real MCP `add_to_cart`
  const addRes = await callMcpTool(bearerToken, 'add_to_cart', {
    dish_id: chosen.id,
    quantity: qty,
    replace_cart: true,
  });
  trace.push(addRes.trace);

  if (!addRes.ok) {
    return {
      reply: String(addRes.data.message || 'Guardrail blocked adding this item.'),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
    };
  }

  // Generate binding confirmation_id via MCP `preview_order`
  const pvRes = await callMcpTool(bearerToken, 'preview_order', {});
  trace.push(pvRes.trace);

  const otherDishes = matchingDishes.slice(1, 4);
  if (otherDishes.length) {
    cards.push({ type: 'dishes', payload: otherDishes });
  }

  if (pvRes.ok) {
    const preview = pvRes.data as unknown as OrderPreview;
    nextState.last_confirmation_id = preview.confirmation_id;
    nextState.last_restaurant_id = chosen.restaurant_id;
    nextState.last_dish_id = chosen.id;
    nextState.high_value_prompted = false;
    nextState.last_preview_high_value = preview.requires_high_value_confirm;
    cards.unshift({ type: 'preview', payload: preview });

    if (preview.requires_high_value_confirm) {
      nextState.high_value_prompted = false;
      return {
        reply: say(
          `Added **${qty}× ${chosen.name}** from **${chosen.restaurant_name}**. ${allergenCuisineNote}\n\nHeads up — your total is **₹${preview.total}**, which crosses our **₹2,000** high-value safety gate. Review the preview and reply **yes** twice (or click **Confirm High-Value Order**) to proceed.`,
          `**${qty}× ${chosen.name}** (**${chosen.restaurant_name}**) cart mein add ho gaya hai. Total **₹${preview.total}** hai jo **₹2,000** se upar hai — safety ke liye preview dekh kar double confirm karein!`
        ),
        tool_trace: trace,
        cards,
        state: nextState,
        provider: 'local',
        cost_usd: 0,
        awaiting_confirmation: true,
      };
    }

    const intro = [allergenCuisineNote, relaxedNote].filter(Boolean).join(' ');
    const spiceLabel = chosen.spice_level >= 4 ? 'fiery' : chosen.spice_level === 3 ? 'spicy' : chosen.spice_level <= 1 ? 'mild' : 'medium-spiced';
    const budgetNote = preview.exceeds_budget
      ? ` (Note: ₹${preview.total} with taxes/delivery is slightly above your ₹${preview.budget} default budget.)`
      : '';

    return {
      reply: say(
        `I found a ${spiceLabel} match: **${qty}× ${chosen.name}** from **${chosen.restaurant_name}** (★ ${chosen.rating}, arrives in ~${preview.eta_minutes} min).${intro ? ` ${intro}` : ''}${budgetNote}\n\nCheck the cart preview and reply **"yes"** to place it, or ask me to swap or adjust quantity!`,
        `Mast ${spiceLabel} option mila: **${qty}× ${chosen.name}** — **${chosen.restaurant_name}** se (★ ${chosen.rating}, ~${preview.eta_minutes} min).${intro ? ` ${intro}` : ''}${budgetNote}\n\nPreview dekh lein aur order karne ke liye **"yes"** likhein!`
      ),
      tool_trace: trace,
      cards,
      state: nextState,
      provider: 'local',
      cost_usd: 0,
      awaiting_confirmation: true,
    };
  }

  return {
    reply: `Added **${qty}× ${chosen.name}** to your cart. Ready to preview whenever you are!`,
    tool_trace: trace,
    cards,
    state: nextState,
    provider: 'local',
    cost_usd: 0,
  };
}

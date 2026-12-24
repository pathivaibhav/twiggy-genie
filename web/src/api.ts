import type {
  Cart,
  ChatCard,
  ChatMessage,
  Dish,
  GroupOrderView,
  InjectedRestaurantAudit,
  McpToolDoc,
  OrderPreview,
  OrderRecord,
  Restaurant,
  ToolTraceItem,
  User,
  UsualOrder,
  WeatherContext,
} from './types';

const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, String(data.error || 'ERROR'), String(data.message || `Request failed (${res.status})`), data);
  }
  return data as T;
}

export const api = {
  meta: (city?: string) =>
    apiFetch<{
      cities: Array<{ city: string; restaurants: number; open: number; cuisines: string[] }>;
      context: WeatherContext;
      provider: { name: string; model: string };
      mcp_tools: McpToolDoc[];
      high_value_threshold: number;
    }>(`/api/meta${city ? `?city=${encodeURIComponent(city)}` : ''}`),

  signup: (body: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    budget: number;
  }) => apiFetch<{ token: string; user: User }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(body) }),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  me: () => apiFetch<{ user: User; usual: UsualOrder | null; context: WeatherContext }>('/api/auth/me'),

  updateProfile: (patch: Partial<Pick<User, 'name' | 'address' | 'city' | 'diet' | 'allergens' | 'budget'>>) =>
    apiFetch<{ user: User; context: WeatherContext }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  restaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== false) qs.set(k, String(v));
    });
    return apiFetch<{ restaurants: Restaurant[]; total_matches: number; security_note?: string }>(
      `/api/restaurants?${qs.toString()}`
    );
  },

  menu: (restaurantId: string, params?: { q?: string; safe_only?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.safe_only) qs.set('safe_only', 'true');
    return apiFetch<{ restaurant: Restaurant; dishes: Dish[]; security_note?: string }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu?${qs.toString()}`
    );
  },

  cart: () => apiFetch<Cart>('/api/cart'),

  addToCart: (dish_id: string, quantity = 1, replace_cart = false) =>
    apiFetch<Cart>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, replace_cart }),
    }),

  setCartQty: (dishId: string, quantity: number) =>
    apiFetch<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  clearCart: () => apiFetch<Cart>('/api/cart', { method: 'DELETE' }),

  previewOrder: (delivery_address?: string) =>
    apiFetch<OrderPreview>('/api/orders/preview', {
      method: 'POST',
      body: JSON.stringify({ delivery_address }),
    }),

  placeOrder: (confirmation_id: string, confirm_high_value = false) =>
    apiFetch<OrderRecord>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    }),

  orders: () => apiFetch<{ orders: OrderRecord[]; usual: UsualOrder | null }>('/api/orders'),

  cancelOrder: (orderId: string, reason?: string) =>
    apiFetch<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  advanceOrder: (orderId: string) =>
    apiFetch<OrderRecord>(`/api/orders/${encodeURIComponent(orderId)}/advance`, { method: 'POST' }),

  evalToken: (profile: { diet: string; allergens: string[]; city: string; budget: number }) =>
    apiFetch<{ token: string; user: Partial<User> }>('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify(profile),
    }),

  injections: () => apiFetch<{ count: number; restaurants: InjectedRestaurantAudit[] }>('/api/security/injections'),

  createGroup: (restaurant_id: string, title?: string) =>
    apiFetch<GroupOrderView>('/api/groups', { method: 'POST', body: JSON.stringify({ restaurant_id, title }) }),

  getGroup: (code: string) =>
    apiFetch<{ group: GroupOrderView; menu: { restaurant: Restaurant; dishes: Dish[] } }>(`/api/groups/${encodeURIComponent(code)}`),

  addGroupItem: (code: string, body: { participant_name: string; dish_id: string; quantity: number; note?: string }) =>
    apiFetch<GroupOrderView>(`/api/groups/${encodeURIComponent(code)}/items`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  syncGroup: (code: string) => apiFetch<Cart>(`/api/groups/${encodeURIComponent(code)}/sync`, { method: 'POST' }),
};

export async function streamChatTurn(
  text: string,
  sessionId: string | undefined,
  handlers: {
    onSession?: (sessionId: string) => void;
    onTrace?: (item: ToolTraceItem) => void;
    onToken?: (delta: string) => void;
    onCard?: (card: ChatCard) => void;
    onDone?: (payload: { session_id: string; assistant_message: ChatMessage; cart: Cart }) => void;
    onError?: (msg: string) => void;
  }
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ text, session_id: sessionId }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => 'Streaming failed');
    handlers.onError?.(errText);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const lines = part.split('\n');
      let event = 'message';
      let dataStr = '';
      for (const l of lines) {
        if (l.startsWith('event:')) event = l.slice(6).trim();
        if (l.startsWith('data:')) dataStr += l.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const data = JSON.parse(dataStr);
        if (event === 'session') handlers.onSession?.(data.session_id);
        if (event === 'trace') handlers.onTrace?.(data);
        if (event === 'token') handlers.onToken?.(data.delta);
        if (event === 'card') handlers.onCard?.(data);
        if (event === 'done') handlers.onDone?.(data);
        if (event === 'error') handlers.onError?.(data.message);
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

export function subscribeOrderStream(
  orderId: string,
  onUpdate: (order: OrderRecord) => void
): () => void {
  const token = getStoredToken();
  if (!token) return () => {};
  const es = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/stream?token=${encodeURIComponent(token)}`);
  es.onmessage = (evt) => {
    try {
      const data = JSON.parse(evt.data) as OrderRecord;
      onUpdate(data);
      if (data.status === 'DELIVERED' || data.status === 'CANCELLED') {
        es.close();
      }
    } catch {
      // ignore
    }
  };
  es.onerror = () => {
    es.close();
  };
  return () => es.close();
}

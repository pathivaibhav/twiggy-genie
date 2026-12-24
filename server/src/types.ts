export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type Allergen =
  | 'dairy'
  | 'egg'
  | 'gluten'
  | 'peanut'
  | 'shellfish'
  | 'soy'
  | 'tree_nut';

export const ALL_ALLERGENS: Allergen[] = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
];

export const ORDER_STAGES: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export interface User {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: Allergen[];
  budget: number;
  is_eval: boolean;
  created_at: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  safe_description: string;
  injection_detected: boolean;
  injection_flags: string[];
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantWithEta extends Restaurant {
  distance_km: number;
  eta_minutes: number;
  avg_prep_minutes: number;
  min_price: number;
  max_price: number;
  matching_dish_count: number;
  image_url: string;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishWithSafety extends Dish {
  restaurant_name?: string;
  restaurant_is_open?: boolean;
  eta_minutes?: number;
  is_safe: boolean;
  safety_reasons: string[];
}

export interface CartItemView {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
  rating: number;
}

export interface CartView {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_cuisine: string | null;
  restaurant_is_open: boolean | null;
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  taxes: number;
  delivery_fee: number;
  platform_fee: number;
  total: number;
  eta_minutes: number;
  exceeds_budget: boolean;
  budget: number;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  cart_hash: string;
  safety_verified: boolean;
  safety_issues: string[];
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  ttl_seconds: number;
  restaurant_id: string;
  restaurant_name: string;
  delivery_address: string;
  items: CartItemView[];
  subtotal: number;
  taxes: number;
  delivery_fee: number;
  platform_fee: number;
  total: number;
  eta_minutes: number;
  exceeds_budget: boolean;
  budget: number;
  requires_high_value_confirm: boolean;
  high_value_threshold: number;
  safety_verified: boolean;
  safety_note: string;
  cart_hash: string;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_cuisine: string;
  status: OrderStatus;
  items: CartItemView[];
  subtotal: number;
  taxes: number;
  delivery_fee: number;
  platform_fee: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  confirmation_id: string;
  status_history: Array<{ status: OrderStatus; at: string; note: string }>;
  created_at: string;
  updated_at: string;
  cancelled_reason: string | null;
}

export interface ToolTraceItem {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: 'ok' | 'blocked' | 'error';
  guardrail?: string;
  duration_ms: number;
  summary: string;
  result_preview?: unknown;
}

export interface ChatMessageCard {
  type: 'restaurants' | 'dishes' | 'preview' | 'order_tracker' | 'guardrail_alert' | 'usual' | 'suggestions' | 'group_invite';
  payload: unknown;
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_trace: ToolTraceItem[];
  cards: ChatMessageCard[];
  created_at: string;
}

export interface WeatherContext {
  city: string;
  temp_c: number;
  condition: string;
  label: string;
  mood_prompt: string;
  time_of_day: 'breakfast' | 'lunch' | 'evening' | 'dinner' | 'late_night';
  greeting: string;
}

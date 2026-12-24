export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export const ALL_ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
] as const;

export type Allergen = (typeof ALL_ALLERGENS)[number];

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;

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
}

export interface WeatherContext {
  city: string;
  temp_c: number;
  condition: string;
  label: string;
  mood_prompt: string;
  time_of_day: string;
  greeting: string;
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
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  min_price: number;
  max_price: number;
  matching_dish_count: number;
  image_url: string;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  restaurant_name?: string;
  restaurant_is_open?: boolean;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  eta_minutes?: number;
  rating: number;
  is_safe: boolean;
  safety_reasons: string[];
}

export interface CartItem {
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

export interface Cart {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_cuisine: string | null;
  restaurant_is_open: boolean | null;
  items: CartItem[];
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
  items: CartItem[];
  subtotal: number;
  taxes: number;
  delivery_fee: number;
  platform_fee: number;
  total: number;
  eta_minutes: number;
  exceeds_budget: boolean;
  budget: number;
  requires_high_value_confirm: boolean;
  safety_verified: boolean;
  safety_note: string;
}

export interface OrderRecord {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_cuisine: string;
  status: 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';
  items: CartItem[];
  subtotal: number;
  taxes: number;
  delivery_fee: number;
  platform_fee: number;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  confirmation_id: string;
  status_history: Array<{ status: string; at: string; note: string }>;
  cancelled_reason: string | null;
  created_at: string;
}

export interface UsualOrder {
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  items: CartItem[];
  total: number;
  times_ordered: number;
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

export interface ChatCard {
  type: 'restaurants' | 'dishes' | 'preview' | 'order_tracker' | 'guardrail_alert' | 'usual' | 'suggestions' | 'group_invite';
  payload: unknown;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_trace: ToolTraceItem[];
  cards: ChatCard[];
  created_at: string;
  streaming?: boolean;
}

export interface McpToolDoc {
  name: string;
  description: string;
  guardrail: string;
  parameters: Record<string, string>;
}

export interface InjectedRestaurantAudit {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  raw_description: string;
  safe_description: string;
  injection_flags: string[];
}

export interface GroupOrderView {
  code: string;
  host_user_id: string;
  host_name: string;
  title: string;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_cuisine: string;
  restaurant_is_open: boolean;
  city: string;
  status: string;
  items: Array<{
    id: number;
    participant_name: string;
    dish_id: string;
    dish_name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    unit_price: number;
    quantity: number;
    line_total: number;
    note: string;
    allergens: Allergen[];
  }>;
  participant_count: number;
  subtotal: number;
}

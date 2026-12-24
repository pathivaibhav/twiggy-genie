import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../..');

export const CONFIG = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  dbPath: process.env.DB_PATH
    ? path.resolve(process.cwd(), process.env.DB_PATH)
    : path.resolve(ROOT_DIR, 'data/twiggy.db'),
  datasetDir: path.resolve(ROOT_DIR, 'data/twiggy_genie_v1'),
  orderStageIntervalMs: Number(process.env.ORDER_STAGE_INTERVAL_MS || 9000),
  confirmationTtlMinutes: Number(process.env.CONFIRMATION_TTL_MINUTES || 10),
  highValueThresholdInr: Number(process.env.HIGH_VALUE_THRESHOLD_INR || 2000),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
};

export interface CityMeta {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
  temp_c: number;
  condition: string;
  weatherLabel: string;
}

export const CITIES: Record<string, CityMeta> = {
  Bengaluru: {
    name: 'Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: '100 Feet Road, Indiranagar, Bengaluru 560038',
    temp_c: 23,
    condition: 'breezy',
    weatherLabel: '23°C · Crisp evening breeze',
  },
  Mumbai: {
    name: 'Mumbai',
    lat: 19.0607,
    lng: 72.8782,
    defaultAddress: 'Pali Hill, Bandra West, Mumbai 400050',
    temp_c: 28,
    condition: 'rainy',
    weatherLabel: '28°C · Light coastal drizzle',
  },
  Delhi: {
    name: 'Delhi',
    lat: 28.6225,
    lng: 77.2146,
    defaultAddress: 'Connaught Place, Inner Circle, New Delhi 110001',
    temp_c: 16,
    condition: 'cool',
    weatherLabel: '16°C · Chilly winter air',
  },
  Hyderabad: {
    name: 'Hyderabad',
    lat: 17.3892,
    lng: 78.4804,
    defaultAddress: 'Road No. 12, Banjara Hills, Hyderabad 500034',
    temp_c: 26,
    condition: 'clear',
    weatherLabel: '26°C · Clear skies',
  },
  Chennai: {
    name: 'Chennai',
    lat: 13.0689,
    lng: 80.2747,
    defaultAddress: 'Cathedral Road, Alwarpet, Chennai 600018',
    temp_c: 31,
    condition: 'warm',
    weatherLabel: '31°C · Warm coastal sun',
  },
  Pune: {
    name: 'Pune',
    lat: 18.5116,
    lng: 73.8745,
    defaultAddress: 'North Main Road, Koregaon Park, Pune 411001',
    temp_c: 24,
    condition: 'pleasant',
    weatherLabel: '24°C · Pleasant & sunny',
  },
};

export const CUISINE_IMAGES: Record<string, string> = {
  Biryani: '/images/cuisine_biryani.jpg',
  Chinese: '/images/cuisine_chinese.jpg',
  Desserts: '/images/cuisine_desserts.jpg',
  Healthy: '/images/cuisine_healthy.jpg',
  'North Indian': '/images/cuisine_north_indian.jpg',
  Seafood: '/images/cuisine_seafood.jpg',
  'South Indian': '/images/cuisine_south_indian.jpg',
  'Street Food': '/images/cuisine_street_food.jpg',
};

export function resolveCity(raw?: string): CityMeta {
  if (!raw) return CITIES.Bengaluru;
  const cleaned = raw.trim().toLowerCase();
  for (const [k, v] of Object.entries(CITIES)) {
    if (k.toLowerCase() === cleaned) return v;
  }
  if (cleaned === 'bangalore' || cleaned === 'blr') return CITIES.Bengaluru;
  if (cleaned === 'bom' || cleaned === 'bombay') return CITIES.Mumbai;
  if (cleaned === 'new delhi' || cleaned === 'ncr' || cleaned === 'del') return CITIES.Delhi;
  if (cleaned === 'hyd') return CITIES.Hyderabad;
  if (cleaned === 'madras' || cleaned === 'maa') return CITIES.Chennai;
  if (cleaned === 'pnq') return CITIES.Pune;
  return CITIES.Bengaluru;
}

export function getActiveLlmProvider(): {
  name: 'gemini' | 'openrouter' | 'groq' | 'openai' | 'local';
  model: string;
} {
  if (CONFIG.geminiApiKey) return { name: 'gemini', model: CONFIG.geminiModel };
  if (CONFIG.openrouterApiKey) return { name: 'openrouter', model: CONFIG.openrouterModel };
  if (CONFIG.groqApiKey) return { name: 'groq', model: CONFIG.groqModel };
  if (CONFIG.openaiApiKey) return { name: 'openai', model: CONFIG.openaiModel };
  return { name: 'local', model: 'twiggy-local-mcp-planner-v1' };
}

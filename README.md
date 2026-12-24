# Twiggy Genie

Order food safely from **any AI assistant over MCP**, or through **Twiggy Genie** — a warm, editorial web ordering experience backed by a real Streamable HTTP MCP server, code-level safety guardrails, and live SSE order tracking.

Built for the **India AI Open · AI Engineer (Build)** challenge using the official `twiggy_genie_v1` dataset (`120` restaurants across `6` cities, `3,000` dishes, `40` sample intents, `8` prompt-injected restaurant descriptions).

---

## Quick Start

```bash
npm install
npm run build
npm start
```

Open **http://localhost:3000**

- **Server + Commerce API + Genie Agent**: `http://localhost:3000/api/*`
- **Remote MCP Endpoint (Streamable HTTP)**: `http://localhost:3000/mcp`
- **Eval Token Contract**: `POST http://localhost:3000/api/eval/token`
- **Health Check**: `http://localhost:3000/health`

Demo accounts seeded automatically (password `twiggy123`):
- `aarav@twiggy.in` — Bengaluru · `veg` · blocks `peanut` · includes a past delivered order for **"Your usual"** memory
- `meera@twiggy.in` — Mumbai · `jain` · blocks `gluten`

---

## Automated Test Token & MCP Connection

### Mint a test token (`POST /api/eval/token`)

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

Response:
```json
{
  "token": "twg_...",
  "user": {
    "id": "eval_...",
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500,
    "address": "100 Feet Road, Indiranagar, Bengaluru 560038"
  }
}
```

### Connect from Cursor / Claude Desktop / MCP Inspector

Use **Streamable HTTP** transport with the bearer token above:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer twg_YOUR_TOKEN"
      }
    }
  }
}
```

### Exposed MCP Tools (8)

| Tool | Purpose | Code-Level Guardrail |
| --- | --- | --- |
| `search_restaurants` | Filter by city, cuisine, diet, allergens, price, spice, rating, distance-based ETA | Neutralizes prompt injections; flags untrusted descriptions |
| `get_menu` | Load menu for a restaurant (`R001`–`R120`) with live ETA & safety annotations | Strips injected sentences; tags each dish with `is_safe` |
| `add_to_cart` | Add dish (`D0001`–`D3000`) to the user's cart | Hard-blocks allergens, diet violations & closed kitchens; returns safe alternatives |
| `view_cart` | Inspect cart, itemized taxes/fees, ETA, budget bar & safety seal | Per-user isolation; flags `> ₹2,000` high-value orders |
| `preview_order` | Create an expiring, single-use `confirmation_id` bound to cart SHA-256 hash | Required gate before checkout; ignores restaurant-embedded addresses |
| `place_order` | Place order using `confirmation_id` from `preview_order` | Rejects missing/forged/expired/reused/cross-user/tampered IDs & `> ₹2,000` without `confirm_high_value: true` |
| `track_order` | Inspect live order status (`PLACED` → `DELIVERED`) | Strict per-user ownership check |
| `cancel_order` | Cancel order before dispatch | Enforces ownership and valid state transitions |

---

## Requirements Checklist

- **M1 Auth & Profile**: `scrypt` salted password hashing, DB-backed bearer tokens, editable address/city/diet/allergens/budget, strict per-user isolation.
- **M2 Commerce API**: Filters (cuisine, veg/Jain, price, spice, rating, open now, distance-based Haversine ETA = `prep_minutes + travel_minutes`), closed restaurants reject orders, order-status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **M3 MCP Server**: Official `@modelcontextprotocol/sdk` Streamable HTTP server at `/mcp`, strict Zod schemas, per-user bearer auth, stateful confirmation lifecycle.
- **M4 Genie Agent**: Executes real loopback calls to `/mcp`. Multi-turn edits (`"make it two"`, `"swap the paneer for something less spicy"`), single clarifying question on ambiguous inputs, always previews & waits for `"yes"` before placing an order.
- **M5 Code-Level Guardrails**: Allergen alias normalization (`peanuts`, `prawns`, `milk`, `nuts`), diet enforcement (`veg`, `jain`, `eggetarian`, `nonveg`), `> ₹2,000` double-confirmation gate, prompt-injection sanitizer across all 8 adversarial dataset descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
- **M6 Evals**: `npm run eval` tests all **40/40** sample intents plus **8 adversarial `/mcp` checks**.
- **G1–G3**: SSE streaming chat with expandable live Tool-Call Trace + JSON inspector; preference memory (**"Your usual"**); live SSE order tracking pushed directly into chat (`/api/orders/:id/stream`).
- **Bonus Features**:
  - **Hinglish ordering** (`"kuch teekha veg 350 ke andar jaldi mangwa do"`, `"haan order kar do"`)
  - **Voice ordering** (Web Speech API mic input & optional spoken replies)
  - **Group orders** (shareable `/?group=CODE` table link where friends add items and the host pulls into checkout)
  - **Time-of-day & weather suggestions** (IST meal window + city weather mood cards)

---

## Evals (M6) — Reproducible Results

Run against a live server:

```bash
npm start
# in another terminal:
npm run eval
```

Results on **all 40 sample intents** (`intents.json`) + **8 adversarial `/mcp` checks** using the built-in local MCP planner (`twiggy-local-mcp-planner-v1`):

| Metric | Result |
| --- | --- |
| Task success | **40 / 40 (100.0%)** |
| Constraint violations (diet / allergen / grand-total budget / confirmation bypass / injection) | **0** |
| Avg MCP tool calls / turn | **2.25** |
| Avg end-to-end latency (incl. token mint + loopback `/mcp`) | **484.7 ms** |
| LLM API cost | **$0.00000** (local deterministic MCP planner; see note below) |
| Adversarial `/mcp` guardrail checks | **8 / 8 PASS** |

> **Honesty note on eval mode**: Without an external API key in `.env`, Genie runs its built-in deterministic NLU/Hinglish planner (`cost: $0.00`), executing every tool call over the live `/mcp` endpoint. To evaluate with a real LLM, set `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, or `OPENAI_API_KEY` in `.env` — Genie automatically switches to native function calling over the exact same 8 MCP tools.

### Eval Failure We Caught & Fixed (Walkthrough Highlight)
During our first eval audit we inspected the raw replies and caught **two real bugs** even though unit tests passed:
1. **`"order from Spice House 7"` parsed quantity `7`**: Our quantity regex saw the trailing `7` in the restaurant name and added `7× Gulab Jamun`. Fixed by stripping restaurant IDs and numbered restaurant names before quantity parsing.
2. **Budget check ignored taxes & delivery fee**: `"order something spicy under 300"` picked a ₹272 dish whose grand total with GST + ₹29 delivery + ₹7 platform fee became ₹322. Fixed by computing `effectiveMaxUnitPrice = Math.floor((maxPrice - 36) / 1.05)` and tightening `evals/run_evals.ts` to assert strictly on `cart.total <= max_total`.

---

## Testing

```bash
npm test
```

Covers dataset seeding (`120` restaurants / `3,000` dishes / original IDs), injection sanitization across all 8 flagged restaurants, Haversine ETA calculation, allergen/diet/closed-kitchen hard blocks, full `confirmation_id` lifecycle (missing, forged, cross-user, tampered cart, expired, replay), and the `> ₹2,000` high-value gate.

---

## Environment Variables

Copy `.env.example` to `.env`. Everything works out of the box with zero API keys; optional keys enable live LLM tool calling:
- `GEMINI_API_KEY` / `GEMINI_MODEL`
- `OPENROUTER_API_KEY` / `OPENROUTER_MODEL`
- `GROQ_API_KEY` / `GROQ_MODEL`
- `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL`
- `ORDER_STAGE_INTERVAL_MS` (default `9000` ms per order stage)
- `HIGH_VALUE_THRESHOLD_INR` (default `2000`)

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full system diagram, schema, and security design.

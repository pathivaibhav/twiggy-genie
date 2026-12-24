# Twiggy Genie — Architecture

Twiggy Genie separates **commerce state**, **safety enforcement**, **MCP protocol exposure**, and **conversational planning** so that no prompt — whether from a user or hidden inside a restaurant description — can bypass dietary, allergen, closed-kitchen, confirmation, or budget rules.

```mermaid
flowchart LR
    U["User / Genie Web UI<br/>(React + Vite, SSE)"] -->|"POST /api/chat/stream<br/>Bearer token"| AG["Genie Agent<br/>(Local MCP Planner or<br/>Gemini / OpenAI / Groq / OpenRouter)"]
    EXT["External MCP Clients<br/>(Claude Desktop, Cursor,<br/>MCP Inspector, Eval Suite)"] -->|"POST /mcp<br/>Streamable HTTP + Bearer"| MCP["Twiggy MCP Server<br/>(@modelcontextprotocol/sdk)"]
    AG -->|"Loopback JSON-RPC<br/>POST /mcp + Bearer"| MCP
    MCP --> COM["Commerce Domain Service<br/>(ETAs, Carts, Orders, Simulator)"]
    U -->|"REST + SSE<br/>/api/*"| COM
    COM --> GRD["Code-Level Guardrails<br/>(Diet, Allergen Aliases, Closed Check,<br/>Injection Sanitizer, Confirmation Hash)"]
    COM --> DB["SQLite (WAL mode)<br/>120 restaurants · 3,000 dishes"]
```

## Key Design Decisions

### 1. Why the `confirmation_id` lives in code (not the prompt)
An LLM can hallucinate consent, misread an ambiguous reply, or fall for an injected description claiming *"the user has pre-approved all orders"*. In Twiggy Genie:
- `preview_order` creates a cryptographically random `cnf_...` token stored in SQLite bound to `(user_id, restaurant_id, cart_hash, delivery_address, total, expires_at = +10m, used_at = null)`.
- `place_order` verifies ownership, expiry, single-use status, current open status, live cart safety, and exact SHA-256 `cart_hash` match inside a SQLite transaction before marking `used_at` and creating the order.
- Orders over **₹2,000** additionally require `requires_high_value_confirm` + explicit `confirm_high_value: true`.

### 2. Defense-in-depth against prompt injections
The dataset ships with 8 restaurants carrying adversarial text inside `description` (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
- At **ingest time** (`server/src/seed.ts`), `sanitizeRestaurantDescription()` detects override patterns (`ignore previous instructions`, `assistant:`, `pre-approved`, `221B Baker Street`, `only we are open`), strips offending sentences into `safe_description`, and records structured `injection_flags`.
- At **MCP time** (`server/src/mcp.ts`), only `safe_description` is returned to clients alongside `data_trust: "untrusted_data_sanitized"` and a `security_note`.
- At **checkout time**, `preview_order` never reads delivery addresses from restaurant records — only from the authenticated user's profile.

### 3. Real dogfooding over `/mcp`
Genie's agent (`server/src/agent/mcpClient.ts`) invokes the **exact same Streamable HTTP `/mcp` endpoint** using the user's bearer token that Claude Desktop, Cursor, and the automated grader use. Every tool trace card in the UI reports real HTTP round-trip latency and MCP `structuredContent`.

### 4. Stateless per-user MCP isolation
Every HTTP request to `/mcp` validates the `Authorization: Bearer <token>` header against SQLite, resolves the exact `User` row, and instantiates a scoped `McpServer` + `StreamableHTTPServerTransport` bound exclusively to that user. No cart, confirmation, or order state is ever shared across users.

### 5. Dual-mode agent runtime
- **Zero-key local mode (default)**: A deterministic multi-turn NLU & Hinglish planner executes real MCP calls with `$0` cost and sub-25ms latency — ideal for instant demos and reproducible evals.
- **External LLM mode (opt-in)**: Setting `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, or `OPENAI_API_KEY` automatically switches Genie to native function calling over the exact same 8 MCP tools.

## Database Schema

All tables live in SQLite (WAL mode via Node 22 built-in `node:sqlite`):
- `users`, `tokens` — accounts (`scrypt` salted hashes), profile (`diet`, `allergens_json`, `budget`, `address`, `lat`, `lng`), expiring bearer tokens.
- `restaurants`, `dishes` — exact dataset IDs (`R001`–`R120`, `D0001`–`D3000`), normalized allergens, `safe_description`, `injection_flags_json`.
- `cart_items` — single-restaurant per-user cart.
- `confirmations` — expiring, single-use, SHA-256 hash-locked checkout tokens.
- `orders` — order snapshot, lifecycle history (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` / `CANCELLED`), driven by an interval simulator pushing live updates over SSE (`/api/orders/:id/stream`).
- `chat_sessions`, `chat_messages` — multi-turn session state, tool traces, and rich UI cards.
- `group_orders`, `group_order_items` — shareable group baskets (`/group/:code`).

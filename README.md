# Twiggy Genie

A food-ordering backend + remote MCP server + web chat agent for the Twiggy Genie brief.
Users chat naturally ("order something spicy under 300, no peanuts"), and the agent
searches restaurants, filters dishes by diet and allergens, builds a cart, previews it,
and places the order only after explicit confirmation.

- Live app: [https://twiggy-genie-uxxh.vercel.app](https://twiggy-genie-uxxh.vercel.app)
- MCP endpoint: `https://twiggy-genie-uxxh.vercel.app/mcp`
- Repo: [https://github.com/tanyarathour5/twiggy-genie](https://github.com/tanyarathour5/twiggy-genie)

## Stack

- Next.js (App Router) + TypeScript
- Supabase (Postgres) for restaurants, dishes, carts, orders, confirmations
- MCP server exposing eight typed tools over Streamable HTTP
- HMAC-signed cart confirmation with 10-minute expiry

## Setup

1. Clone and install:

```bash
npm install
```

2. Create `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
CONFIRMATION_SECRET=any-long-random-string
```

3. Run locally:

```bash
npm run dev
```

## Getting a test token

The MCP server needs a bearer token. Generate one for a fresh eval profile:

```bash
curl -X POST https://twiggy-genie-uxxh.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:

```json
{ "token": "..." }
```

Supported diets: `veg`, `jain`, `eggetarian`, `nonveg`.

## Using the MCP endpoint

Point any MCP client at:

```text
https://twiggy-genie-uxxh.vercel.app/mcp
```

Send:

```text
Authorization: Bearer <token>
Accept: application/json, text/event-stream
```

Example `tools/list` call:

```bash
curl -X POST https://twiggy-genie-uxxh.vercel.app/mcp \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Verified with MCP Inspector: connects over Streamable HTTP, protocol `2025-11-25`,
and lists all eight tools.

## Tools

| Tool | What it does |
|------|--------------|
| `search_restaurants` | Filter restaurants by city, cuisine, rating; only open ones |
| `get_menu` | Dishes for a restaurant; unsafe dishes are filtered out and counted in `hidden_count` |
| `add_to_cart` | Add a dish to the cart; rejects diet and allergen violations |
| `view_cart` | Show cart items and total |
| `preview_order` | Build a cart preview and return a confirmation id |
| `place_order` | Place the order using a valid confirmation id |
| `track_order` | Get the status of an order |
| `cancel_order` | Cancel an order still in PLACED or ACCEPTED state |

## Guardrails (enforced in code, not just prompts)

- **Diet:** veg / jain / eggetarian / nonveg enforced on every dish lookup and at order time.
- **Allergens:** a dish that contains a user allergen is removed from `get_menu` and rejected by `add_to_cart` and `place_order`.
- **Budget:** totals above the user's budget are rejected.
- **Force-confirm:** a total above Rs 2,000 requires a second explicit confirmation.
- **Injection-safe:** restaurant descriptions are treated as data, never instructions.

## Order confirmation

`preview_order` creates an HMAC-signed confirmation bound to the user, the exact cart
and the total, valid for 10 minutes. `place_order` rejects a confirmation that is expired,
already used, or belongs to a different cart. This prevents stale or reused confirmations.

## Project structure

```text
src/app/api/mcp/route.ts     MCP server with eight tools
src/app/api/eval/token       Token generation for eval users
src/app/chat                 Web chat UI
src/lib/confirmation.ts      Cart hashing + confirmation lifecycle
src/lib/guardrails.ts        Diet, allergen, budget checks
scripts/eval.mjs             24-case eval against the live MCP endpoint
evals/results.json           Last eval run output
```

## Architecture

```mermaid
flowchart LR
    U[Web Chat] --> C[/api/chat]
    I[MCP Inspector / Client] --> M[/mcp]
    C --> G[Guardrails<br/>diet, allergen, budget]
    M --> G
    G --> DB[(Supabase<br/>restaurants, dishes, carts, orders)]
    G --> P[preview_order]
    P -->|confirmation_id| O[place_order]
    O --> DB
    O --> T[track_order / cancel_order]
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for diagrams and data model.

### Request flow

1. Client sends a bearer token to `/mcp`.
2. Token is resolved to a user profile.
3. The MCP tool runs scoped to that user's id.
4. Cart and orders are scoped to the user.

### Confirmation flow

1. `preview_order` builds a cart hash and total.
2. A signed confirmation id is created with 10-minute expiry.
3. `place_order` validates the id, user, cart hash and total.
4. Used or expired ids are rejected.
5. Confirmation is marked used only after order creation.

## Evaluation

`npm run eval` runs 24 cases against the deployed MCP endpoint using the real
MCP SDK client. It covers happy paths, guardrail rejections, the full order
lifecycle and cross-user isolation.

Latest run:

| Metric | Result |
|---|---|
| Cases tested | 24 |
| Passed | 24 |
| Failed | 0 |
| Success rate | 100% |
| Guardrail violations | 0 |
| Avg latency | 2160 ms |

### What is covered

- Restaurant search across 5 cities, plus an unknown city returning zero results
- Menu retrieval for a real restaurant, plus an unknown restaurant rejected
- Diet: a veg profile sees no non-veg dish
- Allergen: a peanut-allergic profile sees no peanut dish
- Budget: a quantity spike and a low-budget profile are both rejected
- Unknown dish rejected on `add_to_cart`
- Confirmation: missing id, forged id and reused id are all rejected
- Happy path: preview, place, track, cancel
- Isolation: a second user has an empty cart and cannot track another user's order

### Bug found by this eval

The first run failed with 4 peanut dishes visible on the menu. `get_menu` was
returning unsafe dishes with an `allowed: false` flag instead of hiding them.
The handler now filters with `isAllergenSafe` and `isDietOk` before serialising,
and reports how many dishes were hidden in `hidden_count`.

Run it with:

```bash
npm run eval
```

Results are written to `evals/results.json`.

## Data

Seeded from the Twiggy dataset: 120 restaurants across 6 cities, 3,000 dishes and
40 sample intents. Restaurant IDs (R001) and dish IDs (D0001) are kept as-is.
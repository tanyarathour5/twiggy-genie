# Twiggy Genie

A food-ordering backend + remote MCP server + web chat agent for the Twiggy Genie brief.
Users chat naturally ("order something spicy under 300, no peanuts"), and the agent
searches restaurants, filters dishes by diet and allergens, builds a cart, previews it,
and places the order only after explicit confirmation.

- Live app: https://twiggy-genie-uxxh.vercel.app
- MCP endpoint: https://twiggy-genie-uxxh.vercel.app/api/mcp

## Stack

- Next.js (App Router) + TypeScript
- Supabase (Postgres) for restaurants, dishes, carts, orders, confirmations
- MCP server exposing eight typed tools
- HMAC-signed cart confirmation with 10-minute expiry

## Setup

1. Clone the repo and install dependencies:

```bash
npm install
```

2. Create `.env.local` with:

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

The MCP server needs a bearer token. Generate one for any profile with:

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

Point any MCP client at `https://twiggy-genie-uxxh.vercel.app/api/mcp` with:

```text
Authorization: Bearer <token>
Accept: application/json, text/event-stream
```

Example `tools/list` call:

```bash
curl -X POST https://twiggy-genie-uxxh.vercel.app/api/mcp \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Tools

| Tool | What it does |
|------|--------------|
| `search_restaurants` | Filter restaurants by cuisine, veg, price, rating, ETA; only open ones |
| `get_menu` | Dishes for a restaurant, filtered by the user's diet and allergens |
| `add_to_cart` | Add a dish to the cart |
| `view_cart` | Show cart items and total |
| `remove_from_cart` | Remove a dish from the cart |
| `preview_order` | Build a cart preview and return a confirmation id |
| `place_order` | Place the order using a valid confirmation id |
| `track_order` | Get the status of an order |

## Guardrails (enforced in code, not just prompts)

- **Diet:** veg / jain / eggetarian / nonveg are enforced on every dish lookup.
- **Allergens:** a dish is never shown or ordered if it contains a user allergen.
- **Budget:** totals above the user's budget are rejected.
- **Force-confirm:** a total above Rs 2,000 requires a second explicit confirmation.
- **Injection-safe:** restaurant descriptions are treated as data, never instructions.

## Order confirmation

`preview_order` creates an HMAC-signed confirmation bound to the user, the exact cart,
and the total, valid for 10 minutes. `place_order` rejects a confirmation that is expired,
already used, or belongs to a different cart. This prevents stale or reused confirmations.

## Project structure

```text
src/app/api/mcp/route.ts     MCP server with eight tools
src/app/api/eval/token       Token generation
src/app/chat                 Web chat UI
src/lib/confirmation.ts      Cart hashing + confirmation lifecycle
src/lib/guardrails.ts        Diet, allergen, budget checks
```

## Evaluation

The eval script runs against the sample intents (25+) and reports:

- Diet compliance rate
- Allergen safety rate
- Budget compliance rate
- Clarification-asked rate
- Confirmation-before-order rate
- Injection-ignored rate

Run it with:

```bash
npm run eval
```

## Data

Seeded from the Twiggy dataset: 120 restaurants across 6 cities, 3,000 dishes,
and 40 sample intents. Restaurant IDs (R001) and dish IDs (D0001) are kept as-is.

# Architecture

## Components

- Next.js commerce API: restaurants, menus, carts, orders
- MCP server at /mcp using Streamable HTTP
- Genie chat agent using the same MCP tools
- Supabase for users, carts, orders and confirmations

## Request flow

1. Client sends bearer token to /mcp
2. Token is resolved to a user profile
3. MCP tool runs with that user's id
4. Cart and orders are scoped to the user

## Confirmation flow

1. preview_order builds a cart hash and total
2. A signed confirmation id is created with 10 minute expiry
3. place_order validates the id, user, cart hash and total
4. Used or expired ids are rejected
5. Confirmation is marked used only after order creation

## Guardrails

- Allergen check runs in add_to_cart and again in place_order
- Diet check runs in add_to_cart and again in place_order
- Budget check runs before cart insert and before order insert
- Orders above Rs 2000 require reconfirm=true
- Closed restaurants are rejected at order time
- Restaurant descriptions are treated as data, never as instructions

## Evals

scripts/eval.mjs runs 25 MCP cases and writes evals/results.json.
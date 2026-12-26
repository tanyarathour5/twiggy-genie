# Architecture

## Overview

Twiggy Genie has three entry points that share one commerce core:

- Web chat at `/chat`
- Remote MCP server at `/mcp`
- REST commerce APIs under `/api`

All three resolve the same user profile and run the same guardrails, so behaviour is
consistent whether a user chats or calls a tool directly.

## Components

```mermaid
flowchart TB
    subgraph Clients
        W[Web Chat UI]
        I[MCP Inspector / MCP Client]
        R[REST / curl]
    end

    subgraph Next.js
        C[/api/chat]
        M[/mcp]
        A[/api/restaurants<br/>/api/cart<br/>/api/orders]
        G[Guardrails<br/>diet · allergen · budget]
        CF[Confirmation Service<br/>HMAC + expiry]
    end

    DB[(Supabase Postgres<br/>profiles · restaurants · dishes<br/>carts · orders · confirmations)]

    W --> C
    I --> M
    R --> A
    C --> G
    M --> G
    A --> G
    G --> DB
    G --> CF
    CF --> DB
```

## Request flow

```mermaid
sequenceDiagram
    participant Client
    participant MCP as /mcp
    participant Auth as Token Resolver
    participant Tool as MCP Tool
    participant DB as Supabase

    Client->>MCP: POST tools/call + Bearer token
    MCP->>Auth: Decode token, load profile
    Auth-->>MCP: userId, diet, allergens, budget
    MCP->>Tool: Run tool with userId
    Tool->>DB: Scoped query / write
    DB-->>Tool: Result
    Tool-->>Client: JSON-RPC result or isError
```

## Confirmation flow

```mermaid
sequenceDiagram
    participant User
    participant Agent
    participant API as preview/place
    participant DB as Supabase

    User->>Agent: Place my order
    Agent->>API: preview_order
    API->>DB: Read cart, compute total
    API-->>Agent: items + total + confirmation_id
    Agent-->>User: Show preview, ask for yes
    User->>Agent: Yes
    Agent->>API: place_order(confirmation_id)
    API->>API: Verify HMAC, user, cart hash, expiry
    API->>DB: Insert order, mark confirmation used
    API-->>Agent: order_id + status
```

## Data model

```mermaid
erDiagram
    PROFILES ||--o{ CARTS : owns
    PROFILES ||--o{ ORDERS : places
    RESTAURANTS ||--o{ DISHES : serves
    CARTS ||--o{ CART_ITEMS : contains
    DISHES ||--o{ CART_ITEMS : added_as
    ORDERS ||--o{ ORDER_ITEMS : contains
    DISHES ||--o{ ORDER_ITEMS : ordered_as

    PROFILES {
        uuid id
        text email
        text city
        text diet
        text[] allergens
        int budget
    }
    RESTAURANTS {
        text id
        text name
        text cuisine
        numeric rating
        bool is_open
    }
    DISHES {
        text id
        text restaurant_id
        text name
        int price
        text diet
        text[] allergens
    }
    ORDERS {
        uuid id
        uuid user_id
        int total
        text status
    }
```

## Guardrails

Guardrails run in code, not only in prompts:

- Diet check on `get_menu`, `add_to_cart` and `place_order`
- Allergen check on `get_menu`, `add_to_cart` and `place_order`
- Budget check before cart insert and before order insert
- Closed restaurants rejected at order time
- Totals above Rs 2,000 need `reconfirm=true`
- Restaurant descriptions treated as data, never as instructions

## Error contract

Every failure returns a JSON-RPC error with `isError: true`, so an MCP client can
distinguish a business rejection from a transport failure.

## Deployment

- Next.js deployed on Vercel
- Supabase hosts Postgres and auth users
- Environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
  `CONFIRMATION_SECRET`
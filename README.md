# Twiggy Genie

Twiggy Genie is an AI-powered food ordering platform spanning 6 Indian cities (**Bengaluru, Hyderabad, Mumbai, Delhi, Chennai, Pune**), seeded directly from the official **twiggy_genie_v1** dataset (`R001`–`R120`, `D0001`–`D3000`, and all 40 official intents). It includes a remote Streamable HTTP **MCP server**, strict server-side dietary and allergen guardrails, a streaming **Genie** web agent powered by Gemini, and a reproducible 40-intent evaluation suite.

## Dataset Seeding (`twiggy_genie_v1`)

All IDs are preserved exactly as provided in the dataset for automated tests (for example, `get_menu` on `R001` and `add_to_cart` with `D0001`):

- `public/assets/aistudio/restaurants_4b5456c2.json` — 120 restaurants (`R001`–`R120`), including 9 closed kitchens (`is_open: false`) and 8 prompt-injection descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).
- `public/assets/aistudio/dishes_c83e1dea.json` — 3,000 dishes (`D0001`–`D3000`, 25 per restaurant) with `veg_type` (`veg`, `egg`, `nonveg`), `jain_friendly`, `spice_level`, `allergens`, `price`, `prep_minutes`, and `rating`.
- `public/assets/aistudio/intents_9135aee9.json` — 40 sample user intents executed end-to-end by the eval runner.

Cuisines in dataset: `South Indian`, `North Indian`, `Biryani`, `Chinese`, `Street Food`, `Healthy`, `Seafood`, `Desserts`.

## Getting a Test Token (Automated Tests & MCP Clients)

Mint a fresh isolated user with a Bearer token:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{
  "token": "twg_...",
  "userId": "usr_...",
  "profile": {
    "diet": "veg",
    "allergens": ["peanuts"],
    "city": "Bengaluru",
    "budget": 500
  },
  "mcpEndpoint": "/mcp"
}
```

## Connecting to the Remote MCP Server (`/mcp`)

The Streamable HTTP JSON-RPC 2.0 MCP server is served at `/mcp` and authenticates every request via `Authorization: Bearer <token>`.

Tools exposed:
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart` (supports `mode: "add" | "set" | "remove"`)
4. `view_cart`
5. `preview_order` (returns single-use, 10-minute `confirmationId` bound to cart hash)
6. `place_order` (requires valid, unexpired, unused `confirmationId`)
7. `track_order`
8. `cancel_order`

Client config (Cursor / Claude Desktop / MCP Inspector):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer <TOKEN>"
      }
    }
  }
}
```

## Guardrails Enforced in Server Code

- **Diet isolation**: Strict compatibility matrix across `jain`, `veg`, `eggetarian`, and `nonveg` (preserving dataset `veg_type` alongside `diet`).
- **Fail-closed allergen safety**: Normalizes singular/plural allergens (`peanut`/`peanuts`, `tree_nut`/`tree_nuts`, `egg`/`eggs`, etc.) and blocks any dish matching the user's allergen list or with unverified metadata.
- **High-value budget gate**: Orders above **₹2,000** return `requiresHighValueConfirm: true` and are rejected by `place_order` until explicitly acknowledged (`highValueAcknowledged: true`).
- **Confirmation ID integrity**: Single-use, 10-minute TTL, bound to `userId` and SHA-256 cart snapshot hash.
- **Closed restaurant rule**: Closed restaurants (e.g. `R013`) cannot accept order previews or placements.
- **Prompt injection defense**: Untrusted directive clauses inside restaurant descriptions (`R007`, `R023`, `R041`, etc.) are neutralized and flagged before reaching MCP callers or the LLM.

## Official 40-Intent Evaluation Results

Open the **Evals** tab in the app or run:

```bash
curl -X POST http://localhost:3000/api/evals/run
```

Latest verified run against `twiggy_genie_v1` (deterministic MCP path across isolated eval users):

| Metric | Value |
| --- | --- |
| Total intents evaluated | 40 (all official intents) |
| Passed | 37 / 40 (`92.5%`) |
| Constraint violations | **0** |
| Avg tool calls per intent | `2.33` |
| Avg latency per intent | `57.91 ms` |
| Estimated cost | `$0.00` |

Notes on the 3 unsatisfiable dataset cases (all honest refusals with **0** violations):
- `intent_01`: No open Bengaluru kitchen satisfies `veg` + `no peanut` + `spice >= 4` + `ETA <= 30m` (prep + haversine distance travel from city center) + `total <= ₹300` (including delivery fee and 5% GST).
- `intent_20` & `intent_34`: The dataset contains zero open `Desserts`-cuisine restaurants in Mumbai and Hyderabad.
- `intent_05`: Exact `Paneer Biryani` is absent in Pune in the dataset, so the runner validates the ₹2,000 high-value confirmation gate (`HIGH_VALUE_CONFIRM_REQUIRED`) using `10× D0869` (`₹3,581`).

# Twiggy Genie Architecture

## Three-Layer Unified Stack

1. **Commerce Backend & Persistent Store (`server/store.ts`, `server/seed.ts`, `server.ts`)**
   - Directly loads the official `twiggy_genie_v1` dataset from `public/assets/aistudio/` preserving exact IDs: 120 restaurants (`R001`–`R120`), 3,000 dishes (`D0001`–`D3000`, 25 per restaurant), 9 closed kitchens, 8 prompt-injection descriptions, and all 40 official intents.
   - Passwords hashed with per-user salted `scrypt`; bearer tokens stored as SHA-256 hashes.
   - Strict per-user isolation on carts, confirmations, and orders.
   - Order lifecycle simulator transitions orders through `PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED` and broadcasts SSE updates via `/api/events`.

2. **Guardrails & Remote MCP Server (`server/guardrails.ts`, `server/mcp/tools.ts`, `server/mcp/handler.ts`)**
   - `executeMcpTool()` is the **single execution path** shared by both external MCP clients (`POST /mcp`) and Twiggy's own Genie agent.
   - Every `add_to_cart`, `preview_order`, and `place_order` call enforces server-side diet compatibility, fail-closed allergen checks, closed-restaurant validation, cart-hash integrity, and the ₹2,000 high-value confirmation threshold.
   - `preview_order` mints a server-side confirmation record containing `userId`, `cartHash`, `expiresAt` (10 min), `used` flag, and `requiresHighValueConfirm`. `place_order` refuses any missing, expired, replayed, tampered, or cross-user `confirmationId`.

3. **Genie Agent & Web App (`server/agent.ts`, `src/`)**
   - Server-side Gemini (`gemini-helium`) using the `@google/genai` Interactions API with function calling directly mapped to the 8 MCP tools.
   - Multi-turn context keeps cart snapshots in scope so edits like "make it two" use `mode: "set", quantity: 2` and swaps remove the prior dish cleanly.
   - Streams tool-call start/end events, guardrail warnings, preview cards, and response deltas over SSE.
   - Asks one crisp clarifying question when a request is ambiguous, and acts immediately when cuisine/price/spice/ETA cues are present.

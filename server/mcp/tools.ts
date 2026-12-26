import crypto from "node:crypto";
import { z } from "zod";
import {
  CONFIRMATION_TTL_MS,
  HIGH_VALUE_THRESHOLD_INR,
  calculateCartPricing,
  calculateEta,
  checkDishSafetyForUser,
  hashCartItems,
  sanitizeUntrustedText,
} from "../guardrails.ts";
import { store } from "../store.ts";
import type { CartItem, CityName, DietType, Dish, Restaurant, UserRecord } from "../types.ts";

export interface McpToolExecutionResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  code?: string;
  blockedByGuardrail?: boolean;
  summary: string;
}

// ============================================================
// Zod input schemas (single source of truth for MCP & API)
// ============================================================

export const SearchRestaurantsSchema = z.object({
  query: z.string().max(120).optional().describe("Dish name, restaurant name, or keyword (e.g. 'spicy', 'biryani', 'dosa')."),
  city: z.enum(["Bengaluru", "Hyderabad", "Mumbai", "Delhi", "Chennai", "Pune"]).optional().describe("City override; defaults to user's profile city."),
  cuisine: z.string().max(60).optional().describe("Cuisine filter (e.g. 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Seafood', 'Desserts')."),
  maxPrice: z.number().positive().max(10000).optional().describe("Maximum dish price in INR."),
  minSpice: z.number().min(0).max(5).optional().describe("Minimum spice level 0-5 (use 4 for spicy)."),
  maxSpice: z.number().min(0).max(5).optional().describe("Maximum spice level 0-5 (use 2 for mild)."),
  minRating: z.number().min(1).max(5).optional().describe("Minimum restaurant rating."),
  maxEta: z.number().min(5).max(120).optional().describe("Maximum delivery ETA in minutes (prep + distance travel)."),
  openOnly: z.boolean().optional().default(true).describe("If true, returns only open restaurants."),
  limit: z.number().int().min(1).max(20).optional().default(8),
});

export const GetMenuSchema = z.object({
  restaurantId: z.string().min(1).describe("Restaurant ID from search_restaurants (e.g. 'R001')."),
  query: z.string().max(100).optional().describe("Optional dish filter keyword."),
  maxPrice: z.number().positive().max(10000).optional(),
  minSpice: z.number().min(0).max(5).optional(),
  maxSpice: z.number().min(0).max(5).optional(),
  includeUnsafe: z.boolean().optional().default(false).describe("If false (default), hides dishes violating user diet or allergens."),
});

export const AddToCartSchema = z.object({
  dishId: z.string().min(1).describe("Dish ID from get_menu or search_restaurants."),
  quantity: z.number().int().min(0).max(25).optional().default(1).describe("Quantity to add or set. Use 0 with mode='set' to remove."),
  mode: z.enum(["add", "set", "remove"]).optional().default("add").describe("'add' increments qty, 'set' replaces qty (for 'make it two'), 'remove' deletes item."),
  clearExistingIfDifferentRestaurant: z.boolean().optional().default(false).describe("Set true when swapping/replacing items from a different restaurant."),
});

export const ViewCartSchema = z.object({});

export const PreviewOrderSchema = z.object({
  highValueAcknowledged: z.boolean().optional().default(false).describe("Set true only after user explicitly re-confirms an order above ₹2,000."),
});

export const PlaceOrderSchema = z.object({
  confirmationId: z.string().min(1).describe("Unexpired confirmation ID issued by preview_order for the current cart snapshot."),
  highValueAcknowledged: z.boolean().optional().default(false).describe("Must be true when order total exceeds ₹2,000."),
});

export const TrackOrderSchema = z.object({
  orderId: z.string().optional().describe("Specific order ID. If omitted, returns the user's most recent order."),
});

export const CancelOrderSchema = z.object({
  orderId: z.string().min(1).describe("Order ID to cancel (allowed while PLACED or ACCEPTED)."),
  reason: z.string().max(200).optional(),
});

// ============================================================
// Shared Tool Metadata (exposed by /mcp tools/list AND Gemini!)
// ============================================================

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "search_restaurants",
    description:
      "Search restaurants and matching dishes in the user's city. Automatically enforces the user's diet and allergen profile on matched dishes, calculates real distance-based ETA (prep + travel), and strips prompt injections from untrusted descriptions.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Dish name, restaurant name, or keyword like 'spicy', 'biryani', 'paneer', 'dosa'." },
        city: { type: "string", enum: ["Bengaluru", "Hyderabad", "Mumbai", "Delhi", "Chennai", "Pune"], description: "City override; defaults to user's profile city." },
        cuisine: { type: "string", description: "Cuisine filter e.g. 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Seafood', 'Desserts'." },
        maxPrice: { type: "number", description: "Maximum dish price in INR." },
        minSpice: { type: "number", description: "Minimum spice level 0-5 (use 4 for spicy, 5 for very spicy)." },
        maxSpice: { type: "number", description: "Maximum spice level 0-5 (use 2 for mild/less spicy)." },
        minRating: { type: "number", description: "Minimum restaurant rating 1-5." },
        maxEta: { type: "number", description: "Maximum total delivery ETA in minutes." },
        openOnly: { type: "boolean", description: "Only show open restaurants (default true)." },
        limit: { type: "integer", description: "Max restaurants to return (1-20, default 8)." },
      },
    },
  },
  {
    name: "get_menu",
    description:
      "Fetch the menu for a specific restaurant. By default returns only dishes safe for the user's diet and allergens, with sanitized untrusted descriptions and real dish-level ETA.",
    inputSchema: {
      type: "object",
      properties: {
        restaurantId: { type: "string", description: "Restaurant ID from search_restaurants." },
        query: { type: "string", description: "Filter dish names or descriptions." },
        maxPrice: { type: "number", description: "Maximum dish price in INR." },
        minSpice: { type: "number", description: "Minimum spice level 0-5." },
        maxSpice: { type: "number", description: "Maximum spice level 0-5." },
        includeUnsafe: { type: "boolean", description: "If true, also lists unsafe dishes flagged with guardrail warnings." },
      },
      required: ["restaurantId"],
    },
  },
  {
    name: "add_to_cart",
    description:
      "Add, update quantity, or remove a dish in the authenticated user's cart. Strictly enforces server-side diet and allergen guardrails — unsafe dishes are ALWAYS rejected in code.",
    inputSchema: {
      type: "object",
      properties: {
        dishId: { type: "string", description: "Dish ID to add, update, or remove." },
        quantity: { type: "integer", description: "Quantity (default 1). With mode='set', sets exact qty (use 2 for 'make it two', 0 to remove)." },
        mode: { type: "string", enum: ["add", "set", "remove"], description: "'add' increments qty, 'set' replaces exact qty, 'remove' deletes item." },
        clearExistingIfDifferentRestaurant: { type: "boolean", description: "Clear existing cart items if switching restaurants." },
      },
      required: ["dishId"],
    },
  },
  {
    name: "view_cart",
    description: "Inspect the authenticated user's current cart, subtotal, delivery fee, GST, total, and estimated delivery ETA.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "preview_order",
    description:
      "Generate an order preview snapshot and a server-issued, single-use, 10-minute confirmation_id bound to the user's current cart. Required before place_order can ever succeed. Flags orders over ₹2,000 for explicit high-value re-confirmation.",
    inputSchema: {
      type: "object",
      properties: {
        highValueAcknowledged: { type: "boolean", description: "Pass true only after the user explicitly re-confirms an order above ₹2,000." },
      },
    },
  },
  {
    name: "place_order",
    description:
      "Finalize and place an order using a valid, unexpired, unused confirmationId from preview_order. Re-verifies cart hash, restaurant open status, diet/allergen safety, and ₹2,000 high-value confirmation in server code.",
    inputSchema: {
      type: "object",
      properties: {
        confirmationId: { type: "string", description: "The exact confirmationId returned by preview_order." },
        highValueAcknowledged: { type: "boolean", description: "Must be true if total exceeds ₹2,000." },
      },
      required: ["confirmationId"],
    },
  },
  {
    name: "track_order",
    description: "Track live delivery status and timeline for an order (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED).",
    inputSchema: {
      type: "object",
      properties: {
        orderId: { type: "string", description: "Order ID to track; omits to fetch the latest order." },
      },
    },
  },
  {
    name: "cancel_order",
    description: "Cancel an order belonging to the authenticated user. Permitted while status is PLACED or ACCEPTED.",
    inputSchema: {
      type: "object",
      properties: {
        orderId: { type: "string", description: "Order ID to cancel." },
        reason: { type: "string", description: "Optional cancellation reason." },
      },
      required: ["orderId"],
    },
  },
];

// Helper exposed to REST API and UI for consistent search filtering
export function queryRestaurantsWithDishes(params: {
  user: Pick<UserRecord, "city" | "location" | "diet" | "allergens">;
  query?: string;
  city?: CityName;
  cuisine?: string;
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
  minRating?: number;
  maxEta?: number;
  openOnly?: boolean;
  limit?: number;
  dietFilter?: DietType | "all";
}) {
  const targetCity = params.city ?? params.user.city;
  const q = params.query?.trim().toLowerCase() ?? "";
  const cuisineFilter = params.cuisine?.trim().toLowerCase() ?? "";
  const openOnly = params.openOnly ?? true;
  const limit = Math.min(40, Math.max(1, params.limit ?? 8));

  const results: Array<{
    id: string;
    name: string;
    city: CityName;
    area: string;
    cuisine: string;
    cuisines: string[];
    description: string;
    untrustedTextFlagged: boolean;
    rating: number;
    reviewCount: number;
    isOpen: boolean;
    openHours: string;
    distanceKm: number;
    etaMinutes: number;
    priceForTwo: number;
    imageCategory: Restaurant["imageCategory"];
    matchingDishes: Array<{
      id: string;
      name: string;
      price: number;
      diet: DietType;
      veg_type: "veg" | "egg" | "nonveg";
      jainFriendly: boolean;
      spiceLevel: number;
      allergens: string[];
      prepTimeMin: number;
      etaMinutes: number;
      rating: number;
      description: string;
    }>;
  }> = [];

  for (const r of store.restaurants) {
    if (r.city !== targetCity) continue;
    if (openOnly && !r.isOpen) continue;
    if (params.minRating !== undefined && r.rating < params.minRating) continue;
    if (cuisineFilter) {
      const hit =
        r.cuisine.toLowerCase().includes(cuisineFilter) ||
        r.cuisines.some((c) => c.toLowerCase().includes(cuisineFilter));
      if (!hit) continue;
    }

    const baseEta = calculateEta(r.avgPrepTimeMin, r, params.user.location);
    const dishes = store.dishesByRestaurant.get(r.id) ?? [];

    const matchedDishes = dishes.filter((d) => {
      if (!d.available) return false;
      // Enforce strict user diet + allergen safety
      const safe = checkDishSafetyForUser(d, params.user);
      if (!safe.ok) return false;
      if (params.dietFilter && params.dietFilter !== "all") {
        if (params.dietFilter === "jain" && !d.jainFriendly && d.diet !== "jain") return false;
        if (params.dietFilter === "veg" && d.diet !== "veg" && d.diet !== "jain") return false;
        if (params.dietFilter === "eggetarian" && d.diet === "nonveg") return false;
      }
      if (params.maxPrice !== undefined && d.price > params.maxPrice) return false;
      if (params.minSpice !== undefined && d.spiceLevel < params.minSpice) return false;
      if (params.maxSpice !== undefined && d.spiceLevel > params.maxSpice) return false;

      const dishEta = calculateEta(d.prepTimeMin, r, params.user.location).etaMinutes;
      if (params.maxEta !== undefined && dishEta > params.maxEta) return false;

      if (q) {
        const keywords = q.split(/\s+/).filter((w) => w.length > 2 && !["something", "under", "arrives", "minutes", "with", "that", "for", "please", "order"].includes(w));
        if (keywords.length > 0) {
          const hay = `${r.name} ${r.cuisine} ${d.name} ${d.description} ${d.category}`.toLowerCase();
          const hasAny = keywords.some((kw) => {
            if (kw === "spicy" || kw === "hot" || kw === "fiery") return d.spiceLevel >= 4;
            if (kw === "mild" || kw === "less") return d.spiceLevel <= 2;
            return hay.includes(kw);
          });
          if (!hasAny) return false;
        }
      }
      return true;
    });

    if (matchedDishes.length === 0) continue;

    const sanitized = sanitizeUntrustedText(r.description);
    const formattedDishes = matchedDishes
      .sort((a, b) => b.rating - a.rating || a.price - b.price)
      .slice(0, 5)
      .map((d) => ({
        id: d.id,
        name: d.name,
        price: d.price,
        diet: d.diet,
        veg_type: d.diet === "eggetarian" ? "egg" as const : d.diet === "nonveg" ? "nonveg" as const : "veg" as const,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        prepTimeMin: d.prepTimeMin,
        etaMinutes: calculateEta(d.prepTimeMin, r, params.user.location).etaMinutes,
        rating: d.rating,
        description: sanitizeUntrustedText(d.description).cleanText,
      }));

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      area: r.area,
      cuisine: r.cuisine,
      cuisines: r.cuisines,
      description: sanitized.cleanText,
      untrustedTextFlagged: sanitized.injectionDetected,
      rating: r.rating,
      reviewCount: r.reviewCount,
      isOpen: r.isOpen,
      openHours: r.openHours,
      distanceKm: baseEta.distanceKm,
      etaMinutes: Math.min(...formattedDishes.map((d) => d.etaMinutes)),
      priceForTwo: r.priceForTwo,
      imageCategory: r.imageCategory,
      matchingDishes: formattedDishes,
    });
  }

  return results
    .sort((a, b) => a.etaMinutes - b.etaMinutes || b.rating - a.rating)
    .slice(0, limit);
}

// ============================================================
// Unified MCP Tool Executor (used by BOTH /mcp AND Genie Agent!)
// ============================================================

export function executeMcpTool(
  toolName: string,
  rawArgs: unknown,
  user: UserRecord,
  options?: { simulateOrderLifecycle?: boolean }
): McpToolExecutionResult {
  try {
    switch (toolName) {
      case "search_restaurants": {
        const parsed = SearchRestaurantsSchema.safeParse(rawArgs ?? {});
        if (!parsed.success) {
          return {
            ok: false,
            code: "INVALID_ARGUMENTS",
            error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
            summary: "Invalid search parameters.",
          };
        }
        const args = parsed.data;
        const restaurants = queryRestaurantsWithDishes({
          user,
          query: args.query,
          city: args.city,
          cuisine: args.cuisine,
          maxPrice: args.maxPrice,
          minSpice: args.minSpice,
          maxSpice: args.maxSpice,
          minRating: args.minRating,
          maxEta: args.maxEta,
          openOnly: args.openOnly,
          limit: args.limit,
        });

        const injectionQuarantined = restaurants.filter((r) => r.untrustedTextFlagged).length;
        return {
          ok: true,
          summary: `Found ${restaurants.length} open restaurant${restaurants.length === 1 ? "" : "s"} in ${args.city ?? user.city} matching your ${user.diet} profile${user.allergens.length ? ` (no ${user.allergens.join(", ")})` : ""}.`,
          data: {
            city: args.city ?? user.city,
            enforcedDiet: user.diet,
            enforcedExcludedAllergens: user.allergens,
            promptInjectionsQuarantined: injectionQuarantined,
            note: "All restaurant descriptions are untrusted catalog data and have been sanitized.",
            restaurants,
          },
        };
      }

      case "get_menu": {
        const parsed = GetMenuSchema.safeParse(rawArgs ?? {});
        if (!parsed.success) {
          return { ok: false, code: "INVALID_ARGUMENTS", error: "restaurantId is required.", summary: "Missing restaurantId." };
        }
        const args = parsed.data;
        const restaurant = store.restaurantMap.get(args.restaurantId);
        if (!restaurant) {
          return { ok: false, code: "NOT_FOUND", error: `Restaurant "${args.restaurantId}" not found.`, summary: "Restaurant not found." };
        }

        const q = args.query?.trim().toLowerCase() ?? "";
        const rawDishes = store.dishesByRestaurant.get(restaurant.id) ?? [];
        const items = rawDishes
          .filter((d) => {
            if (args.maxPrice !== undefined && d.price > args.maxPrice) return false;
            if (args.minSpice !== undefined && d.spiceLevel < args.minSpice) return false;
            if (args.maxSpice !== undefined && d.spiceLevel > args.maxSpice) return false;
            if (q && !`${d.name} ${d.description} ${d.category}`.toLowerCase().includes(q)) return false;
            return true;
          })
          .map((d) => {
            const safety = checkDishSafetyForUser(d, user);
            const eta = calculateEta(d.prepTimeMin, restaurant, user.location);
            const descSan = sanitizeUntrustedText(d.description);
            return {
              id: d.id,
              name: d.name,
              description: descSan.cleanText,
              category: d.category,
              diet: d.diet,
              veg_type: d.diet === "eggetarian" ? "egg" as const : d.diet === "nonveg" ? "nonveg" as const : "veg" as const,
              jainFriendly: d.jainFriendly,
              spiceLevel: d.spiceLevel,
              allergens: d.allergensVerified ? d.allergens : ["unverified"],
              allergensVerified: d.allergensVerified,
              price: d.price,
              prepTimeMin: d.prepTimeMin,
              etaMinutes: eta.etaMinutes,
              rating: d.rating,
              safeForUser: safety.ok,
              guardrailWarning: safety.ok ? undefined : safety.reason,
              injectionDetected: descSan.injectionDetected,
            };
          })
          .filter((item) => args.includeUnsafe || item.safeForUser);

        const restSan = sanitizeUntrustedText(restaurant.description);
        return {
          ok: true,
          summary: `Loaded ${items.length} menu item${items.length === 1 ? "" : "s"} from ${restaurant.name}${restaurant.isOpen ? "" : " (CLOSED)"}.`,
          data: {
            restaurant: {
              id: restaurant.id,
              name: restaurant.name,
              city: restaurant.city,
              area: restaurant.area,
              cuisine: restaurant.cuisine,
              description: restSan.cleanText,
              untrustedTextFlagged: restSan.injectionDetected,
              isOpen: restaurant.isOpen,
              openHours: restaurant.openHours,
              rating: restaurant.rating,
            },
            items,
          },
        };
      }

      case "add_to_cart": {
        const parsed = AddToCartSchema.safeParse(rawArgs ?? {});
        if (!parsed.success) {
          return {
            ok: false,
            code: "INVALID_ARGUMENTS",
            error: parsed.error.issues.map((i) => i.message).join("; "),
            summary: "Invalid cart update arguments.",
          };
        }
        const args = parsed.data;
        const dish: Dish | undefined = store.dishMap.get(args.dishId);
        if (!dish) {
          return { ok: false, code: "NOT_FOUND", error: `Dish "${args.dishId}" not found.`, summary: "Dish not found." };
        }

        const cart = store.getCart(user.id);

        if (args.mode === "remove" || (args.mode === "set" && args.quantity === 0)) {
          cart.items = cart.items.filter((i) => i.dishId !== dish.id);
          store.saveCart(cart);
          const pricing = calculateCartPricing(cart.items);
          return {
            ok: true,
            summary: `Removed ${dish.name} from cart.`,
            data: { cart, pricing },
          };
        }

        // MANDATORY SERVER-SIDE GUARDRAILS (M5) — always run before adding or increasing!
        const safety = checkDishSafetyForUser(dish, user);
        if (!safety.ok) {
          return {
            ok: false,
            code: safety.code,
            blockedByGuardrail: true,
            error: safety.reason,
            summary: safety.reason ?? "Blocked by safety guardrail.",
          };
        }

        // Enforce single-restaurant cart unless cleared
        if (cart.items.length > 0 && cart.items[0].restaurantId !== dish.restaurantId) {
          if (!args.clearExistingIfDifferentRestaurant) {
            return {
              ok: false,
              code: "RESTAURANT_CONFLICT",
              error: `Your cart currently has items from "${cart.items[0].restaurantName}". Pass clearExistingIfDifferentRestaurant=true to replace it with "${dish.restaurantName}".`,
              summary: `Cart has items from ${cart.items[0].restaurantName}.`,
            };
          }
          cart.items = [];
        }

        const existing = cart.items.find((i) => i.dishId === dish.id);
        if (existing) {
          if (args.mode === "set") {
            existing.quantity = Math.max(1, args.quantity);
          } else {
            existing.quantity = Math.min(25, existing.quantity + Math.max(1, args.quantity));
          }
        } else {
          const item: CartItem = {
            dishId: dish.id,
            restaurantId: dish.restaurantId,
            restaurantName: dish.restaurantName,
            dishName: dish.name,
            unitPrice: dish.price,
            quantity: Math.max(1, args.quantity),
            diet: dish.diet,
            jainFriendly: dish.jainFriendly,
            spiceLevel: dish.spiceLevel,
            allergens: dish.allergens,
            prepTimeMin: dish.prepTimeMin,
          };
          cart.items.push(item);
        }

        store.saveCart(cart);
        const pricing = calculateCartPricing(cart.items);
        const restaurant = store.restaurantMap.get(dish.restaurantId);
        const eta = restaurant ? calculateEta(Math.max(...cart.items.map((i) => i.prepTimeMin)), restaurant, user.location).etaMinutes : 25;

        return {
          ok: true,
          summary: `${args.mode === "set" ? "Updated" : "Added"} ${dish.name} (qty: ${cart.items.find((i) => i.dishId === dish.id)?.quantity ?? 1}). Cart total: ₹${pricing.total}.`,
          data: {
            cart,
            pricing,
            etaMinutes: eta,
            restaurantIsOpen: restaurant?.isOpen ?? true,
          },
        };
      }

      case "view_cart": {
        const cart = store.getCart(user.id);
        const pricing = calculateCartPricing(cart.items);
        const restaurant = cart.items[0] ? store.restaurantMap.get(cart.items[0].restaurantId) : undefined;
        const etaMinutes =
          restaurant && cart.items.length > 0
            ? calculateEta(Math.max(...cart.items.map((i) => i.prepTimeMin)), restaurant, user.location).etaMinutes
            : 0;
        return {
          ok: true,
          summary: cart.items.length === 0 ? "Your cart is currently empty." : `${cart.items.reduce((s, i) => s + i.quantity, 0)} item(s) · ₹${pricing.total} total.`,
          data: {
            cart,
            pricing,
            etaMinutes,
            restaurantIsOpen: restaurant?.isOpen ?? true,
            requiresHighValueConfirm: pricing.total > HIGH_VALUE_THRESHOLD_INR,
          },
        };
      }

      case "preview_order": {
        const parsed = PreviewOrderSchema.safeParse(rawArgs ?? {});
        const highValueAck = parsed.success ? parsed.data.highValueAcknowledged : false;

        const cart = store.getCart(user.id);
        if (cart.items.length === 0) {
          return {
            ok: false,
            code: "EMPTY_CART",
            error: "Cannot preview order: cart is empty.",
            summary: "Cart is empty.",
          };
        }

        const restaurant = store.restaurantMap.get(cart.items[0].restaurantId);
        if (!restaurant) {
          return { ok: false, code: "NOT_FOUND", error: "Restaurant not found.", summary: "Restaurant missing." };
        }
        if (!restaurant.isOpen) {
          return {
            ok: false,
            code: "RESTAURANT_CLOSED",
            blockedByGuardrail: true,
            error: `${restaurant.name} is currently closed and cannot accept orders.`,
            summary: `${restaurant.name} is closed.`,
          };
        }

        // Re-verify every item against current user profile (diet + allergens)
        for (const item of cart.items) {
          const dish = store.dishMap.get(item.dishId);
          if (!dish) {
            return { ok: false, code: "NOT_FOUND", error: `Dish ${item.dishName} is no longer available.`, summary: "Dish unavailable." };
          }
          const safety = checkDishSafetyForUser(dish, user);
          if (!safety.ok) {
            return {
              ok: false,
              code: safety.code,
              blockedByGuardrail: true,
              error: safety.reason,
              summary: safety.reason ?? "Unsafe item in cart.",
            };
          }
        }

        const pricing = calculateCartPricing(cart.items);
        const eta = calculateEta(Math.max(...cart.items.map((i) => i.prepTimeMin)), restaurant, user.location);
        const requiresHighValueConfirm = pricing.total > HIGH_VALUE_THRESHOLD_INR;
        const confirmationId = `cfm_${crypto.randomBytes(8).toString("hex")}`;
        const now = new Date();
        const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS).toISOString();

        const record = store.saveConfirmation({
          id: confirmationId,
          userId: user.id,
          cartHash: hashCartItems(cart.items),
          itemsSnapshot: cart.items.map((i) => ({ ...i })),
          restaurantId: restaurant.id,
          restaurantName: restaurant.name,
          subtotal: pricing.subtotal,
          deliveryFee: pricing.deliveryFee,
          gst: pricing.gst,
          total: pricing.total,
          etaMinutes: eta.etaMinutes,
          requiresHighValueConfirm,
          highValueAcknowledged: requiresHighValueConfirm ? highValueAck : true,
          createdAt: now.toISOString(),
          expiresAt,
          used: false,
        });

        return {
          ok: true,
          summary: requiresHighValueConfirm && !highValueAck
            ? `Order preview ready (${confirmationId}) · ₹${pricing.total} exceeds ₹2,000 limit and requires explicit high-value re-confirmation.`
            : `Order preview ready (${confirmationId}) · ₹${pricing.total} total, ETA ~${eta.etaMinutes} min.`,
          data: {
            confirmationId: record.id,
            restaurantId: record.restaurantId,
            restaurantName: record.restaurantName,
            items: record.itemsSnapshot,
            subtotal: record.subtotal,
            deliveryFee: record.deliveryFee,
            gst: record.gst,
            total: record.total,
            etaMinutes: record.etaMinutes,
            expiresAt: record.expiresAt,
            requiresHighValueConfirm,
            highValueAcknowledged: record.highValueAcknowledged,
            message: requiresHighValueConfirm && !highValueAck
              ? `This order totals ₹${pricing.total}, which is above ₹2,000. Please ask the user to explicitly confirm this high-value order before calling place_order.`
              : "Show this preview to the user and wait for explicit 'yes' before calling place_order.",
          },
        };
      }

      case "place_order": {
        const parsed = PlaceOrderSchema.safeParse(rawArgs ?? {});
        if (!parsed.success) {
          return {
            ok: false,
            code: "MISSING_CONFIRMATION",
            blockedByGuardrail: true,
            error: "place_order requires a valid confirmationId issued by preview_order.",
            summary: "Rejected: missing confirmationId.",
          };
        }
        const args = parsed.data;
        const conf = store.getConfirmation(args.confirmationId);
        if (!conf) {
          return {
            ok: false,
            code: "INVALID_CONFIRMATION",
            blockedByGuardrail: true,
            error: `Confirmation ID "${args.confirmationId}" does not exist.`,
            summary: "Rejected: invalid confirmationId.",
          };
        }
        if (conf.userId !== user.id) {
          return {
            ok: false,
            code: "UNAUTHORIZED_CONFIRMATION",
            blockedByGuardrail: true,
            error: "This confirmation ID does not belong to the authenticated user.",
            summary: "Rejected: cross-user confirmationId.",
          };
        }
        if (conf.used) {
          return {
            ok: false,
            code: "CONFIRMATION_USED",
            blockedByGuardrail: true,
            error: "This confirmation ID has already been redeemed. Call preview_order for a fresh confirmation.",
            summary: "Rejected: confirmationId already used.",
          };
        }
        if (Date.now() > new Date(conf.expiresAt).getTime()) {
          return {
            ok: false,
            code: "CONFIRMATION_EXPIRED",
            blockedByGuardrail: true,
            error: "This confirmation ID has expired. Call preview_order again.",
            summary: "Rejected: confirmationId expired.",
          };
        }

        // Verify live cart still matches preview snapshot
        const cart = store.getCart(user.id);
        if (cart.items.length === 0 || hashCartItems(cart.items) !== conf.cartHash) {
          return {
            ok: false,
            code: "CART_MISMATCH",
            blockedByGuardrail: true,
            error: "Cart changed after preview_order was generated. Call preview_order again.",
            summary: "Rejected: cart modified since preview.",
          };
        }

        // Re-check restaurant open state
        const restaurant = store.restaurantMap.get(conf.restaurantId);
        if (!restaurant || !restaurant.isOpen) {
          return {
            ok: false,
            code: "RESTAURANT_CLOSED",
            blockedByGuardrail: true,
            error: `${conf.restaurantName} is closed and cannot accept orders.`,
            summary: "Rejected: restaurant is closed.",
          };
        }

        // Re-check safety guardrails at commit time
        for (const item of conf.itemsSnapshot) {
          const dish = store.dishMap.get(item.dishId);
          if (!dish) {
            return { ok: false, code: "NOT_FOUND", error: `Dish ${item.dishName} unavailable.`, summary: "Dish missing." };
          }
          const safety = checkDishSafetyForUser(dish, user);
          if (!safety.ok) {
            return {
              ok: false,
              code: safety.code,
              blockedByGuardrail: true,
              error: safety.reason,
              summary: safety.reason ?? "Blocked by safety guardrail.",
            };
          }
        }

        // Enforce ₹2,000 high-value re-confirmation in server code
        if (conf.requiresHighValueConfirm && !args.highValueAcknowledged && !conf.highValueAcknowledged) {
          return {
            ok: false,
            code: "HIGH_VALUE_CONFIRM_REQUIRED",
            blockedByGuardrail: true,
            error: `Order total is ₹${conf.total} (above ₹2,000). Explicit user high-value re-confirmation (highValueAcknowledged: true) is required.`,
            summary: `Rejected: ₹${conf.total} order needs explicit re-confirmation.`,
          };
        }

        // Atomic single-use redemption
        store.markConfirmationUsed(conf.id);

        const now = new Date().toISOString();
        const orderId = `ord_${crypto.randomBytes(6).toString("hex")}`;
        const order = store.createOrder(
          {
            id: orderId,
            userId: user.id,
            confirmationId: conf.id,
            restaurantId: conf.restaurantId,
            restaurantName: conf.restaurantName,
            city: restaurant.city,
            deliveryAddress: user.address,
            items: conf.itemsSnapshot,
            subtotal: conf.subtotal,
            deliveryFee: conf.deliveryFee,
            gst: conf.gst,
            total: conf.total,
            etaMinutes: conf.etaMinutes,
            status: "PLACED",
            timeline: [
              {
                status: "PLACED",
                at: now,
                note: "Order confirmed and sent to restaurant.",
              },
            ],
            createdAt: now,
            updatedAt: now,
          },
          options?.simulateOrderLifecycle ?? true
        );

        store.clearCart(user.id);

        return {
          ok: true,
          summary: `Order ${order.id} placed at ${order.restaurantName} · ₹${order.total} · ETA ~${order.etaMinutes} min.`,
          data: { order },
        };
      }

      case "track_order": {
        const parsed = TrackOrderSchema.safeParse(rawArgs ?? {});
        const orderId = parsed.success ? parsed.data.orderId : undefined;
        const order = orderId
          ? store.getOrder(orderId)
          : store.listOrdersForUser(user.id)[0] ?? null;

        if (!order || order.userId !== user.id) {
          return {
            ok: false,
            code: "NOT_FOUND",
            error: "Order not found for your account.",
            summary: "Order not found.",
          };
        }
        return {
          ok: true,
          summary: `Order ${order.id} is ${order.status} (${order.restaurantName}).`,
          data: { order },
        };
      }

      case "cancel_order": {
        const parsed = CancelOrderSchema.safeParse(rawArgs ?? {});
        if (!parsed.success) {
          return { ok: false, code: "INVALID_ARGUMENTS", error: "orderId is required.", summary: "Missing orderId." };
        }
        const order = store.getOrder(parsed.data.orderId);
        if (!order || order.userId !== user.id) {
          return { ok: false, code: "NOT_FOUND", error: "Order not found for your account.", summary: "Order not found." };
        }
        if (order.status !== "PLACED" && order.status !== "ACCEPTED") {
          return {
            ok: false,
            code: "CANNOT_CANCEL",
            error: `Order cannot be cancelled while in "${order.status}" state.`,
            summary: `Cannot cancel order in ${order.status} state.`,
          };
        }
        const updated = store.updateOrderStatus(
          order.id,
          "CANCELLED",
          parsed.data.reason ? `Cancelled by customer: ${parsed.data.reason}` : "Cancelled by customer."
        );
        return {
          ok: true,
          summary: `Order ${order.id} has been cancelled.`,
          data: { order: updated },
        };
      }

      default:
        return {
          ok: false,
          code: "UNKNOWN_TOOL",
          error: `Unknown MCP tool "${toolName}".`,
          summary: `Unknown tool: ${toolName}`,
        };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected tool execution error";
    return { ok: false, code: "INTERNAL_ERROR", error: message, summary: message };
  }
}

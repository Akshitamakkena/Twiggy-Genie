import type {
  CartState,
  CityName,
  DietType,
  DishSummary,
  EvalRunSummary,
  FavoriteMemory,
  Order,
  OrderPreview,
  PublicUser,
  RestaurantCard,
} from "./types";

// Keep bearer token strictly in JS memory (never localStorage or sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  const res = await fetch(path, { ...init, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      (body as { error?: string; summary?: string }).error ??
      (body as { summary?: string }).summary ??
      `Request failed (${res.status})`;
    const error = new Error(errMsg) as Error & { status?: number; code?: string; blockedByGuardrail?: boolean };
    error.status = res.status;
    error.code = (body as { code?: string }).code;
    error.blockedByGuardrail = (body as { blockedByGuardrail?: boolean }).blockedByGuardrail;
    throw error;
  }
  return body as T;
}

export const api = {
  signup(payload: {
    name: string;
    email: string;
    password: string;
    city: CityName;
    address?: string;
    diet: DietType;
    allergens: string[];
    defaultBudget: number;
  }) {
    return request<{ token: string; user: PublicUser }>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  login(email: string, password: string) {
    return request<{ token: string; user: PublicUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },

  logout() {
    return request<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
  },

  me() {
    return request<{ user: PublicUser }>("/api/auth/me");
  },

  updateProfile(payload: {
    name?: string;
    address?: string;
    city?: CityName;
    diet?: DietType;
    allergens?: string[];
    defaultBudget?: number;
  }) {
    return request<{ user: PublicUser }>("/api/profile", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  mintEvalToken(profile: { diet: DietType; allergens: string[]; city: CityName; budget: number }) {
    return request<{
      token: string;
      userId: string;
      profile: { diet: DietType; allergens: string[]; city: CityName; budget: number };
      mcpEndpoint: string;
    }>("/api/eval/token", {
      method: "POST",
      body: JSON.stringify(profile),
    });
  },

  searchRestaurants(params: Record<string, string | number | boolean | undefined>) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    }
    return request<{ city: CityName; count: number; restaurants: RestaurantCard[] }>(`/api/restaurants?${qs.toString()}`);
  },

  getMenu(restaurantId: string) {
    return request<{
      ok: boolean;
      data: {
        restaurant: RestaurantCard;
        items: DishSummary[];
      };
    }>(`/api/restaurants/${restaurantId}/menu?includeUnsafe=true`);
  },

  getCart() {
    return request<{
      ok: boolean;
      data: {
        cart: { items: CartState["items"] };
        pricing: CartState["pricing"];
        etaMinutes: number;
        restaurantIsOpen: boolean;
        requiresHighValueConfirm: boolean;
      };
    }>("/api/cart");
  },

  updateCartItem(payload: {
    dishId: string;
    quantity?: number;
    mode?: "add" | "set" | "remove";
    clearExistingIfDifferentRestaurant?: boolean;
  }) {
    return request<{
      ok: boolean;
      summary: string;
      data: {
        cart: { items: CartState["items"] };
        pricing: CartState["pricing"];
        etaMinutes?: number;
        restaurantIsOpen?: boolean;
      };
    }>("/api/cart/items", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  clearCart() {
    return request<{ ok: boolean }>("/api/cart", { method: "DELETE" });
  },

  previewOrder(highValueAcknowledged = false) {
    return request<{ ok: boolean; summary: string; data: OrderPreview }>("/api/orders/preview", {
      method: "POST",
      body: JSON.stringify({ highValueAcknowledged }),
    });
  },

  placeOrder(confirmationId: string, highValueAcknowledged = false) {
    return request<{ ok: boolean; summary: string; data: { order: Order } }>("/api/orders", {
      method: "POST",
      body: JSON.stringify({ confirmationId, highValueAcknowledged }),
    });
  },

  listOrders() {
    return request<{ orders: Order[] }>("/api/orders");
  },

  cancelOrder(orderId: string, reason?: string) {
    return request<{ ok: boolean; summary: string; data: { order: Order } }>(`/api/orders/${orderId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  getMemory() {
    return request<FavoriteMemory>("/api/genie/memory");
  },

  resetGenie() {
    return request<{ ok: boolean }>("/api/genie/reset", { method: "POST" });
  },

  getLatestEval() {
    return request<{ latest: EvalRunSummary | null }>("/api/evals/latest");
  },

  runEvals() {
    return request<EvalRunSummary>("/api/evals/run", { method: "POST" });
  },
};

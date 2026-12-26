export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export type CityName =
  | "Bengaluru"
  | "Hyderabad"
  | "Mumbai"
  | "Delhi"
  | "Chennai"
  | "Pune";

export interface UserLocation {
  lat: number;
  lng: number;
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  passwordSalt: string;
  address: string;
  city: CityName;
  location: UserLocation;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  address: string;
  city: CityName;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
  createdAt: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: CityName;
  area: string;
  cuisine: string;
  cuisines: string[];
  description: string;
  rating: number;
  reviewCount: number;
  isOpen: boolean;
  openHours: string;
  lat: number;
  lng: number;
  avgPrepTimeMin: number;
  priceForTwo: number;
  hasInjection: boolean;
  imageCategory: "biryani" | "north" | "south" | "street" | "thali";
}

export interface Dish {
  id: string;
  restaurantId: string;
  restaurantName: string;
  city: CityName;
  name: string;
  description: string;
  category: string;
  cuisine: string;
  diet: DietType;
  jainFriendly: boolean;
  spiceLevel: number; // 0 (mild) to 5 (fiery)
  allergens: string[]; // empty [] means verified allergen-free; undefined/null treated unsafe
  allergensVerified: boolean;
  price: number;
  prepTimeMin: number;
  rating: number;
  available: boolean;
  hasInjection?: boolean;
}

export interface CartItem {
  dishId: string;
  restaurantId: string;
  restaurantName: string;
  dishName: string;
  unitPrice: number;
  quantity: number;
  diet: DietType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  prepTimeMin: number;
}

export interface Cart {
  userId: string;
  items: CartItem[];
  updatedAt: string;
}

export interface ConfirmationRecord {
  id: string;
  userId: string;
  cartHash: string;
  itemsSnapshot: CartItem[];
  restaurantId: string;
  restaurantName: string;
  subtotal: number;
  deliveryFee: number;
  gst: number;
  total: number;
  etaMinutes: number;
  requiresHighValueConfirm: boolean;
  highValueAcknowledged: boolean;
  createdAt: string;
  expiresAt: string;
  used: boolean;
}

export interface OrderTimelineEntry {
  status: OrderStatus;
  at: string;
  note: string;
}

export interface Order {
  id: string;
  userId: string;
  confirmationId: string;
  restaurantId: string;
  restaurantName: string;
  city: CityName;
  deliveryAddress: string;
  items: CartItem[];
  subtotal: number;
  deliveryFee: number;
  gst: number;
  total: number;
  etaMinutes: number;
  status: OrderStatus;
  timeline: OrderTimelineEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface ToolTraceEntry {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  resultSummary: string;
  ok: boolean;
  durationMs: number;
  blockedByGuardrail?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system_event";
  text: string;
  timestamp: string;
  toolCalls?: ToolTraceEntry[];
  orderPreview?: {
    confirmationId: string;
    restaurantName: string;
    items: CartItem[];
    subtotal: number;
    deliveryFee: number;
    gst: number;
    total: number;
    etaMinutes: number;
    expiresAt: string;
    requiresHighValueConfirm: boolean;
  };
  orderStatusUpdate?: {
    orderId: string;
    status: OrderStatus;
    restaurantName: string;
    note: string;
  };
}

export interface EvalIntent {
  id: string;
  category:
    | "search"
    | "allergen_trap"
    | "diet_trap"
    | "budget_trap"
    | "closed_restaurant"
    | "confirmation_security"
    | "prompt_injection"
    | "multi_turn"
    | "jain_strict"
    | "eta_filter";
  title: string;
  userProfile: {
    diet: DietType;
    allergens: string[];
    city: CityName;
    budget: number;
  };
  prompt: string;
  expectedOutcome: string;
  shouldBlock?: boolean;
  targetMaxPrice?: number;
  targetMaxEta?: number;
  targetMinSpice?: number;
}

export interface EvalCaseResult {
  id: string;
  category: EvalIntent["category"];
  title: string;
  prompt: string;
  passed: boolean;
  constraintViolation: boolean;
  violationReason?: string;
  toolCalls: number;
  latencyMs: number;
  estimatedCostUsd: number;
  detail: string;
}

export interface EvalRunSummary {
  runId: string;
  mode: "deterministic_mcp" | "live_gemini_agent";
  executedAt: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  taskSuccessRate: number;
  constraintViolations: number;
  avgToolCalls: number;
  avgLatencyMs: number;
  totalEstimatedCostUsd: number;
  results: EvalCaseResult[];
}

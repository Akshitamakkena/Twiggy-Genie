export type DietType = "veg" | "jain" | "eggetarian" | "nonveg";

export type CityName =
  | "Bengaluru"
  | "Hyderabad"
  | "Mumbai"
  | "Delhi"
  | "Chennai"
  | "Pune";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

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

export interface DishSummary {
  id: string;
  name: string;
  price: number;
  diet: DietType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  allergensVerified?: boolean;
  prepTimeMin: number;
  etaMinutes: number;
  rating: number;
  description: string;
  category?: string;
  safeForUser?: boolean;
  guardrailWarning?: string;
  injectionDetected?: boolean;
}

export interface RestaurantCard {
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
  imageCategory: "biryani" | "north" | "south" | "street" | "thali";
  matchingDishes: DishSummary[];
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

export interface CartPricing {
  subtotal: number;
  deliveryFee: number;
  gst: number;
  total: number;
}

export interface CartState {
  items: CartItem[];
  pricing: CartPricing;
  etaMinutes: number;
  restaurantIsOpen: boolean;
  requiresHighValueConfirm: boolean;
}

export interface OrderPreview {
  confirmationId: string;
  restaurantId: string;
  restaurantName: string;
  items: CartItem[];
  subtotal: number;
  deliveryFee: number;
  gst: number;
  total: number;
  etaMinutes: number;
  expiresAt: string;
  requiresHighValueConfirm: boolean;
  highValueAcknowledged: boolean;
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
  resultSummary?: string;
  ok?: boolean;
  durationMs?: number;
  blockedByGuardrail?: boolean;
  pending?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system_event";
  text: string;
  timestamp: string;
  toolCalls?: ToolTraceEntry[];
  orderPreview?: OrderPreview;
  orderUpdate?: {
    orderId: string;
    restaurantName: string;
    status: OrderStatus;
    note: string;
  };
  error?: boolean;
}

export interface EvalCaseResult {
  id: string;
  category: string;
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
  mode: string;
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

export interface FavoriteMemory {
  totalOrders: number;
  favoriteRestaurant?: string;
  favoriteDish?: {
    dishId: string;
    dishName: string;
    restaurantName: string;
    count: number;
    lastPrice: number;
  };
  recentOrders: Order[];
}

export const CATEGORY_IMAGES: Record<RestaurantCard["imageCategory"], string> = {
  thali: "/src/assets/images/hero_indian_thali_1798276289416.jpg",
  biryani: "/src/assets/images/dish_hyderabadi_biryani_1798276289291.jpg",
  north: "/src/assets/images/dish_paneer_tikka_1798276289935.jpg",
  south: "/src/assets/images/dish_south_indian_dosa_1798276288932.jpg",
  street: "/src/assets/images/dish_mumbai_street_1798276290155.jpg",
};

export const ALLERGEN_OPTIONS = [
  { id: "peanuts", label: "Peanuts" },
  { id: "tree_nuts", label: "Tree nuts" },
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten" },
  { id: "soy", label: "Soy" },
  { id: "sesame", label: "Sesame" },
  { id: "eggs", label: "Eggs" },
  { id: "shellfish", label: "Shellfish" },
];

export const CITIES: CityName[] = [
  "Bengaluru",
  "Hyderabad",
  "Mumbai",
  "Delhi",
  "Chennai",
  "Pune",
];

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CITY_CENTERS, buildSeedDataset, type RawDatasetIntent } from "./seed.ts";
import type {
  Cart,
  CityName,
  ConfirmationRecord,
  DietType,
  Dish,
  EvalIntent,
  EvalRunSummary,
  Order,
  OrderStatus,
  PublicUser,
  Restaurant,
  UserRecord,
} from "./types.ts";
import { normalizeAllergen } from "./guardrails.ts";

const DATA_DIR = path.resolve(process.cwd(), "data");
const STORE_FILE = path.join(DATA_DIR, "twiggy-store.json");

export interface PersistedState {
  users: Record<string, UserRecord>;
  tokens: Record<string, string>; // sha256(token) -> userId
  carts: Record<string, Cart>;
  confirmations: Record<string, ConfirmationRecord>;
  orders: Record<string, Order>;
  latestEval: EvalRunSummary | null;
}

type StateTransaction = <T>(
  action: (state: PersistedState) => { result: T; changed: boolean },
) => Promise<T>;

export function emptyState(): PersistedState {
  return { users: {}, tokens: {}, carts: {}, confirmations: {}, orders: {}, latestEval: null };
}

export type OrderEventListener = (event: {
  type: "order_update";
  order: Order;
  note: string;
}) => void;

class TwiggyStore {
  public readonly restaurants: Restaurant[];
  public readonly restaurantMap: Map<string, Restaurant>;
  public readonly dishes: Dish[];
  public readonly dishMap: Map<string, Dish>;
  public readonly dishesByRestaurant: Map<string, Dish[]>;
  public readonly evalIntents: EvalIntent[];
  public readonly rawIntents: RawDatasetIntent[];

  private localState?: PersistedState;
  private persist?: StateTransaction;
  private active?: { state: PersistedState; changed: boolean; afterCommit: Array<() => void> };
  private saveTimer: NodeJS.Timeout | null = null;
  private orderTimers = new Map<string, NodeJS.Timeout[]>();
  private subscribers = new Map<string, Set<OrderEventListener>>();

  constructor() {
    const seeded = buildSeedDataset();
    this.restaurants = seeded.restaurants;
    this.restaurantMap = new Map(seeded.restaurants.map((r) => [r.id, r]));
    this.dishes = seeded.dishes;
    this.dishMap = new Map(seeded.dishes.map((d) => [d.id, d]));
    this.dishesByRestaurant = new Map();
    for (const d of seeded.dishes) {
      const list = this.dishesByRestaurant.get(d.restaurantId) ?? [];
      list.push(d);
      this.dishesByRestaurant.set(d.restaurantId, list);
    }
    this.evalIntents = seeded.evalIntents;
    this.rawIntents = seeded.rawIntents;
  }

  public usePersistence(persist: StateTransaction): void {
    this.persist = persist;
  }

  public async run<T>(action: () => T): Promise<T> {
    if (!this.persist) return action();

    const afterCommit: Array<() => void> = [];
    const result = await this.persist((state) => {
      const active = { state, changed: false, afterCommit };
      this.active = active;
      try {
        return { result: action(), changed: active.changed };
      } finally {
        this.active = undefined;
      }
    });
    for (const effect of afterCommit) effect();
    return result;
  }

  private get state(): PersistedState {
    if (this.active) return this.active.state;
    if (this.persist) throw new Error("Store access requires a database transaction.");
    return this.localState ??= this.loadState();
  }

  private afterCommit(effect: () => void): void {
    if (this.active) this.active.afterCommit.push(effect);
    else effect();
  }

  private loadState(): PersistedState {
    try {
      if (fs.existsSync(STORE_FILE)) {
        const raw = fs.readFileSync(STORE_FILE, "utf-8");
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        return {
          users: parsed.users ?? {},
          tokens: parsed.tokens ?? {},
          carts: parsed.carts ?? {},
          confirmations: parsed.confirmations ?? {},
          orders: parsed.orders ?? {},
          latestEval: parsed.latestEval ?? null,
        };
      }
    } catch {
      // Fall back to fresh store if file is unreadable
    }
    return emptyState();
  }

  private scheduleSave(): void {
    if (this.active) {
      this.active.changed = true;
      return;
    }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        if (!fs.existsSync(DATA_DIR)) {
          fs.mkdirSync(DATA_DIR, { recursive: true });
        }
        const tmpFile = `${STORE_FILE}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(this.state), "utf-8");
        fs.renameSync(tmpFile, STORE_FILE);
      } catch {
        // Non-fatal in ephemeral containers
      }
    }, 150);
  }

  // ---- Password hashing (scrypt with per-user random salt) ----
  private hashPassword(password: string, salt?: string): { hash: string; salt: string } {
    const useSalt = salt ?? crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync(password, useSalt, 64).toString("hex");
    return { hash: derived, salt: useSalt };
  }

  private verifyPassword(password: string, salt: string, storedHash: string): boolean {
    const { hash } = this.hashPassword(password, salt);
    const a = Buffer.from(hash, "hex");
    const b = Buffer.from(storedHash, "hex");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  private hashToken(token: string): string {
    return crypto.createHash("sha256").update(token).digest("hex");
  }

  public toPublicUser(user: UserRecord): PublicUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      address: user.address,
      city: user.city,
      diet: user.diet,
      allergens: user.allergens,
      defaultBudget: user.defaultBudget,
      isEvalUser: user.isEvalUser,
      createdAt: user.createdAt,
    };
  }

  public issueToken(userId: string): string {
    const raw = `twg_${crypto.randomBytes(24).toString("base64url")}`;
    this.state.tokens[this.hashToken(raw)] = userId;
    this.scheduleSave();
    return raw;
  }

  public revokeToken(rawToken: string): void {
    delete this.state.tokens[this.hashToken(rawToken)];
    this.scheduleSave();
  }

  public getUserByToken(rawToken: string | undefined | null): UserRecord | null {
    if (!rawToken || typeof rawToken !== "string") return null;
    const userId = this.state.tokens[this.hashToken(rawToken.trim())];
    if (!userId) return null;
    return this.state.users[userId] ?? null;
  }

  public getUserById(userId: string): UserRecord | null {
    return this.state.users[userId] ?? null;
  }

  public findUserByEmail(email: string): UserRecord | null {
    const target = email.trim().toLowerCase();
    for (const u of Object.values(this.state.users)) {
      if (u.email.toLowerCase() === target) return u;
    }
    return null;
  }

  public createUser(params: {
    email: string;
    name: string;
    password: string;
    city: CityName;
    address: string;
    diet: DietType;
    allergens: string[];
    defaultBudget: number;
    isEvalUser?: boolean;
  }): { user: UserRecord; token: string } {
    const cityKey: CityName = CITY_CENTERS[params.city] ? params.city : "Bengaluru";
    const center = CITY_CENTERS[cityKey];
    const id = `usr_${crypto.randomBytes(8).toString("hex")}`;
    const { hash, salt } = this.hashPassword(params.password);
    const user: UserRecord = {
      id,
      email: params.email.trim().toLowerCase(),
      name: params.name.trim() || "Twiggy Diner",
      passwordHash: hash,
      passwordSalt: salt,
      address: params.address.trim() || `12th Main Road, ${center.areas[0]}, ${cityKey}`,
      city: cityKey,
      location: { lat: center.lat, lng: center.lng },
      diet: params.diet,
      allergens: Array.from(new Set(params.allergens.map(normalizeAllergen).filter(Boolean))),
      defaultBudget: Math.max(50, Math.min(50000, Math.round(params.defaultBudget || 500))),
      isEvalUser: Boolean(params.isEvalUser),
      createdAt: new Date().toISOString(),
    };
    this.state.users[id] = user;
    const token = this.issueToken(id);
    this.scheduleSave();
    return { user, token };
  }

  public authenticateUser(email: string, password: string): { user: UserRecord; token: string } | null {
    const user = this.findUserByEmail(email);
    if (!user || user.isEvalUser) return null;
    if (!this.verifyPassword(password, user.passwordSalt, user.passwordHash)) return null;
    const token = this.issueToken(user.id);
    return { user, token };
  }

  public createEvalUser(profile: {
    diet: DietType;
    allergens: string[];
    city: CityName;
    budget: number;
  }): { user: UserRecord; token: string } {
    const randomSuffix = crypto.randomBytes(6).toString("hex");
    return this.createUser({
      email: `eval-${randomSuffix}@twiggy.local`,
      name: `Eval User (${profile.diet})`,
      password: crypto.randomBytes(24).toString("hex"),
      city: profile.city,
      address: `${CITY_CENTERS[profile.city]?.areas[0] ?? "Central"}, ${profile.city}`,
      diet: profile.diet,
      allergens: profile.allergens,
      defaultBudget: profile.budget,
      isEvalUser: true,
    });
  }

  public updateProfile(
    userId: string,
    updates: Partial<Pick<UserRecord, "name" | "address" | "city" | "diet" | "allergens" | "defaultBudget">>
  ): UserRecord | null {
    const user = this.state.users[userId];
    if (!user) return null;
    if (updates.name !== undefined && updates.name.trim()) user.name = updates.name.trim();
    if (updates.address !== undefined && updates.address.trim()) user.address = updates.address.trim();
    if (updates.city && CITY_CENTERS[updates.city]) {
      user.city = updates.city;
      user.location = { lat: CITY_CENTERS[updates.city].lat, lng: CITY_CENTERS[updates.city].lng };
    }
    if (updates.diet) user.diet = updates.diet;
    if (updates.allergens) {
      user.allergens = Array.from(new Set(updates.allergens.map(normalizeAllergen).filter(Boolean)));
    }
    if (updates.defaultBudget !== undefined && Number.isFinite(updates.defaultBudget)) {
      user.defaultBudget = Math.max(50, Math.min(50000, Math.round(updates.defaultBudget)));
    }
    this.scheduleSave();
    return user;
  }

  // ---- Carts (strictly keyed by userId) ----
  public getCart(userId: string): Cart {
    if (!this.state.carts[userId]) {
      this.state.carts[userId] = {
        userId,
        items: [],
        updatedAt: new Date().toISOString(),
      };
    }
    return this.state.carts[userId];
  }

  public saveCart(cart: Cart): Cart {
    cart.updatedAt = new Date().toISOString();
    this.state.carts[cart.userId] = cart;
    this.scheduleSave();
    return cart;
  }

  public clearCart(userId: string): Cart {
    const cart: Cart = { userId, items: [], updatedAt: new Date().toISOString() };
    this.state.carts[userId] = cart;
    this.scheduleSave();
    return cart;
  }

  // ---- Confirmations (single-use, expiring, cart-hash bound) ----
  public saveConfirmation(record: ConfirmationRecord): ConfirmationRecord {
    this.state.confirmations[record.id] = record;
    this.scheduleSave();
    return record;
  }

  public getConfirmation(confirmationId: string): ConfirmationRecord | null {
    return this.state.confirmations[confirmationId] ?? null;
  }

  public markConfirmationUsed(confirmationId: string): void {
    const rec = this.state.confirmations[confirmationId];
    if (rec) {
      rec.used = true;
      this.scheduleSave();
    }
  }

  // Force expire helper strictly for automated eval verification
  public expireConfirmationForEval(confirmationId: string, ownerUserId: string): void {
    const rec = this.state.confirmations[confirmationId];
    if (rec && rec.userId === ownerUserId) {
      rec.expiresAt = new Date(Date.now() - 60_000).toISOString();
      this.scheduleSave();
    }
  }

  // ---- Orders & Lifecycle Simulator (M2 + G3) ----
  public createOrder(order: Order, simulateLifecycle = true): Order {
    this.state.orders[order.id] = order;
    this.scheduleSave();
    this.afterCommit(() => {
      this.emitOrderEvent(order, "Order placed and sent to restaurant.");
      if (simulateLifecycle) this.scheduleOrderLifecycle(order.id);
    });
    return order;
  }

  public getOrder(orderId: string): Order | null {
    return this.state.orders[orderId] ?? null;
  }

  public listOrdersForUser(userId: string): Order[] {
    return Object.values(this.state.orders)
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public updateOrderStatus(orderId: string, status: OrderStatus, note: string): Order | null {
    const order = this.state.orders[orderId];
    if (!order) return null;
    if (order.status === "CANCELLED" || order.status === "DELIVERED") return order;
    const now = new Date().toISOString();
    order.status = status;
    order.updatedAt = now;
    order.timeline.push({ status, at: now, note });
    this.scheduleSave();
    this.afterCommit(() => {
      if (status === "CANCELLED" || status === "DELIVERED") this.clearOrderTimers(orderId);
      this.emitOrderEvent(order, note);
    });
    return order;
  }

  private clearOrderTimers(orderId: string): void {
    const timers = this.orderTimers.get(orderId);
    if (timers) {
      for (const t of timers) clearTimeout(t);
      this.orderTimers.delete(orderId);
    }
  }

  private scheduleOrderLifecycle(orderId: string): void {
    const steps: Array<{ delayMs: number; status: OrderStatus; note: string }> = [
      { delayMs: 6_000, status: "ACCEPTED", note: "Restaurant accepted your order and assigned a kitchen station." },
      { delayMs: 14_000, status: "PREPARING", note: "Chef is preparing your dishes fresh." },
      { delayMs: 26_000, status: "OUT_FOR_DELIVERY", note: "Delivery partner picked up your order and is on the way." },
      { delayMs: 40_000, status: "DELIVERED", note: "Order delivered at your doorstep. Enjoy your meal!" },
    ];
    const timers = steps.map((step) =>
      setTimeout(() => {
        void this.run(() => this.updateOrderStatus(orderId, step.status, step.note)).catch(() => {
          console.error("Could not advance a Twiggy Genie order.");
        });
      }, step.delayMs)
    );
    this.orderTimers.set(orderId, timers);
  }

  public subscribe(userId: string, listener: OrderEventListener): () => void {
    const set = this.subscribers.get(userId) ?? new Set<OrderEventListener>();
    set.add(listener);
    this.subscribers.set(userId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.subscribers.delete(userId);
    };
  }

  private emitOrderEvent(order: Order, note: string): void {
    const set = this.subscribers.get(order.userId);
    if (!set) return;
    for (const listener of set) {
      try {
        listener({ type: "order_update", order: { ...order, timeline: [...order.timeline] }, note });
      } catch {
        // Ignore disconnected listeners
      }
    }
  }

  // ---- Preference memory from past orders (G2) ----
  public getFavoriteMemory(userId: string): {
    totalOrders: number;
    favoriteRestaurant?: string;
    favoriteDish?: { dishId: string; dishName: string; restaurantName: string; count: number; lastPrice: number };
    recentOrders: Order[];
  } {
    const orders = this.listOrdersForUser(userId).filter((o) => o.status !== "CANCELLED");
    const dishCounts = new Map<string, { dishId: string; dishName: string; restaurantName: string; count: number; lastPrice: number }>();
    const restCounts = new Map<string, number>();

    for (const order of orders) {
      restCounts.set(order.restaurantName, (restCounts.get(order.restaurantName) ?? 0) + 1);
      for (const item of order.items) {
        const cur = dishCounts.get(item.dishId);
        if (cur) {
          cur.count += item.quantity;
        } else {
          dishCounts.set(item.dishId, {
            dishId: item.dishId,
            dishName: item.dishName,
            restaurantName: item.restaurantName,
            count: item.quantity,
            lastPrice: item.unitPrice,
          });
        }
      }
    }

    const favoriteDish = Array.from(dishCounts.values()).sort((a, b) => b.count - a.count)[0];
    const favoriteRestaurant = Array.from(restCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];

    return {
      totalOrders: orders.length,
      favoriteRestaurant,
      favoriteDish,
      recentOrders: orders.slice(0, 3),
    };
  }

  // ---- Eval history ----
  public setLatestEval(summary: EvalRunSummary): void {
    this.state.latestEval = summary;
    this.scheduleSave();
  }

  public getLatestEval(): EvalRunSummary | null {
    return this.state.latestEval;
  }
}

export const store = new TwiggyStore();

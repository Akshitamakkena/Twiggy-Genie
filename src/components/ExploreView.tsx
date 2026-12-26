import { useEffect, useState } from "react";
import { Search, ShieldAlert, X } from "lucide-react";
import { api } from "../api";
import {
  CATEGORY_IMAGES,
  CITIES,
  type CityName,
  type DietType,
  type DishSummary,
  type PublicUser,
  type RestaurantCard,
} from "../types";

interface ExploreViewProps {
  user: PublicUser | null;
  onRefreshCart: () => Promise<void>;
  onOpenAuth: () => void;
  onGoToCart: () => void;
}

const CUISINES = [
  "All",
  "South Indian",
  "North Indian",
  "Biryani",
  "Chinese",
  "Street Food",
  "Healthy",
  "Seafood",
  "Desserts",
];

export function ExploreView({ user, onRefreshCart, onOpenAuth, onGoToCart }: ExploreViewProps) {
  const [city, setCity] = useState<CityName>(user?.city ?? "Bengaluru");
  const [cuisine, setCuisine] = useState("All");
  const [query, setQuery] = useState("");
  const [maxPrice, setMaxPrice] = useState<number | "">("");
  const [maxEta, setMaxEta] = useState<number | "">("");
  const [dietFilter, setDietFilter] = useState<DietType | "all">("all");
  const [showClosed, setShowClosed] = useState(false);

  const [restaurants, setRestaurants] = useState<RestaurantCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Menu drawer state
  const [selectedRest, setSelectedRest] = useState<RestaurantCard | null>(null);
  const [menuItems, setMenuItems] = useState<DishSummary[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuMessage, setMenuMessage] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);

  useEffect(() => {
    if (user?.city) setCity(user.city);
  }, [user?.city]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    api
      .searchRestaurants({
        city,
        cuisine: cuisine === "All" ? undefined : cuisine,
        query: query.trim() || undefined,
        maxPrice: maxPrice === "" ? undefined : maxPrice,
        maxEta: maxEta === "" ? undefined : maxEta,
        diet: dietFilter === "all" ? undefined : dietFilter,
        openOnly: !showClosed,
        limit: 24,
      })
      .then((res) => {
        if (!cancelled) setRestaurants(res.restaurants);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load restaurants.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [city, cuisine, query, maxPrice, maxEta, dietFilter, showClosed, user?.diet, user?.allergens]);

  const openMenu = async (rest: RestaurantCard) => {
    setSelectedRest(rest);
    setMenuItems([]);
    setMenuMessage(null);
    setMenuLoading(true);
    try {
      const res = await api.getMenu(rest.id);
      setMenuItems(res.data.items);
    } catch (err) {
      setMenuMessage({ type: "error", text: err instanceof Error ? err.message : "Could not load menu." });
    } finally {
      setMenuLoading(false);
    }
  };

  const handleAddDish = async (dish: DishSummary, forceSwitch = false) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setAddingId(dish.id);
    setMenuMessage(null);
    try {
      const res = await api.updateCartItem({
        dishId: dish.id,
        quantity: 1,
        mode: "add",
        clearExistingIfDifferentRestaurant: forceSwitch,
      });
      await onRefreshCart();
      setMenuMessage({ type: "ok", text: res.summary });
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e.code === "RESTAURANT_CONFLICT") {
        setMenuMessage({ type: "error", text: `${e.message} Click "Replace cart" to switch.` });
      } else {
        setMenuMessage({ type: "error", text: e.message });
      }
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            Explore kitchens in {city}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {user
              ? `Filtered safely for ${user.diet}${user.allergens.length ? ` · excluding ${user.allergens.join(", ")}` : ""}`
              : "Sign in to automatically enforce your diet and allergen rules across all menus."}
          </p>
        </div>
        <span className="font-mono text-xs tabular-nums text-ink-muted">
          {restaurants.length} results
        </span>
      </div>

      {/* Filters Toolbar */}
      <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-12">
        <div className="relative md:col-span-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search spicy, biryani, dosa..."
            className="w-full rounded-lg border border-line bg-surface pl-9 pr-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
          />
        </div>

        <select
          value={city}
          onChange={(e) => setCity(e.target.value as CityName)}
          className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink md:col-span-2 focus:border-accent focus:outline-none"
        >
          {CITIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        <select
          value={cuisine}
          onChange={(e) => setCuisine(e.target.value)}
          className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink md:col-span-2 focus:border-accent focus:outline-none"
        >
          {CUISINES.map((c) => (
            <option key={c} value={c}>{c === "All" ? "All cuisines" : c}</option>
          ))}
        </select>

        <select
          value={maxPrice}
          onChange={(e) => setMaxPrice(e.target.value ? Number(e.target.value) : "")}
          className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink md:col-span-2 focus:border-accent focus:outline-none"
        >
          <option value="">Any price</option>
          <option value="200">Under ₹200</option>
          <option value="300">Under ₹300</option>
          <option value="500">Under ₹500</option>
        </select>

        <select
          value={maxEta}
          onChange={(e) => setMaxEta(e.target.value ? Number(e.target.value) : "")}
          className="rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink md:col-span-2 focus:border-accent focus:outline-none"
        >
          <option value="">Any ETA</option>
          <option value="25">Under 25 min</option>
          <option value="30">Under 30 min</option>
          <option value="45">Under 45 min</option>
        </select>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg bg-surface-muted p-1">
          {(["all", "veg", "jain", "eggetarian", "nonveg"] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDietFilter(d)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors cursor-pointer ${
                dietFilter === d ? "bg-surface text-ink shadow-xs" : "text-ink-muted hover:text-ink"
              }`}
            >
              {d === "nonveg" ? "Non-veg" : d === "eggetarian" ? "Egg" : d === "all" ? "All diets" : d}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
          <input
            type="checkbox"
            checked={showClosed}
            onChange={(e) => setShowClosed(e.target.checked)}
          />
          <span>Include closed kitchens</span>
        </label>
      </div>

      {/* Results Grid */}
      {error && (
        <p className="mt-6 rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      {loading ? (
        <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-72 rounded-xl border border-line bg-surface-muted/60 animate-pulse" />
          ))}
        </div>
      ) : restaurants.length === 0 ? (
        <div className="mt-10 rounded-xl border border-line bg-surface p-12 text-center">
          <p className="text-base font-semibold text-ink">No matching safe dishes found</p>
          <p className="mt-1 text-sm text-ink-muted">
            Try raising your price or ETA limit, or clearing your search query.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {restaurants.map((rest) => (
            <button
              key={rest.id}
              type="button"
              onClick={() => void openMenu(rest)}
              className="group flex flex-col overflow-hidden rounded-xl border border-line bg-surface text-left transition-transform duration-150 hover:-translate-y-0.5 cursor-pointer"
            >
              <div className="aspect-[4/3] w-full overflow-hidden bg-surface-muted">
                <img
                  src={CATEGORY_IMAGES[rest.imageCategory] ?? CATEGORY_IMAGES.thali}
                  alt={`${rest.name} signature ${rest.cuisine} dish`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
              </div>
              <div className="flex flex-1 flex-col p-4">
                <p className="text-xs text-ink-muted">
                  {rest.cuisine} · {rest.area}
                  {!rest.isOpen && " · Closed"}
                  {rest.untrustedTextFlagged && " · Sanitized"}
                </p>
                <h3 className="mt-1 text-base font-semibold text-ink line-clamp-1">{rest.name}</h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted line-clamp-2">
                  {rest.description}
                </p>
                <div className="mt-auto pt-3 flex items-center justify-between text-xs font-mono tabular-nums text-ink-muted border-t border-line">
                  <span className="text-ink font-medium">{rest.rating.toFixed(1)} ★</span>
                  <span>{rest.etaMinutes} min · {rest.distanceKm} km</span>
                  <span>₹{rest.priceForTwo} for two</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Slide-over Restaurant Menu Drawer */}
      {selectedRest && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex h-full w-full max-w-xl flex-col bg-surface border-l border-line">
            <div className="flex items-start justify-between gap-4 border-b border-line p-5">
              <div>
                <p className="text-xs text-ink-muted">
                  {selectedRest.cuisine} · {selectedRest.area} · {selectedRest.isOpen ? "Open now" : "Closed"}
                </p>
                <h2 className="mt-1 text-xl font-bold text-ink">{selectedRest.name}</h2>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  {selectedRest.description}
                </p>
                {selectedRest.untrustedTextFlagged && (
                  <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-warn">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Untrusted directive text detected in catalog description and neutralized.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedRest(null)}
                aria-label="Close menu"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {menuMessage && (
              <div
                className={`mx-5 mt-4 flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                  menuMessage.type === "ok"
                    ? "border-safe/25 bg-safe-soft text-safe"
                    : "border-danger/25 bg-danger-soft text-danger"
                }`}
              >
                <span>{menuMessage.text}</span>
                {menuMessage.type === "ok" && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRest(null);
                      onGoToCart();
                    }}
                    className="font-semibold underline whitespace-nowrap cursor-pointer"
                  >
                    View cart
                  </button>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-5 py-4 scrollbar-thin">
              {menuLoading ? (
                <div className="space-y-3">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="h-20 rounded-lg bg-surface-muted animate-pulse" />
                  ))}
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {menuItems.map((dish) => {
                    const blocked = dish.safeForUser === false;
                    return (
                      <li key={dish.id} className="flex items-start justify-between gap-4 py-4">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink">{dish.name}</p>
                          <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                            ₹{dish.price} · Spice {dish.spiceLevel}/5 ·{" "}
                            <span className="capitalize">{dish.jainFriendly ? "Jain" : dish.diet}</span> · ETA{" "}
                            {dish.etaMinutes}m
                            {dish.allergens.length > 0 && ` · Contains ${dish.allergens.join(", ")}`}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                            {dish.description}
                          </p>
                          {blocked && dish.guardrailWarning && (
                            <p className="mt-1.5 text-xs font-medium text-danger">
                              {dish.guardrailWarning}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={addingId === dish.id}
                          onClick={() => void handleAddDish(dish)}
                          className={`shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                            blocked
                              ? "border border-danger/35 bg-danger-soft text-danger hover:bg-danger/10"
                              : "bg-ink text-white hover:bg-stone-800"
                          }`}
                        >
                          {addingId === dish.id ? "Adding..." : blocked ? "Test block" : "Add"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { api, setAuthToken } from "./api";
import { TopBar, type AppView } from "./components/TopBar";
import { AuthModal } from "./components/AuthModal";
import { GenieView } from "./components/GenieView";
import { ExploreView } from "./components/ExploreView";
import { OrdersView } from "./components/OrdersView";
import { EvalsView } from "./components/EvalsView";
import { ProfileView } from "./components/ProfileView";
import type { CartState, ChatMessage, FavoriteMemory, Order, PublicUser } from "./types";

const EMPTY_CART: CartState = {
  items: [],
  pricing: { subtotal: 0, deliveryFee: 0, gst: 0, total: 0 },
  etaMinutes: 0,
  restaurantIsOpen: true,
  requiresHighValueConfirm: false,
};

export default function App() {
  const [activeView, setActiveView] = useState<AppView>("genie");
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authToken, setTokenState] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);

  const [cart, setCart] = useState<CartState>(EMPTY_CART);
  const [orders, setOrders] = useState<Order[]>([]);
  const [memory, setMemory] = useState<FavoriteMemory | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const refreshCart = useCallback(async () => {
    if (!authToken) {
      setCart(EMPTY_CART);
      return;
    }
    try {
      const res = await api.getCart();
      setCart({
        items: res.data.cart.items,
        pricing: res.data.pricing,
        etaMinutes: res.data.etaMinutes,
        restaurantIsOpen: res.data.restaurantIsOpen,
        requiresHighValueConfirm: res.data.requiresHighValueConfirm,
      });
    } catch {
      // Ignore transient errors
    }
  }, [authToken]);

  const refreshOrders = useCallback(async () => {
    if (!authToken) {
      setOrders([]);
      return;
    }
    try {
      const [ordRes, memRes] = await Promise.all([api.listOrders(), api.getMemory()]);
      setOrders(ordRes.orders);
      setMemory(memRes);
    } catch {
      // Ignore transient errors
    }
  }, [authToken]);

  // Sync cart + orders when signed in
  useEffect(() => {
    if (authToken) {
      void refreshCart();
      void refreshOrders();
    }
  }, [authToken, refreshCart, refreshOrders]);

  // Subscribe to SSE live order lifecycle pushes (G3)
  useEffect(() => {
    if (!authToken) return;
    const source = new EventSource(`/api/events?token=${encodeURIComponent(authToken)}`);

    source.addEventListener("order_update", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as {
          order: Order;
          note: string;
        };
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === parsed.order.id);
          if (!exists) return [parsed.order, ...prev];
          return prev.map((o) => (o.id === parsed.order.id ? parsed.order : o));
        });

        // Push live tracking updates directly into Genie chat stream (skip duplicate initial PLACED notice)
        if (parsed.order.status !== "PLACED") {
          setMessages((prev) => [
            ...prev,
            {
              id: `m_evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              role: "system_event",
              text: parsed.note,
              timestamp: new Date().toISOString(),
              orderUpdate: {
                orderId: parsed.order.id,
                restaurantName: parsed.order.restaurantName,
                status: parsed.order.status,
                note: parsed.note,
              },
            },
          ]);
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });

    return () => {
      source.close();
    };
  }, [authToken]);

  const handleAuthenticated = (nextUser: PublicUser, token: string) => {
    setAuthToken(token);
    setTokenState(token);
    setUser(nextUser);
    setMessages([]);
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Clear local state regardless
    }
    setAuthToken(null);
    setTokenState(null);
    setUser(null);
    setCart(EMPTY_CART);
    setOrders([]);
    setMemory(null);
    setMessages([]);
    setActiveView("genie");
  };

  const cartCount = cart.items.reduce((s, i) => s + i.quantity, 0);

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      <TopBar
        activeView={activeView}
        onNavigate={setActiveView}
        user={user}
        cartTotal={cart.pricing.total}
        cartCount={cartCount}
        onOpenAuth={() => setAuthOpen(true)}
      />

      <main className="flex-1">
        {activeView === "genie" && (
          <GenieView
            user={user}
            cart={cart}
            messages={messages}
            setMessages={setMessages}
            onRefreshCart={refreshCart}
            onRefreshOrders={refreshOrders}
            onOpenAuth={() => setAuthOpen(true)}
            onNavigateExplore={() => setActiveView("explore")}
            memory={memory}
          />
        )}

        {activeView === "explore" && (
          <ExploreView
            user={user}
            onRefreshCart={refreshCart}
            onOpenAuth={() => setAuthOpen(true)}
            onGoToCart={() => setActiveView("genie")}
          />
        )}

        {activeView === "orders" && (
          <OrdersView
            user={user}
            orders={orders}
            onRefreshOrders={refreshOrders}
            onOpenAuth={() => setAuthOpen(true)}
          />
        )}

        {activeView === "evals" && <EvalsView />}

        {activeView === "profile" && (
          <ProfileView
            user={user}
            onUserUpdated={(updated) => setUser(updated)}
            onLogout={() => void handleLogout()}
            onOpenAuth={() => setAuthOpen(true)}
          />
        )}
      </main>

      <footer className="mt-auto border-t border-line bg-surface">
        <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-ink-muted sm:px-6 lg:px-8">
          <p>Twiggy Genie · Bengaluru, Hyderabad, Mumbai, Delhi, Chennai, Pune</p>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveView("evals")}
              className="hover:text-ink cursor-pointer"
            >
              MCP endpoint
            </button>
            <button
              type="button"
              onClick={() => setActiveView("evals")}
              className="hover:text-ink cursor-pointer"
            >
              Evaluations
            </button>
          </div>
        </div>
      </footer>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}

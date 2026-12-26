import type { PublicUser } from "../types";

export type AppView = "genie" | "explore" | "orders" | "evals" | "profile";

interface TopBarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  user: PublicUser | null;
  cartTotal: number;
  cartCount: number;
  onOpenAuth: () => void;
}

const NAV_ITEMS: Array<{ id: AppView; label: string }> = [
  { id: "genie", label: "Genie" },
  { id: "explore", label: "Explore" },
  { id: "orders", label: "Orders" },
  { id: "evals", label: "Evals" },
  { id: "profile", label: "Profile" },
];

export function TopBar({
  activeView,
  onNavigate,
  user,
  cartTotal,
  cartCount,
  onOpenAuth,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-[1320px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single text wordmark */}
        <button
          type="button"
          onClick={() => onNavigate("genie")}
          className="font-display text-xl font-bold tracking-tight text-ink whitespace-nowrap shrink-0 cursor-pointer"
        >
          Twiggy
        </button>

        {/* Zone 2: 5 concise single-line text nav links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? "text-ink" : "text-ink-muted hover:text-ink"
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-accent"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center shrink-0">
          {user ? (
            <button
              type="button"
              onClick={() => onNavigate("genie")}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-accent-hover whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
            >
              {cartCount > 0 ? `Cart · ₹${cartTotal}` : "Order now"}
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-stone-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign in
            </button>
          )}
        </div>
      </div>

      {/* Compact mobile nav bar */}
      <nav
        className="flex md:hidden items-center justify-between gap-2 border-t border-line px-3 py-1.5 overflow-x-auto"
        aria-label="Mobile navigation"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 rounded-md cursor-pointer ${
                active ? "bg-surface-muted text-ink" : "text-ink-muted"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { api, setAuthToken } from "../api";
import { ALLERGEN_OPTIONS, CITIES, type CityName, type DietType, type PublicUser } from "../types";

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: PublicUser, token: string) => void;
}

export function AuthModal({ open, onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState<CityName>("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanuts"]);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const toggleAllergen = (id: string) => {
    setAllergens((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (mode === "signup") {
        const res = await api.signup({
          name,
          email,
          password,
          city,
          address: address.trim() || undefined,
          diet,
          allergens,
          defaultBudget: Number(budget) || 500,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      } else {
        const res = await api.login(email, password);
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleQuickEvalSession = async () => {
    setError("");
    setLoading(true);
    try {
      const minted = await api.mintEvalToken({
        diet,
        allergens,
        city,
        budget: Number(budget) || 500,
      });
      setAuthToken(minted.token);
      const me = await api.me();
      onAuthenticated(me.user, minted.token);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start test session.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "signup" ? "Create account" : "Sign in"}
    >
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-6 max-h-[92vh] overflow-y-auto scrollbar-thin">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-ink">
              {mode === "signup" ? "Create your Twiggy profile" : "Sign in to Twiggy"}
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Your diet and allergen rules are enforced on every cart and order action.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Switch */}
        <div className="mt-5 grid grid-cols-2 gap-1 rounded-lg bg-surface-muted p-1">
          <button
            type="button"
            onClick={() => { setMode("signup"); setError(""); }}
            className={`rounded-md py-2 text-sm font-medium transition-colors cursor-pointer ${
              mode === "signup" ? "bg-surface text-ink shadow-xs" : "text-ink-muted hover:text-ink"
            }`}
          >
            Sign up
          </button>
          <button
            type="button"
            onClick={() => { setMode("login"); setError(""); }}
            className={`rounded-md py-2 text-sm font-medium transition-colors cursor-pointer ${
              mode === "login" ? "bg-surface text-ink shadow-xs" : "text-ink-muted hover:text-ink"
            }`}
          >
            Log in
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === "signup" && (
            <div>
              <label className="block text-sm font-medium text-ink">Full name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Priya Sharma"
                className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-ink">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-ink">Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          {mode === "signup" && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-ink">City</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value as CityName)}
                    className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-ink">Default budget (₹)</label>
                  <input
                    type="number"
                    min={50}
                    max={50000}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink font-mono tabular-nums focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-ink">Delivery address</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Optional — defaults to central neighborhood"
                  className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-ink">Dietary preference</label>
                <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                  {(["veg", "jain", "eggetarian", "nonveg"] as DietType[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDiet(d)}
                      className={`rounded-lg border px-2 py-2 text-xs font-medium capitalize transition-colors cursor-pointer ${
                        diet === d
                          ? "border-accent bg-accent-soft text-accent"
                          : "border-line bg-canvas text-ink-muted hover:text-ink"
                      }`}
                    >
                      {d === "nonveg" ? "Non-veg" : d === "eggetarian" ? "Egg" : d}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-ink">Allergens to block</label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ALLERGEN_OPTIONS.map((a) => {
                    const active = allergens.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => toggleAllergen(a.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? "border-danger bg-danger-soft text-danger"
                            : "border-line bg-canvas text-ink-muted hover:text-ink"
                        }`}
                      >
                        {a.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {error && (
            <p className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-accent py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-60 cursor-pointer"
          >
            {loading ? "Working..." : mode === "signup" ? "Create account" : "Sign in"}
          </button>
        </form>

        <div className="mt-4 border-t border-line pt-4">
          <button
            type="button"
            disabled={loading}
            onClick={handleQuickEvalSession}
            className="w-full rounded-lg border border-line bg-surface-muted py-2.5 text-sm font-medium text-ink transition-colors hover:bg-stone-200/70 disabled:opacity-60 cursor-pointer"
          >
            Start instant guest session (via /api/eval/token)
          </button>
          <p className="mt-2 text-center text-xs text-ink-muted">
            Creates an isolated bearer-authenticated profile using the selected diet, city, and allergens.
          </p>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { ALLERGEN_OPTIONS, CITIES, type CityName, type DietType, type PublicUser } from "../types";

interface ProfileViewProps {
  user: PublicUser | null;
  onUserUpdated: (user: PublicUser) => void;
  onLogout: () => void;
  onOpenAuth: () => void;
}

export function ProfileView({ user, onUserUpdated, onLogout, onOpenAuth }: ProfileViewProps) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState<CityName>("Bengaluru");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (user) {
      setName(user.name);
      setAddress(user.address);
      setCity(user.city);
      setDiet(user.diet);
      setAllergens(user.allergens);
      setBudget(user.defaultBudget);
    }
  }, [user]);

  if (!user) {
    return (
      <div className="mx-auto max-w-[1320px] px-4 py-16 text-center sm:px-6 lg:px-8">
        <h1 className="text-2xl font-bold text-ink">Manage your dietary guardrails</h1>
        <p className="mt-2 text-sm text-ink-muted">
          Sign in to configure your delivery address, diet, allergens, and default budget.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="mt-5 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover cursor-pointer"
        >
          Sign in
        </button>
      </div>
    );
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.updateProfile({
        name,
        address,
        city,
        diet,
        allergens,
        defaultBudget: Number(budget) || 500,
      });
      onUserUpdated(res.user);
      setNotice({ type: "ok", text: "Profile updated. Guardrails now enforce your new rules immediately." });
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : "Failed to save profile." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[760px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">Your profile</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {user.email} · {user.isEvalUser ? "Temporary test session" : "Registered account"}
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-surface-muted cursor-pointer"
        >
          Sign out
        </button>
      </div>

      <form onSubmit={handleSave} className="mt-6 space-y-5 rounded-xl border border-line bg-surface p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium text-ink">Full name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-ink">City</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value as CityName)}
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-ink">Delivery address</label>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink focus:border-accent focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium text-ink">Diet preference</label>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5">
              {(["veg", "jain", "eggetarian", "nonveg"] as DietType[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={`rounded-lg border px-2 py-2 text-xs font-medium capitalize cursor-pointer ${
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
            <label className="block text-sm font-medium text-ink">Default budget (₹)</label>
            <input
              type="number"
              min={50}
              max={50000}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
              className="mt-1.5 w-full rounded-lg border border-line bg-canvas px-3.5 py-2.5 font-mono text-sm tabular-nums text-ink focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-ink">Blocked allergens (enforced server-side)</label>
          <div className="mt-2 flex flex-wrap gap-2">
            {ALLERGEN_OPTIONS.map((a) => {
              const active = allergens.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() =>
                    setAllergens((prev) =>
                      prev.includes(a.id) ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                    )
                  }
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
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

        {notice && (
          <p
            className={`rounded-lg border px-3.5 py-2.5 text-sm ${
              notice.type === "ok"
                ? "border-safe/25 bg-safe-soft text-safe"
                : "border-danger/25 bg-danger-soft text-danger"
            }`}
          >
            {notice.text}
          </p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-60 cursor-pointer"
        >
          {saving ? "Saving..." : "Save changes"}
        </button>
      </form>
    </div>
  );
}

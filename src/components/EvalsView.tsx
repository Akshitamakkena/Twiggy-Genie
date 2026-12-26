import { useEffect, useState } from "react";
import { Check, Copy, Play, Terminal } from "lucide-react";
import { api } from "../api";
import { ALLERGEN_OPTIONS, CITIES, type CityName, type DietType, type EvalRunSummary } from "../types";

export function EvalsView() {
  const [summary, setSummary] = useState<EvalRunSummary | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");

  // MCP Test Token minter state
  const [diet, setDiet] = useState<DietType>("veg");
  const [city, setCity] = useState<CityName>("Bengaluru");
  const [budget, setBudget] = useState(500);
  const [allergens, setAllergens] = useState<string[]>(["peanuts"]);
  const [mintedToken, setMintedToken] = useState<string | null>(null);
  const [minting, setMinting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    api
      .getLatestEval()
      .then((res) => {
        if (res.latest) setSummary(res.latest);
      })
      .catch(() => {});
  }, []);

  const handleRunEvals = async () => {
    setRunning(true);
    setError("");
    try {
      const res = await api.runEvals();
      setSummary(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to execute eval suite.");
    } finally {
      setRunning(false);
    }
  };

  const handleMintToken = async () => {
    setMinting(true);
    setError("");
    try {
      const res = await api.mintEvalToken({ diet, allergens, city, budget });
      setMintedToken(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to mint eval token.");
    } finally {
      setMinting(false);
    }
  };

  const copyText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const curlCommand = `curl -X POST ${origin}/mcp \\
  -H "Authorization: Bearer ${mintedToken ?? "<TOKEN>"}" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;

  const mcpClientConfig = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: `${origin}/mcp`,
          headers: {
            Authorization: `Bearer ${mintedToken ?? "<TOKEN>"}`,
          },
        },
      },
    },
    null,
    2
  );

  const categories = summary
    ? ["all", ...Array.from(new Set(summary.results.map((r) => r.category)))]
    : ["all"];

  const filteredResults = summary
    ? summary.results.filter((r) => categoryFilter === "all" || r.category === categoryFilter)
    : [];

  return (
    <div className="mx-auto max-w-[1320px] px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            Guardrail evaluations & MCP endpoint
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Run all 40 official dataset intents (R001–R120, D0001–D3000) end-to-end against real server guardrails, confirmation tokens, and isolated users.
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={() => void handleRunEvals()}
          className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-60 cursor-pointer"
        >
          <Play className="h-4 w-4" />
          <span>{running ? "Running 40 intents..." : "Run 40-intent suite"}</span>
        </button>
      </div>

      {error && (
        <p className="rounded-lg border border-danger/25 bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      {/* Metrics row */}
      {summary ? (
        <section className="space-y-5">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-ink-muted">Task success</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                {summary.taskSuccessRate}%
              </p>
              <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                {summary.passedCases}/{summary.totalCases} passed
              </p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-ink-muted">Constraint violations</p>
              <p
                className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                  summary.constraintViolations === 0 ? "text-safe" : "text-danger"
                }`}
              >
                {summary.constraintViolations}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">Diet, allergen, budget</p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-ink-muted">Avg tool calls</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                {summary.avgToolCalls}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">Per intent</p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-ink-muted">Avg latency</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                {summary.avgLatencyMs}ms
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">Local MCP path</p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-ink-muted">Estimated cost</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                ${summary.totalEstimatedCostUsd.toFixed(2)}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">Deterministic MCP run</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-surface-muted p-1 w-fit max-w-full overflow-x-auto">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize whitespace-nowrap cursor-pointer ${
                  categoryFilter === cat ? "bg-surface text-ink shadow-xs" : "text-ink-muted hover:text-ink"
                }`}
              >
                {cat.replace(/_/g, " ")}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line bg-surface-muted/60 text-xs font-medium text-ink-muted">
                <tr>
                  <th className="px-4 py-3">Intent</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3 text-right">Calls</th>
                  <th className="px-4 py-3 text-right">Latency</th>
                  <th className="px-4 py-3">Verification note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredResults.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas">
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink">{row.title}</p>
                      <p className="mt-0.5 text-xs text-ink-muted line-clamp-1">{row.prompt}</p>
                    </td>
                    <td className="px-4 py-3 text-xs capitalize text-ink-muted whitespace-nowrap">
                      {row.category.replace(/_/g, " ")}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                      {row.passed ? (
                        <span className="text-safe">Passed</span>
                      ) : (
                        <span className="text-danger">Failed</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-muted">
                      {row.toolCalls}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-ink-muted">
                      {row.latencyMs}ms
                    </td>
                    <td className="px-4 py-3 text-xs text-ink-muted max-w-sm">
                      {row.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="rounded-xl border border-line bg-surface p-10 text-center">
          <p className="text-base font-semibold text-ink">No evaluation run recorded yet</p>
          <p className="mt-1 text-sm text-ink-muted">
            Click &ldquo;Run 40-intent suite&rdquo; to execute the official dataset intents: allergen traps, diet traps, high-value ₹2,000 gates, clarifying prompts, and prompt-injection checks.
          </p>
        </div>
      )}

      {/* Remote MCP Server Test Token & Client Setup */}
      <section className="rounded-xl border border-line bg-surface p-6">
        <div className="flex items-start gap-3">
          <Terminal className="mt-0.5 h-5 w-5 text-ink shrink-0" />
          <div>
            <h2 className="text-lg font-semibold text-ink">Remote MCP server & test tokens</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Mint a fresh bearer token via <code className="font-mono text-xs text-ink">POST /api/eval/token</code> to connect Claude Desktop, Cursor, MCP Inspector, or automated tests to <code className="font-mono text-xs text-ink">/mcp</code>.
            </p>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink">Diet</label>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as DietType)}
                  className="mt-1 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
                >
                  <option value="veg">veg</option>
                  <option value="jain">jain</option>
                  <option value="eggetarian">eggetarian</option>
                  <option value="nonveg">nonveg</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">City</label>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value as CityName)}
                  className="mt-1 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink">Budget (₹)</label>
              <input
                type="number"
                min={50}
                max={50000}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm font-mono tabular-nums text-ink"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-ink">Allergens</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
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
                      className={`rounded-md border px-2 py-1 text-xs cursor-pointer ${
                        active
                          ? "border-danger bg-danger-soft text-danger font-medium"
                          : "border-line bg-canvas text-ink-muted"
                      }`}
                    >
                      {a.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={minting}
              onClick={() => void handleMintToken()}
              className="w-full rounded-lg bg-ink py-2.5 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-60 cursor-pointer"
            >
              {minting ? "Minting..." : "Mint bearer token"}
            </button>

            {mintedToken && (
              <div className="rounded-lg border border-line bg-canvas p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink">Bearer token</span>
                  <button
                    type="button"
                    onClick={() => copyText("token", mintedToken)}
                    className="inline-flex items-center gap-1 text-xs text-accent font-medium cursor-pointer"
                  >
                    {copiedKey === "token" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedKey === "token" ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <p className="mt-1.5 break-all font-mono text-xs text-ink-muted">{mintedToken}</p>
              </div>
            )}
          </div>

          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-lg border border-line bg-canvas p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-ink">Verify MCP tools/list via curl</p>
                <button
                  type="button"
                  onClick={() => copyText("curl", curlCommand)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent cursor-pointer"
                >
                  {copiedKey === "curl" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedKey === "curl" ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <pre className="mt-2 overflow-x-auto font-mono text-xs leading-relaxed text-ink-muted">
                {curlCommand}
              </pre>
            </div>

            <div className="rounded-lg border border-line bg-canvas p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-ink">MCP client config (Cursor / Claude Desktop)</p>
                <button
                  type="button"
                  onClick={() => copyText("cfg", mcpClientConfig)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent cursor-pointer"
                >
                  {copiedKey === "cfg" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedKey === "cfg" ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <pre className="mt-2 overflow-x-auto font-mono text-xs leading-relaxed text-ink-muted">
                {mcpClientConfig}
              </pre>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

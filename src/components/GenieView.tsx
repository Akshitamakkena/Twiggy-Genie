import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Mic,
  MicOff,
  Minus,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api, getAuthToken } from "../api";
import {
  CATEGORY_IMAGES,
  type CartState,
  type ChatMessage,
  type FavoriteMemory,
  type OrderPreview,
  type PublicUser,
  type ToolTraceEntry,
} from "../types";

interface GenieViewProps {
  user: PublicUser | null;
  cart: CartState;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onRefreshCart: () => Promise<void>;
  onRefreshOrders: () => Promise<void>;
  onOpenAuth: () => void;
  onNavigateExplore: () => void;
  memory: FavoriteMemory | null;
}

const STARTER_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts",
  "Yaar kuch mild aur light dinner suggest karo under ₹250",
  "Find me a high-rated South Indian dosa nearby",
  "I'm hungry — what should I get?",
];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export function GenieView({
  user,
  cart,
  messages,
  setMessages,
  onRefreshCart,
  onRefreshOrders,
  onOpenAuth,
  onNavigateExplore,
  memory,
}: GenieViewProps) {
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [cartBusyId, setCartBusyId] = useState<string | null>(null);
  const [cartError, setCartError] = useState("");
  const [activePreview, setActivePreview] = useState<OrderPreview | null>(null);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);

  const endRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  // Clear stale preview if cart empties
  useEffect(() => {
    if (cart.items.length === 0) {
      setActivePreview(null);
      setHighValueChecked(false);
    }
  }, [cart.items.length]);

  const speakText = (text: string) => {
    if (!speakReplies || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.slice(0, 320));
    utter.lang = "en-IN";
    utter.rate = 1.04;
    window.speechSynthesis.speak(utter);
  };

  const toggleVoiceInput = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setCartError("Voice input is not supported in this browser.");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || streaming) return;
    if (!user) {
      onOpenAuth();
      return;
    }

    const token = getAuthToken();
    const userMsg: ChatMessage = {
      id: `m_u_${Date.now()}`,
      role: "user",
      text: trimmed,
      timestamp: new Date().toISOString(),
    };
    const assistantId = `m_a_${Date.now() + 1}`;
    const assistantPlaceholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      text: "",
      timestamp: new Date().toISOString(),
      toolCalls: [],
    };

    setInput("");
    setCartError("");
    setStreaming(true);
    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);

    try {
      const response = await fetch("/api/genie/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ message: trimmed }),
      });

      if (!response.ok || !response.body) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error((errBody as { error?: string }).error ?? "Failed to connect to Genie.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "";
      let fullText = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            const payloadStr = line.slice(5).trim();
            if (!payloadStr) continue;
            let payload: Record<string, unknown> = {};
            try {
              payload = JSON.parse(payloadStr) as Record<string, unknown>;
            } catch {
              continue;
            }

            if (currentEvent === "tool_start") {
              const entry: ToolTraceEntry = {
                id: String(payload.id),
                toolName: String(payload.toolName),
                args: (payload.args ?? {}) as Record<string, unknown>,
                pending: true,
              };
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, toolCalls: [...(m.toolCalls ?? []), entry] } : m
                )
              );
            } else if (currentEvent === "tool_end") {
              const id = String(payload.id);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        toolCalls: (m.toolCalls ?? []).map((t) =>
                          t.id === id
                            ? {
                                ...t,
                                pending: false,
                                ok: Boolean(payload.ok),
                                durationMs: Number(payload.durationMs ?? 0),
                                resultSummary: String(payload.resultSummary ?? ""),
                                blockedByGuardrail: Boolean(payload.blockedByGuardrail),
                              }
                            : t
                        ),
                      }
                    : m
                )
              );
              if (payload.toolName === "place_order" && payload.ok) {
                setActivePreview(null);
                setHighValueChecked(false);
                void onRefreshOrders();
              }
            } else if (currentEvent === "order_preview") {
              const preview = payload as unknown as OrderPreview;
              setActivePreview(preview);
              setHighValueChecked(false);
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, orderPreview: preview } : m))
              );
            } else if (currentEvent === "cart_update") {
              void onRefreshCart();
            } else if (currentEvent === "text_delta") {
              const chunk = String(payload.text ?? "");
              fullText += chunk;
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, text: m.text + chunk } : m))
              );
            } else if (currentEvent === "error") {
              const errMsg = String(payload.message ?? "Genie encountered an error.");
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, text: errMsg, error: true } : m
                )
              );
            }
          }
        }
      }

      if (fullText) speakText(fullText);
      await onRefreshCart();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not reach Genie.";
      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, text: msg, error: true } : m))
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleQty = async (dishId: string, nextQty: number) => {
    setCartBusyId(dishId);
    setCartError("");
    try {
      await api.updateCartItem({
        dishId,
        quantity: nextQty,
        mode: nextQty === 0 ? "remove" : "set",
      });
      setActivePreview(null);
      await onRefreshCart();
    } catch (err) {
      setCartError(err instanceof Error ? err.message : "Failed to update cart.");
    } finally {
      setCartBusyId(null);
    }
  };

  const handlePreviewOrder = async () => {
    if (!user) { onOpenAuth(); return; }
    setCartError("");
    setCartBusyId("preview");
    try {
      const res = await api.previewOrder(false);
      setActivePreview(res.data);
      setHighValueChecked(false);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : "Could not preview order.");
    } finally {
      setCartBusyId(null);
    }
  };

  const handleConfirmPlace = async (preview: OrderPreview) => {
    if (!user) { onOpenAuth(); return; }
    if (preview.requiresHighValueConfirm && !highValueChecked) {
      setCartError("Please check the high-value confirmation box for orders above ₹2,000.");
      return;
    }
    setCartError("");
    setCartBusyId("place");
    try {
      const res = await api.placeOrder(preview.confirmationId, preview.requiresHighValueConfirm ? highValueChecked : false);
      setActivePreview(null);
      setHighValueChecked(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `m_sys_${Date.now()}`,
          role: "system_event",
          text: res.summary,
          timestamp: new Date().toISOString(),
          orderUpdate: {
            orderId: res.data.order.id,
            restaurantName: res.data.order.restaurantName,
            status: res.data.order.status,
            note: "Order confirmed and sent to the kitchen. Live updates will appear here.",
          },
        },
      ]);
      await onRefreshCart();
      await onRefreshOrders();
    } catch (err) {
      setCartError(err instanceof Error ? err.message : "Could not place order.");
    } finally {
      setCartBusyId(null);
    }
  };

  const handleReset = async () => {
    if (user) {
      await api.resetGenie().catch(() => {});
    }
    setMessages([]);
    setActivePreview(null);
  };

  return (
    <div className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Compact editorial split hero when conversation hasn't started yet */}
      {messages.length === 0 && (
        <section className="mb-8 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
          <div className="flex flex-col justify-between rounded-xl border border-line bg-surface p-7 lg:col-span-7">
            <div>
              <p className="text-sm font-medium text-accent">
                6 Indian cities · 120 kitchens · 3,000 verified dishes
              </p>
              <h1 className="mt-3 text-3xl font-bold tracking-tight text-ink sm:text-[2.65rem] sm:leading-[1.12]">
                Tell Genie what you crave. Every guardrail is enforced in code.
              </h1>
              <p className="mt-4 max-w-xl text-base leading-relaxed text-ink-muted">
                Order in plain English or Hinglish. Genie searches live menus, enforces your diet and allergen profile server-side, asks when a request is ambiguous, and always waits for your confirmation before placing an order.
              </p>
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              {user ? (
                <p className="text-sm text-ink-muted">
                  Active profile: <span className="font-medium text-ink capitalize">{user.diet}</span>
                  {" · "}
                  <span className="font-medium text-ink">{user.city}</span>
                  {user.allergens.length > 0 && (
                    <>
                      {" · "}
                      <span className="text-danger font-medium">No {user.allergens.join(", ")}</span>
                    </>
                  )}
                  {" · "}
                  <span className="font-mono tabular-nums text-ink">₹{user.defaultBudget} budget</span>
                </p>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onOpenAuth}
                    className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover cursor-pointer"
                  >
                    Sign in to start ordering
                  </button>
                  <button
                    type="button"
                    onClick={onNavigateExplore}
                    className="rounded-lg border border-line bg-surface px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-muted cursor-pointer"
                  >
                    Browse menus
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="relative min-h-[240px] overflow-hidden rounded-xl border border-line bg-surface-muted lg:col-span-5">
            <img
              src={CATEGORY_IMAGES.thali}
              alt="Contemporary Indian spread featuring saffron biryani, paneer tikka, naan, and mint chutney"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
        </section>
      )}

      {/* Main Split Workspace: Chat + Live Cart */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Streaming Genie Chat */}
        <section className="flex flex-col rounded-xl border border-line bg-surface lg:col-span-8 min-h-[540px]">
          <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3.5">
            <div>
              <h2 className="text-base font-semibold text-ink">Genie ordering assistant</h2>
              <p className="text-xs text-ink-muted">
                Connected directly to the 8 Twiggy MCP tools with real-time streaming trace
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSpeakReplies((v) => !v)}
                aria-label={speakReplies ? "Mute voice replies" : "Read replies aloud"}
                title={speakReplies ? "Mute voice replies" : "Read replies aloud"}
                className={`rounded-lg border p-2 transition-colors cursor-pointer ${
                  speakReplies
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-line bg-surface text-ink-muted hover:text-ink"
                }`}
              >
                {speakReplies ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleReset}
                  aria-label="New conversation"
                  title="New conversation"
                  className="rounded-lg border border-line bg-surface p-2 text-ink-muted hover:text-ink cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 max-h-[560px] scrollbar-thin">
            {messages.length === 0 && (
              <div className="space-y-4">
                {memory?.favoriteDish && (
                  <button
                    type="button"
                    onClick={() =>
                      void sendMessage(`Order my usual: ${memory.favoriteDish!.dishName} from ${memory.favoriteDish!.restaurantName}`)
                    }
                    className="w-full rounded-lg border border-line bg-accent-soft/50 p-4 text-left transition-colors hover:bg-accent-soft cursor-pointer"
                  >
                    <p className="text-xs font-medium text-accent">Remembered from past orders</p>
                    <p className="mt-1 text-sm font-semibold text-ink">
                      Reorder {memory.favoriteDish.dishName} from {memory.favoriteDish.restaurantName}?
                    </p>
                    <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                      Ordered {memory.favoriteDish.count}× · ₹{memory.favoriteDish.lastPrice}
                    </p>
                  </button>
                )}

                <div>
                  <p className="mb-2.5 text-xs font-medium text-ink-muted">Try asking Genie</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void sendMessage(prompt)}
                        className="rounded-lg border border-line bg-canvas px-4 py-3 text-left text-sm text-ink transition-colors hover:border-stone-300 hover:bg-surface-muted cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {messages.map((msg) => {
              if (msg.role === "system_event" && msg.orderUpdate) {
                return (
                  <div
                    key={msg.id}
                    className="rounded-lg border border-safe/25 bg-safe-soft px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-safe">
                        {msg.orderUpdate.status.replace(/_/g, " ")} · {msg.orderUpdate.restaurantName}
                      </span>
                      <span className="font-mono text-xs text-ink-muted tabular-nums">
                        {msg.orderUpdate.orderId}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-ink">{msg.orderUpdate.note}</p>
                  </div>
                );
              }

              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[82%] rounded-xl rounded-br-xs bg-ink px-4 py-3 text-sm leading-relaxed text-white">
                      {msg.text}
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="space-y-2.5">
                  {/* Readable collapsible MCP tool-call trace */}
                  {msg.toolCalls && msg.toolCalls.length > 0 && (
                    <div className="space-y-1.5">
                      {msg.toolCalls.map((tc) => {
                        const open = Boolean(expandedTools[tc.id]);
                        return (
                          <div
                            key={tc.id}
                            className={`rounded-lg border text-xs ${
                              tc.blockedByGuardrail
                                ? "border-danger/30 bg-danger-soft/60"
                                : "border-line bg-canvas"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedTools((prev) => ({ ...prev, [tc.id]: !prev[tc.id] }))
                              }
                              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                {open ? (
                                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                                )}
                                <span className="font-mono font-medium text-ink whitespace-nowrap">
                                  {tc.toolName}
                                </span>
                                <span className="truncate text-ink-muted">
                                  {tc.pending ? "Running..." : tc.resultSummary}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
                                {tc.blockedByGuardrail && (
                                  <span className="font-sans font-semibold text-danger">Guardrail</span>
                                )}
                                {!tc.pending && <span>{tc.durationMs ?? 0}ms</span>}
                              </div>
                            </button>
                            {open && (
                              <div className="border-t border-line px-3 py-2 font-mono text-[11px] text-ink-muted overflow-x-auto">
                                <pre>{JSON.stringify(tc.args, null, 2)}</pre>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Assistant prose */}
                  <div
                    className={`rounded-xl rounded-bl-xs border px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      msg.error
                        ? "border-danger/30 bg-danger-soft text-danger"
                        : "border-line bg-surface-muted/50 text-ink"
                    }`}
                  >
                    {msg.text || (streaming ? "Thinking..." : "")}
                  </div>

                  {/* Inline order confirmation preview */}
                  {msg.orderPreview && (
                    <div className="rounded-xl border border-stone-300 bg-surface p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-ink">
                          Order preview · {msg.orderPreview.restaurantName}
                        </p>
                        <span className="font-mono text-xs text-ink-muted tabular-nums">
                          {msg.orderPreview.confirmationId}
                        </span>
                      </div>
                      <ul className="mt-3 space-y-1.5 border-y border-line py-2.5 text-sm">
                        {msg.orderPreview.items.map((item) => (
                          <li key={item.dishId} className="flex items-center justify-between gap-4">
                            <span className="text-ink">
                              {item.dishName} × {item.quantity}
                            </span>
                            <span className="font-mono tabular-nums text-ink">
                              ₹{item.unitPrice * item.quantity}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <div className="mt-2.5 flex items-center justify-between text-sm font-semibold text-ink">
                        <span>Total (incl. delivery & GST) · ETA ~{msg.orderPreview.etaMinutes}m</span>
                        <span className="font-mono tabular-nums">₹{msg.orderPreview.total}</span>
                      </div>

                      {activePreview?.confirmationId === msg.orderPreview.confirmationId && (
                        <div className="mt-3 space-y-2.5">
                          {msg.orderPreview.requiresHighValueConfirm && (
                            <label className="flex items-start gap-2.5 rounded-lg border border-warn/35 bg-warn-soft p-3 text-xs text-warn cursor-pointer">
                              <input
                                type="checkbox"
                                checked={highValueChecked}
                                onChange={(e) => setHighValueChecked(e.target.checked)}
                                className="mt-0.5"
                              />
                              <span>
                                High-value safeguard: this order exceeds ₹2,000. I explicitly confirm placing this ₹{msg.orderPreview.total} order.
                              </span>
                            </label>
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={cartBusyId === "place"}
                              onClick={() => void handleConfirmPlace(msg.orderPreview!)}
                              className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-60 cursor-pointer"
                            >
                              {cartBusyId === "place" ? "Placing..." : "Confirm & place order"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setActivePreview(null)}
                              className="rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-surface-muted cursor-pointer"
                            >
                              Cancel preview
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={endRef} />
          </div>

          {/* Chat Composer */}
          <form onSubmit={handleSubmit} className="border-t border-line p-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleVoiceInput}
                aria-label={listening ? "Stop voice input" : "Start voice input"}
                title={listening ? "Stop voice input" : "Speak your order"}
                className={`rounded-lg border p-2.5 transition-colors shrink-0 cursor-pointer ${
                  listening
                    ? "border-accent bg-accent text-white"
                    : "border-line bg-canvas text-ink-muted hover:text-ink"
                }`}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  user
                    ? "Ask for spicy veg under ₹300, make it two, or swap a dish..."
                    : "Sign in to chat with Genie..."
                }
                disabled={streaming}
                className="flex-1 rounded-lg border border-line bg-canvas px-4 py-2.5 text-sm text-ink placeholder:text-stone-400 focus:border-accent focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={streaming || !input.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="h-4 w-4" />
                <span>Send</span>
              </button>
            </div>
          </form>
        </section>

        {/* Right: Sticky Live Cart Panel */}
        <aside className="rounded-xl border border-line bg-surface p-5 lg:col-span-4 lg:sticky lg:top-24">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-line">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-ink" />
              <h2 className="text-base font-semibold text-ink">Live cart</h2>
            </div>
            <span className="font-mono text-xs tabular-nums text-ink-muted">
              {cart.items.reduce((s, i) => s + i.quantity, 0)} items
            </span>
          </div>

          {/* Active safety guardrails summary */}
          {user && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-surface-muted px-3 py-2.5 text-xs text-ink-muted">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-safe" />
              <span>
                Enforcing <span className="font-medium text-ink capitalize">{user.diet}</span> diet
                {user.allergens.length > 0 ? ` · blocking ${user.allergens.join(", ")}` : " · no allergens listed"} · re-confirm above ₹2,000
              </span>
            </div>
          )}

          {cart.items.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-ink">Your cart is empty</p>
              <p className="mt-1 text-xs text-ink-muted">
                Ask Genie for a meal or browse menus in Explore.
              </p>
              <button
                type="button"
                onClick={onNavigateExplore}
                className="mt-4 rounded-lg border border-line bg-canvas px-4 py-2 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Explore restaurants
              </button>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <p className="text-xs font-medium text-ink-muted">
                From <span className="text-ink">{cart.items[0].restaurantName}</span>
                {cart.etaMinutes > 0 && (
                  <span className="font-mono tabular-nums"> · ETA ~{cart.etaMinutes}m</span>
                )}
              </p>

              {!cart.restaurantIsOpen && (
                <div className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>This restaurant is currently closed and cannot accept orders.</span>
                </div>
              )}

              <ul className="divide-y divide-line">
                {cart.items.map((item) => (
                  <li key={item.dishId} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink truncate">{item.dishName}</p>
                      <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                        ₹{item.unitPrice} · Spice {item.spiceLevel}/5 ·{" "}
                        <span className="capitalize">{item.jainFriendly ? "Jain" : item.diet}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={cartBusyId === item.dishId}
                        onClick={() => void handleQty(item.dishId, item.quantity - 1)}
                        aria-label={`Decrease ${item.dishName}`}
                        className="rounded-md border border-line p-1 text-ink-muted hover:text-ink cursor-pointer"
                      >
                        {item.quantity === 1 ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
                      </button>
                      <span className="w-6 text-center font-mono text-xs font-medium tabular-nums text-ink">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={cartBusyId === item.dishId}
                        onClick={() => void handleQty(item.dishId, item.quantity + 1)}
                        aria-label={`Increase ${item.dishName}`}
                        className="rounded-md border border-line p-1 text-ink-muted hover:text-ink cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="space-y-1.5 border-t border-line pt-3 text-sm">
                <div className="flex justify-between text-ink-muted">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">₹{cart.pricing.subtotal}</span>
                </div>
                <div className="flex justify-between text-ink-muted">
                  <span>Delivery</span>
                  <span className="font-mono tabular-nums">
                    {cart.pricing.deliveryFee === 0 ? "Free" : `₹${cart.pricing.deliveryFee}`}
                  </span>
                </div>
                <div className="flex justify-between text-ink-muted">
                  <span>GST (5%)</span>
                  <span className="font-mono tabular-nums">₹{cart.pricing.gst}</span>
                </div>
                <div className="flex justify-between border-t border-line pt-2 font-semibold text-ink">
                  <span>Total</span>
                  <span className="font-mono tabular-nums">₹{cart.pricing.total}</span>
                </div>
              </div>

              {cartError && (
                <p className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                  {cartError}
                </p>
              )}

              {activePreview ? (
                <div className="space-y-2.5 rounded-lg border border-stone-300 bg-canvas p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-ink">Confirmation ready</span>
                    <span className="font-mono text-ink-muted">{activePreview.confirmationId}</span>
                  </div>
                  {activePreview.requiresHighValueConfirm && (
                    <label className="flex items-start gap-2 text-xs text-warn cursor-pointer">
                      <input
                        type="checkbox"
                        checked={highValueChecked}
                        onChange={(e) => setHighValueChecked(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>Confirm high-value order above ₹2,000 (₹{activePreview.total})</span>
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={cartBusyId === "place"}
                    onClick={() => void handleConfirmPlace(activePreview)}
                    className="w-full rounded-lg bg-accent py-2.5 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-60 cursor-pointer"
                  >
                    {cartBusyId === "place" ? "Placing order..." : `Place order · ₹${activePreview.total}`}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={cartBusyId === "preview" || !cart.restaurantIsOpen}
                  onClick={() => void handlePreviewOrder()}
                  className="w-full rounded-lg bg-ink py-2.5 text-sm font-semibold text-white transition-colors hover:bg-stone-800 disabled:opacity-50 cursor-pointer"
                >
                  {cartBusyId === "preview" ? "Generating preview..." : "Preview order & get confirmation"}
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

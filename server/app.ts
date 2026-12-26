import express, { type ErrorRequestHandler, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { store } from "./store.ts";
import { handleMcpRequest } from "./mcp/handler.ts";
import { executeMcpTool, queryRestaurantsWithDishes } from "./mcp/tools.ts";
import { runGenieChatTurn, resetGenieSession } from "./agent.ts";
import { runEvalSuite } from "./evals.ts";
import { CITY_CENTERS } from "./seed.ts";
import { calculateCartPricing } from "./guardrails.ts";
import type { CityName, DietType, UserRecord } from "./types.ts";

export const app = express();

app.use(express.json({ limit: "1mb" }));

// ---- Auth helpers ----
interface AuthedRequest extends Request {
  user?: UserRecord;
  token?: string;
}

function readBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

function asyncRoute(
  handler: (...args: Parameters<RequestHandler>) => Promise<void>,
): RequestHandler {
  return (req, res, next) => {
    void handler(req, res, next).catch(next);
  };
}

const requireAuth = asyncRoute(async (req: AuthedRequest, res, next) => {
  const token = readBearer(req);
  const user = token ? await store.run(() => store.getUserByToken(token)) : null;
  if (!user || !token) {
    res.status(401).json({ error: "Authentication required. Please sign in or provide a valid Bearer token." });
    return;
  }
  req.user = user;
  req.token = token;
  next();
});

// ============================================================
// Health & Meta
// ============================================================
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    restaurants: store.restaurants.length,
    dishes: store.dishes.length,
    cities: Object.keys(CITY_CENTERS),
    evalIntents: store.evalIntents.length,
  });
});

// ============================================================
// REQUIRED AUTOMATED EVAL TOKEN CONTRACT
// POST /api/eval/token -> {"token": "..."}
// ============================================================
const EvalTokenSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.enum(["Bengaluru", "Hyderabad", "Mumbai", "Delhi", "Chennai", "Pune"]).default("Bengaluru"),
  budget: z.number().positive().max(100000).default(500),
});

app.post("/api/eval/token", asyncRoute(async (req, res) => {
  const parsed = EvalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid profile payload.",
      issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    });
    return;
  }
  const { user, token } = await store.run(() => store.createEvalUser(parsed.data));
  res.status(201).json({
    token,
    userId: user.id,
    profile: {
      diet: user.diet,
      allergens: user.allergens,
      city: user.city,
      budget: user.defaultBudget,
    },
    mcpEndpoint: "/mcp",
  });
}));

// ============================================================
// Auth & Profile Routes (M1)
// ============================================================
const SignupSchema = z.object({
  name: z.string().min(1).max(80),
  email: z.string().email().max(120),
  password: z.string().min(6).max(128),
  city: z.enum(["Bengaluru", "Hyderabad", "Mumbai", "Delhi", "Chennai", "Pune"]).default("Bengaluru"),
  address: z.string().min(3).max(200).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("veg"),
  allergens: z.array(z.string()).default([]),
  defaultBudget: z.number().min(50).max(50000).default(500),
});

app.post("/api/auth/signup", asyncRoute(async (req, res) => {
  const parsed = SignupSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join("; ") });
    return;
  }
  const account = await store.run(() => {
    if (store.findUserByEmail(parsed.data.email)) return null;
    return store.createUser({
      ...parsed.data,
      address: parsed.data.address ?? `12th Main Road, ${CITY_CENTERS[parsed.data.city].areas[0]}, ${parsed.data.city}`,
    });
  });
  if (!account) {
    res.status(409).json({ error: "An account with this email already exists. Please log in." });
    return;
  }
  const { user, token } = account;
  res.status(201).json({ token, user: store.toPublicUser(user) });
}));

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "Valid email and password are required." });
    return;
  }
  const auth = await store.run(() => store.authenticateUser(parsed.data.email, parsed.data.password));
  if (!auth) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }
  res.json({ token: auth.token, user: store.toPublicUser(auth.user) });
}));

app.post("/api/auth/logout", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const token = req.token;
  if (token) await store.run(() => store.revokeToken(token));
  res.json({ ok: true });
}));

app.get("/api/auth/me", requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: store.toPublicUser(req.user!) });
});

const ProfileUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  address: z.string().min(3).max(200).optional(),
  city: z.enum(["Bengaluru", "Hyderabad", "Mumbai", "Delhi", "Chennai", "Pune"]).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
  defaultBudget: z.number().min(50).max(50000).optional(),
});

app.put("/api/profile", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const parsed = ProfileUpdateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join("; ") });
    return;
  }
  const updated = await store.run(() => store.updateProfile(req.user!.id, parsed.data));
  res.json({ user: store.toPublicUser(updated!) });
}));

// ============================================================
// Commerce API (M2)
// ============================================================
app.get("/api/restaurants", asyncRoute(async (req, res) => {
  const token = readBearer(req);
  const authUser = token ? await store.run(() => store.getUserByToken(token)) : null;
  const cityParam = typeof req.query.city === "string" ? (req.query.city as CityName) : undefined;
  const effectiveCity: CityName = cityParam && CITY_CENTERS[cityParam] ? cityParam : authUser?.city ?? "Bengaluru";

  // Allow browsing before sign-in using requested city + permissive nonveg preview
  const browseProfile = authUser
    ? {
        city: effectiveCity,
        location: CITY_CENTERS[effectiveCity] ?? authUser.location,
        diet: authUser.diet,
        allergens: authUser.allergens,
      }
    : {
        city: effectiveCity,
        location: CITY_CENTERS[effectiveCity],
        diet: "nonveg" as DietType,
        allergens: [] as string[],
      };

  const results = queryRestaurantsWithDishes({
    user: browseProfile,
    query: typeof req.query.query === "string" ? req.query.query : undefined,
    city: effectiveCity,
    cuisine: typeof req.query.cuisine === "string" ? req.query.cuisine : undefined,
    maxPrice: req.query.maxPrice ? Number(req.query.maxPrice) : undefined,
    minSpice: req.query.minSpice ? Number(req.query.minSpice) : undefined,
    maxSpice: req.query.maxSpice ? Number(req.query.maxSpice) : undefined,
    minRating: req.query.minRating ? Number(req.query.minRating) : undefined,
    maxEta: req.query.maxEta ? Number(req.query.maxEta) : undefined,
    openOnly: req.query.openOnly === "false" ? false : true,
    dietFilter: typeof req.query.diet === "string" ? (req.query.diet as DietType | "all") : undefined,
    limit: req.query.limit ? Number(req.query.limit) : 20,
  });

  res.json({ city: effectiveCity, count: results.length, restaurants: results });
}));

app.get("/api/restaurants/:id/menu", asyncRoute(async (req, res) => {
  const token = readBearer(req);
  const authUser = token ? await store.run(() => store.getUserByToken(token)) : null;
  const restaurant = store.restaurantMap.get(req.params.id);
  if (!restaurant) {
    res.status(404).json({ error: "Restaurant not found." });
    return;
  }

  const effectiveUser: UserRecord =
    authUser ??
    {
      id: "guest",
      email: "guest@twiggy.local",
      name: "Guest",
      passwordHash: "",
      passwordSalt: "",
      address: "",
      city: restaurant.city,
      location: CITY_CENTERS[restaurant.city],
      diet: "nonveg",
      allergens: [],
      defaultBudget: 500,
      isEvalUser: false,
      createdAt: "",
    };

  const outcome = executeMcpTool(
    "get_menu",
    {
      restaurantId: restaurant.id,
      query: typeof req.query.query === "string" ? req.query.query : undefined,
      includeUnsafe: req.query.includeUnsafe !== "false",
    },
    effectiveUser
  );
  res.status(outcome.ok ? 200 : 400).json(outcome);
}));

app.get("/api/cart", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const outcome = await store.run(() => executeMcpTool("view_cart", {}, req.user!));
  res.json(outcome);
}));

app.post("/api/cart/items", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const outcome = await store.run(() => executeMcpTool("add_to_cart", req.body ?? {}, req.user!));
  res.status(outcome.ok ? 200 : outcome.blockedByGuardrail ? 422 : 400).json(outcome);
}));

app.delete("/api/cart/items/:dishId", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const outcome = await store.run(() => executeMcpTool("add_to_cart", { dishId: req.params.dishId, mode: "remove" }, req.user!));
  res.json(outcome);
}));

app.delete("/api/cart", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const cart = await store.run(() => store.clearCart(req.user!.id));
  res.json({ ok: true, data: { cart, pricing: calculateCartPricing(cart.items) } });
}));

app.post("/api/orders/preview", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const outcome = await store.run(() => executeMcpTool("preview_order", req.body ?? {}, req.user!));
  res.status(outcome.ok ? 200 : 400).json(outcome);
}));

app.post("/api/orders", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const outcome = await store.run(() => executeMcpTool("place_order", req.body ?? {}, req.user!));
  res.status(outcome.ok ? 201 : outcome.blockedByGuardrail ? 422 : 400).json(outcome);
}));

app.get("/api/orders", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const orders = await store.run(() => store.listOrdersForUser(req.user!.id));
  res.json({ orders });
}));

app.get("/api/orders/:id", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const outcome = await store.run(() => executeMcpTool("track_order", { orderId: req.params.id }, req.user!));
  res.status(outcome.ok ? 200 : 404).json(outcome);
}));

app.post("/api/orders/:id/cancel", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  const outcome = await store.run(() => executeMcpTool(
    "cancel_order",
    { orderId: req.params.id, reason: typeof req.body?.reason === "string" ? req.body.reason : undefined },
    req.user!
  ));
  res.status(outcome.ok ? 200 : 400).json(outcome);
}));

// ============================================================
// SSE Live Order Tracking Stream (G3)
// ============================================================
app.get("/api/events", asyncRoute(async (req, res) => {
  // EventSource cannot attach custom Authorization headers; accept short-lived query token OR header
  const token =
    readBearer(req) ?? (typeof req.query.token === "string" ? req.query.token : null);
  const user = token ? await store.run(() => store.getUserByToken(token)) : null;
  if (!user) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send("connected", { ok: true, userId: user.id });

  const unsubscribe = store.subscribe(user.id, (evt) => {
    send("order_update", evt);
  });

  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 20_000);

  res.on("close", () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
}));

// ============================================================
// Genie Streaming AI Agent (M4 + G1 + G2)
// ============================================================
app.get("/api/genie/memory", requireAuth, asyncRoute(async (req: AuthedRequest, res) => {
  res.json(await store.run(() => store.getFavoriteMemory(req.user!.id)));
}));

app.post("/api/genie/reset", requireAuth, (req: AuthedRequest, res) => {
  resetGenieSession(req.user!.id);
  res.json({ ok: true });
});

app.post("/api/genie/chat", requireAuth, async (req: AuthedRequest, res) => {
  const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
  if (!message) {
    res.status(400).json({ error: "Message text is required." });
    return;
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (event: string, data: Record<string, unknown>) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const result = await runGenieChatTurn({
      user: req.user!,
      message,
      emitter: { send },
    });
    send("done", {
      text: result.text,
      toolCount: result.toolCalls.length,
    });
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Genie encountered an error calling Gemini.";
    send("error", { message: errorMsg });
  } finally {
    res.end();
  }
});

// ============================================================
// Evaluations Suite (M6)
// ============================================================
app.get("/api/evals/intents", (_req, res) => {
  res.json({ count: store.evalIntents.length, intents: store.evalIntents });
});

app.get("/api/evals/latest", asyncRoute(async (_req, res) => {
  res.json({ latest: await store.run(() => store.getLatestEval()) });
}));

app.post("/api/evals/run", async (_req, res) => {
  try {
    const summary = await store.run(runEvalSuite);
    res.json(summary);
  } catch {
    res.status(500).json({ error: "Failed to run evals." });
  }
});

// ============================================================
// REMOTE STREAMABLE HTTP MCP SERVER (M3) at /mcp
// ============================================================
app.all("/mcp", asyncRoute(handleMcpRequest));

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found." });
});

const handleError: ErrorRequestHandler = (error: { status?: number }, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const status = error.status && error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error("Twiggy Genie request failed.");
  res.status(status).json({ error: status === 500 ? "Twiggy Genie could not service the request." : "Invalid request." });
};
app.use(handleError);

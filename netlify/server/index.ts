import { createServer, get } from "node:http";
import type { Config } from "@netlify/server";
import { transactState } from "../../db/index.ts";
import { app } from "../../server/app.ts";
import { store } from "../../server/store.ts";

store.usePersistence(transactState);

if (process.env.NETLIFY_DEV === "true") {
  // Netlify Dev sends unmatched asset requests here even with a server path filter.
  app.use((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.sendStatus(404);
      return;
    }

    const upstream = get({
      hostname: "localhost",
      port: 5173,
      path: req.originalUrl,
      method: req.method,
      headers: { accept: req.headers.accept ?? "*/*" },
    }, (response) => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
    });
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else res.sendStatus(502);
    });
    res.on("close", () => upstream.destroy());
  });
}

export const config: Config = { path: ["/api", "/api/*", "/mcp"] };
export default createServer(app);

/**
 * Vercel Node.js Function entry: wraps the Fastify app. vercel.json rewrites every path here.
 * The service is stateless, so it works fully on Vercel.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { buildApp } from "../src/app.js";
import { ConfigError } from "../src/config.js";

const ready = buildApp().then(async (app) => {
  await app.ready();
  return app;
});

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  let app: Awaited<typeof ready>;
  try {
    app = await ready;
  } catch (err) {
    // Unsafe production config (see src/config.ts): answer with the reason instead of serving open.
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: "misconfigured", message: err instanceof ConfigError ? err.message : "Server failed to start." }));
    return;
  }
  app.server.emit("request", req, res);
}

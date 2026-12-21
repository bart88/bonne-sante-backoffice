import { serve } from "@hono/node-server";
import { buildApp } from "./app.ts";

const built = buildApp();
await built.ready;
const { config } = built.ctx;

const server = serve({ fetch: built.app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`[server] Back office listening on http://${config.host}:${info.port} (${config.env}, providers: stub)`);
});

const purge = setInterval(() => built.auth.purgeExpired(), 10 * 60_000);
purge.unref();

function shutdown(signal: string) {
  console.log(`[server] ${signal} received, shutting down`);
  clearInterval(purge);
  server.close(() => {
    built.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { buildApp } from "./app.ts";

const built = buildApp();
await built.ready;
const { config } = built.ctx;
const dev = process.argv.includes("--dev") && config.env !== "production";

const api = getRequestListener(built.app.fetch);
const server = createServer();
if (dev) await (await import("./dev.ts")).serveWithVite(server, api);
else server.on("request", api);

server.listen(config.port, config.host, () => {
  console.log(`[server] Back office listening on http://${config.host}:${config.port} (${config.env}, providers: stub)`);
});

const purge = setInterval(() => built.auth.purgeExpired(), 10 * 60_000);
purge.unref();

function shutdown(signal: string) {
  console.log(`[server] ${signal} received, shutting down`);
  clearInterval(purge);
  if (dev) {
    // Open hot-reload sockets would hold server.close() up, and `node --watch` waits for us to exit.
    built.close();
    process.exit(0);
  }
  server.close(() => {
    built.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

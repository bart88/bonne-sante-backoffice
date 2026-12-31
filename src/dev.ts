import type { RequestListener, Server } from "node:http";
import { createServer as createVite } from "vite";

/**
 * Development only (`pnpm dev`): serves the UI from source with hot reload on the same port as the API.
 * Production serves the built files in dist/ instead (see app.ts).
 */
export async function serveWithVite(server: Server, api: RequestListener): Promise<void> {
  const vite = await createVite({
    server: { middlewareMode: true, hmr: { server } },
    appType: "spa",
    // The default loader writes a temporary copy of vite.config.ts, which `node --watch` sees as a change: it would restart forever.
    configLoader: "native",
  });
  server.on("request", (req, res) => {
    if (/^\/(api|hooks|health)([/?]|$)/.test(req.url ?? "")) void api(req, res);
    else vite.middlewares(req, res);
  });
}

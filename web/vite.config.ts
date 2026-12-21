import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";

// The API server (Hono) serves web/dist in production, so the browser only ever talks to one origin.
// In dev, Vite serves the UI with hot reload and proxies the API to the running back office.
const API = process.env.BACKOFFICE_URL ?? "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [solid()],
  build: { outDir: "dist", sourcemap: false, target: "es2023", cssCodeSplit: false },
  server: { port: 5173, proxy: { "/api": API, "/health": API } },
});

import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.ts";
import type { Config } from "./config.ts";
import { Db } from "./db.ts";
import { Crypto } from "./crypto.ts";
import { Audit } from "./audit.ts";
import { EventBus } from "./events.ts";
import { createProviders } from "./providers/index.ts";
import type { Providers } from "./providers/types.ts";
import { Auth } from "./auth.ts";
import { HttpError, Router } from "./http.ts";
import { createCoreModule } from "./features/core/index.ts";
import { COOKIE } from "./features/core/routes.ts";
import { featureModules } from "./features/index.ts";
import { ROLES } from "./roles.ts";
import type { App, AppContext, AppEnv, Module } from "./types.ts";
import { ZodError } from "zod";
import { randomUUID } from "node:crypto";

// The built web client (pnpm build). Override with WEB_DIR.
const PUBLIC_DIR = resolve(process.env.WEB_DIR ?? fileURLToPath(new URL("../dist", import.meta.url)));

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8",
};

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
  "connect-src 'self'", "font-src 'self'", "object-src 'none'", "base-uri 'none'",
  "form-action 'self'", "frame-ancestors 'none'",
].join("; ");

export interface BuiltApp {
  app: App;
  ctx: AppContext;
  auth: Auth;
  modules: Module[];
  /** Resolves once every module's init() has run. Await before serving traffic. */
  ready: Promise<void>;
  close(): void;
}

export interface BuildOptions {
  config?: Partial<Config>;
  providers?: Providers;
}

function hostOf(c: { req: { header(n: string): string | undefined } }): string {
  return (c.req.header("host") ?? "").split(":")[0]!.toLowerCase();
}

export function buildApp(opts: BuildOptions = {}): BuiltApp {
  const config = loadConfig(opts.config);
  const db = new Db(config.dbPath);
  const crypto = new Crypto(config.masterKey, config.masterKeyId, config.oldKeys, config.backupKey, config.staticKey);
  const audit = new Audit(db, crypto);
  const events = new EventBus();
  const providers = opts.providers ?? createProviders(config);
  const app: App = new Hono<AppEnv>();
  const ctx: AppContext = { config, db, crypto, audit, events, providers, app };
  const auth = new Auth(ctx);

  const moduleNames: string[] = [];
  const core = createCoreModule(auth, () => moduleNames);
  const modules: Module[] = [core, ...featureModules];
  moduleNames.push(...featureModules.map((m) => m.name));

  // ---- migrations -------------------------------------------------------------
  for (const m of modules) db.migrate(m.name, m.migrations);

  // ---- global middleware ----------------------------------------------------
  app.use("*", async (c, next) => {
    c.set("requestId", randomUUID().slice(0, 8));
    c.set("user", null);
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
    c.header("Cross-Origin-Opener-Policy", "same-origin");
    c.header("Permissions-Policy", "bluetooth=(self), camera=(), microphone=(), geolocation=()");
    c.header("Content-Security-Policy", CSP);
    if (config.env === "production") c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    const p = new URL(c.req.url).pathname;
    if (p.startsWith("/api") || p.startsWith("/hooks")) c.header("Cache-Control", "no-store");
  });

  // Optional host separation: admin UI + API on one hostname, webhooks on another.
  app.use("*", async (c, next) => {
    const p = new URL(c.req.url).pathname;
    if (p === "/health") return next();
    const host = hostOf(c);
    const isHook = p.startsWith("/hooks/");
    if (config.hooksHost && isHook && host !== config.hooksHost) return c.json({ error: { code: "not_found", message: "Not found" } }, 404);
    if (config.hooksHost && !isHook && host === config.hooksHost) return c.json({ error: { code: "not_found", message: "Not found" } }, 404);
    if (config.adminHost && !isHook && host !== config.adminHost) return c.json({ error: { code: "not_found", message: "Not found" } }, 404);
    return next();
  });

  app.use("/api/*", bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ error: { code: "too_large", message: "Request too large" } }, 413) }));
  app.use("/hooks/*", bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ error: { code: "too_large", message: "Request too large" } }, 413) }));

  // Session resolution (cookie or Bearer) + CSRF defence for cookie-authenticated writes.
  app.use("/api/*", async (c, next) => {
    const bearer = c.req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
    const cookieToken = (c.req.header("cookie") ?? "").split(/;\s*/).map((s) => s.split("=")).find(([k]) => k === COOKIE)?.[1];
    const token = bearer ?? cookieToken;
    if (token) {
      const user = auth.resolveSession(token);
      if (user) c.set("user", user);
      if (user && !bearer && !["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
        const origin = c.req.header("origin");
        if (origin) {
          const reqHost = c.req.header("host");
          let originHost = "";
          try { originHost = new URL(origin).host; } catch { /* ignore */ }
          if (originHost !== reqHost) throw new HttpError(403, "bad_origin", "Cross-origin request blocked");
        }
      }
    }
    await next();
  });

  // ---- routes -------------------------------------------------------------------
  app.get("/health", (c) => c.json({ ok: true }));

  for (const m of modules) {
    const router = new Router(app, m.name, { trustProxy: config.trustProxy });
    router.mount(m.routes(ctx));
    if (config.env !== "production" && m.devRoutes) router.mount(m.devRoutes(ctx));
    m.hooks?.(ctx, app);
  }

  app.all("/api/*", (c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));
  app.all("/hooks/*", (c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));

  // Static web client: the Vite build output. Hashed files under /assets are immutable.
  app.get("*", async (c) => {
    const urlPath = decodeURIComponent(new URL(c.req.url).pathname);
    const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
    const full = normalize(join(PUBLIC_DIR, rel));
    if (full !== PUBLIC_DIR && !full.startsWith(PUBLIC_DIR + sep)) return c.text("Not found", 404);
    try {
      const s = await stat(full);
      if (!s.isFile()) return c.text("Not found", 404);
      const body = await readFile(full);
      return new Response(body, {
        headers: {
          "Content-Type": MIME[extname(full)] ?? "application/octet-stream",
          "Cache-Control": urlPath.startsWith("/assets/") && config.env === "production" ? "public, max-age=31536000, immutable" : "no-cache",
        },
      });
    } catch {
      return c.text("Not found", 404);
    }
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ error: { code: err.code, message: err.message } }, err.status as 400);
    }
    if (err instanceof ZodError) {
      return c.json({ error: { code: "validation", message: "Invalid request", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) } }, 400);
    }
    // Never log err.message: it may contain customer data.
    console.error(`[error] ${c.get("requestId")} ${err instanceof Error ? err.name : "unknown"} on ${c.req.method} ${new URL(c.req.url).pathname}`);
    return c.json({ error: { code: "internal", message: "Something went wrong", requestId: c.get("requestId") } }, 500);
  });

  // ---- module init (seed defaults) ---------------------------------------------
  const ready = (async () => {
    for (const m of modules) await m.init?.(ctx);
  })();

  // Validate that every permission a module declares is reachable by some role.
  for (const m of modules) {
    for (const p of m.permissions) {
      const ok = Object.values(ROLES).some((pats) => pats.some((pat) => pat === "*" || pat === p || (pat.endsWith(":*") && p.startsWith(pat.slice(0, -1)))));
      if (!ok) throw new Error(`permission ${p} (module ${m.name}) is not granted to any role`);
    }
  }

  const built: BuiltApp = {
    app, ctx, auth, modules, ready,
    close() { db.close(); },
  };
  return built;
}

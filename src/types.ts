import type { Hono } from "hono";
import type { Config } from "./config.ts";
import type { Db, Migration } from "./db.ts";
import type { Crypto } from "./crypto.ts";
import type { Audit } from "./audit.ts";
import type { EventBus } from "./events.ts";
import type { Providers } from "./providers/types.ts";
import type { RouteMap } from "./http.ts";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
  sessionId: string;
  /** True until the user enrolls TOTP when REQUIRE_TOTP is on. Restricted sessions can only reach "session" routes. */
  restricted: boolean;
}

export type AppEnv = { Variables: { user: SessionUser | null; requestId: string } };
export type App = Hono<AppEnv>;

export interface AppContext {
  config: Config;
  db: Db;
  crypto: Crypto;
  audit: Audit;
  events: EventBus;
  providers: Providers;
  /** Registry used by the Router to build /api/openapi.json. */
  app: App;
}

/** A column holding envelope-encrypted data. Listed so key rotation can find it. */
export interface EncryptedColumn {
  table: string;
  column: string;
  /** Column that holds the row id used in the AAD. Default "id". */
  idColumn?: string;
}

export interface Module {
  name: string;
  /** Permissions this module introduces (documentation + validated against ROLES in tests). */
  permissions: string[];
  migrations: Migration[];
  encrypted?: EncryptedColumn[];
  /** JSON API routes, keyed "GET /api/orders/{id}". */
  routes(ctx: AppContext): RouteMap;
  /** Extra routes for simulating third parties. Never mounted in production. */
  devRoutes?(ctx: AppContext): RouteMap;
  /** Unauthenticated, signature-verified webhook routes. Mounted under /hooks. */
  hooks?(ctx: AppContext, app: App): void;
  /** Called after migrations (seed default rows etc). Must be idempotent. */
  init?(ctx: AppContext): void | Promise<void>;
}

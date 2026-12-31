import type { Context } from "hono";
import type { output, ZodType, ZodUnknown } from "zod";
import type { App, SessionUser } from "./types.ts";
import { can } from "./roles.ts";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (message: string, code = "bad_request") => new HttpError(400, code, message);
export const unauthorized = (message = "Authentication required", code = "unauthorized") => new HttpError(401, code, message);
export const forbidden = (message = "Not allowed", code = "forbidden") => new HttpError(403, code, message);
export const notFound = (message = "Not found") => new HttpError(404, "not_found", message);
export const conflict = (message: string, code = "conflict") => new HttpError(409, code, message);

/**
 * perm:
 *   null      public (no login)
 *   "session" any logged-in user, including a TOTP-restricted session
 *   "x:y"     a permission checked against the user's role
 */
export type Perm = string | null;

export interface HandlerArgs<P, Q, B> {
  c: Context;
  /** Non-null for every route except public ones. */
  user: SessionUser;
  params: P;
  query: Q;
  body: B;
  ip: string;
}

/** One entry of a route map. The schemas validate requests, and give the browser its types (see src/ui/api). */
export interface Route<P extends ZodType = any, Q extends ZodType = any, B extends ZodType = any, R extends ZodType = any> {
  perm: Perm;
  params?: P;
  query?: Q;
  body?: B;
  response?: R;
  status?: number;
  handler: (args: HandlerArgs<output<P>, output<Q>, output<B>>) => unknown;
}

/** Keyed by method and path, e.g. "GET /api/orders/{id}". */
export type RouteMap = Record<string, Route>;

/** Identity function: exists so each handler's arguments are inferred from its schemas. */
export function route<P extends ZodType = ZodUnknown, Q extends ZodType = ZodUnknown, B extends ZodType = ZodUnknown, R extends ZodType = ZodUnknown>(
  def: Route<P, Q, B, R>,
): Route<P, Q, B, R> {
  return def;
}

export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = c.req.header("x-forwarded-for");
    if (xff) return xff.split(",")[0]!.trim();
  }
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? "unknown";
}

/** Registers a feature's JSON routes: permission check, then validation, then the handler. */
export function mountRoutes(app: App, routes: RouteMap, opts: { trustProxy: boolean }): void {
  for (const [key, def] of Object.entries(routes)) {
    const [method, path] = key.split(" ") as [string, string];
    app.on(method, path.replace(/\{(\w+)\}/g, ":$1"), async (c) => {
      const user = c.get("user");
      if (def.perm !== null) {
        if (!user) throw unauthorized();
        if (def.perm !== "session") {
          if (user.restricted) throw forbidden("Set up two-factor authentication to continue", "totp_enrollment_required");
          if (!can(user.role, def.perm)) throw forbidden();
        }
      }
      const rawQuery = Object.fromEntries(new URL(c.req.url).searchParams);
      const params = def.params ? def.params.parse(c.req.param()) : c.req.param();
      const query = def.query ? def.query.parse(rawQuery) : rawQuery;
      const body = def.body ? def.body.parse(await readJson(c)) : undefined;
      const out = await def.handler({ c, user: user as SessionUser, params, query, body, ip: clientIp(c, opts.trustProxy) });
      if (out instanceof Response) return out;
      const result = out ?? { ok: true };
      // Contract check: outside production every declared response schema is enforced, so the types the
      // browser code compiles against cannot drift from what handlers really return.
      if (def.response && process.env.NODE_ENV !== "production") {
        const checked = def.response.safeParse(result);
        if (!checked.success) {
          throw new HttpError(500, "response_contract_violation", `${key}: ${checked.error.issues.slice(0, 3).map((i: { path: PropertyKey[]; message: string }) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
        }
      }
      return c.json(result, (def.status ?? 200) as 200);
    });
  }
}

async function readJson(c: Context): Promise<unknown> {
  if (!(c.req.header("content-type") ?? "").includes("application/json")) throw badRequest("Content-Type must be application/json", "unsupported_media_type");
  try {
    return await c.req.json();
  } catch {
    throw badRequest("Invalid JSON body", "invalid_json");
  }
}

export function pageParams(query: { limit?: string; offset?: string }, maxLimit = 200) {
  const limit = Math.min(Math.max(Number(query.limit ?? 50) || 50, 1), maxLimit);
  const offset = Math.max(Number(query.offset ?? 0) || 0, 0);
  return { limit, offset };
}

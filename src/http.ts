import type { Context } from "hono";
import { z } from "zod";
import type { ZodType, ZodUnknown } from "zod";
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

type Method = "get" | "post" | "put" | "patch" | "delete";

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

export interface RouteDef<P = any, Q = any, B = any> {
  method: Method;
  path: string;
  perm: Perm;
  summary: string;
  params?: ZodType<P>;
  query?: ZodType<Q>;
  body?: ZodType<B>;
  response?: ZodType;
  status?: number;
  handler: (args: HandlerArgs<P, Q, B>) => unknown | Promise<unknown>;
}

/** One entry of a route map. The schemas validate requests, and give the browser its types (see src/ui/api). */
export interface Route<P extends ZodType = any, Q extends ZodType = any, B extends ZodType = any, R extends ZodType = any> {
  perm: Perm;
  summary: string;
  params?: P;
  query?: Q;
  body?: B;
  response?: R;
  status?: number;
  handler: (args: HandlerArgs<z.output<P>, z.output<Q>, z.output<B>>) => unknown;
}

/** Keyed by method and path, e.g. "GET /api/orders/{id}". */
export type RouteMap = Record<string, Route>;

/** Identity function: exists so each handler's arguments are inferred from its schemas. */
export function route<P extends ZodType = ZodUnknown, Q extends ZodType = ZodUnknown, B extends ZodType = ZodUnknown, R extends ZodType = ZodUnknown>(
  def: Route<P, Q, B, R>,
): Route<P, Q, B, R> {
  return def;
}

export interface RouteDoc {
  method: Method;
  path: string;
  perm: Perm;
  summary: string;
  tag: string;
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
  response?: ZodType;
  status: number;
}

export const apiDocs = new WeakMap<App, RouteDoc[]>();

export function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = c.req.header("x-forwarded-for");
    if (xff) return xff.split(",")[0]!.trim();
  }
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? "unknown";
}

/** Registers JSON routes with validation, permission checks and OpenAPI docs. */
export class Router {
  private app: App;
  private tag: string;
  private prefix: string;
  private trustProxy: boolean;

  constructor(app: App, tag: string, opts: { prefix?: string; trustProxy?: boolean } = {}) {
    this.app = app;
    this.tag = tag;
    this.prefix = opts.prefix ?? "/api";
    this.trustProxy = opts.trustProxy ?? false;
    if (!apiDocs.has(app)) apiDocs.set(app, []);
  }

  add<P, Q, B>(def: RouteDef<P, Q, B>): void {
    const full = this.prefix + def.path;
    apiDocs.get(this.app)!.push({
      method: def.method, path: full, perm: def.perm, summary: def.summary, tag: this.tag,
      params: def.params, query: def.query, body: def.body, response: def.response, status: def.status ?? 200,
    });

    this.app.on(def.method.toUpperCase(), full, async (c) => {
      const user = c.get("user");
      if (def.perm !== null) {
        if (!user) throw unauthorized();
        if (def.perm !== "session") {
          if (user.restricted) throw forbidden("Set up two-factor authentication to continue", "totp_enrollment_required");
          if (!can(user.role, def.perm)) throw forbidden();
        }
      }
      const params = def.params ? def.params.parse(c.req.param()) : (c.req.param() as P);
      const rawQuery = Object.fromEntries(new URL(c.req.url).searchParams);
      const query = def.query ? def.query.parse(rawQuery) : (rawQuery as Q);
      let body = undefined as B;
      if (def.body) {
        const ct = c.req.header("content-type") ?? "";
        if (!ct.includes("application/json")) throw badRequest("Content-Type must be application/json", "unsupported_media_type");
        let json: unknown;
        try {
          json = await c.req.json();
        } catch {
          throw badRequest("Invalid JSON body", "invalid_json");
        }
        body = def.body.parse(json);
      }
      const out = await def.handler({ c, user: user as SessionUser, params, query, body, ip: clientIp(c, this.trustProxy) });
      if (out instanceof Response) return out;
      const result = out ?? { ok: true };
      // Contract check: outside production every declared response schema is enforced, so the OpenAPI
      // document (and the web client's generated types) cannot drift from what handlers really return.
      if (def.response && process.env.NODE_ENV !== "production") {
        const checked = def.response.safeParse(result);
        if (!checked.success) {
          throw new HttpError(500, "response_contract_violation", `${def.method.toUpperCase()} ${full}: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
        }
      }
      return c.json(result, (def.status ?? 200) as 200);
    });
  }

  /** Mounts a feature's route map. */
  mount(routes: RouteMap): void {
    for (const [key, def] of Object.entries(routes)) {
      const [method, path] = key.split(" ") as [string, string];
      this.add({ ...def, method: method.toLowerCase() as Method, path: path.slice(this.prefix.length).replace(/\{(\w+)\}/g, ":$1") });
    }
  }
}

/**
 * JSON Schema for a zod type. zod emits recursive/shared definitions under a local `$defs`; an OpenAPI
 * document needs them under components, so they are hoisted (and their refs rewritten) into `components`.
 */
function schemaOf(s: ZodType | undefined, io: "input" | "output" = "input", components?: Record<string, unknown>, name = "schema") {
  if (!s) return undefined;
  let json: any;
  try {
    json = z.toJSONSchema(s, { unrepresentable: "any", io });
  } catch {
    return {};
  }
  if (!components) return json;
  const defs: Record<string, unknown> = json.$defs ?? {};
  delete json.$defs;
  // Named schemas (.meta({ id })) are shared components under their bare id; anonymous ones are per-operation.
  const defName = (k: string) => (k.startsWith("__schema") ? `${name}_${k}` : k);
  const rewrite = (node: any): any => {
    if (Array.isArray(node)) return node.map(rewrite);
    if (node && typeof node === "object") {
      const out: any = {};
      for (const [k, v] of Object.entries(node)) {
        if (k === "$ref" && typeof v === "string") {
          if (v === "#") out[k] = `#/components/schemas/${name}`;
          else if (v.startsWith("#/$defs/")) out[k] = `#/components/schemas/${defName(v.slice(8))}`;
          else out[k] = v;
        } else out[k] = rewrite(v);
      }
      return out;
    }
    return node;
  };
  for (const [k, v] of Object.entries(defs)) components[defName(k)] = rewrite(v);
  const root = rewrite(json);
  if (JSON.stringify(root).includes(`#/components/schemas/${name}"`)) {
    components[name] = root;
    return { $ref: `#/components/schemas/${name}` };
  }
  return root;
}

export function buildOpenApi(app: App) {
  const paths: Record<string, any> = {};
  const components: Record<string, unknown> = {};
  for (const d of apiDocs.get(app) ?? []) {
    const oaPath = d.path.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
    const parameters: any[] = [];
    for (const name of [...oaPath.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])) {
      parameters.push({ name, in: "path", required: true, schema: { type: "string" } });
    }
    const q = schemaOf(d.query) as any;
    for (const [name, schema] of Object.entries(q?.properties ?? {})) {
      parameters.push({ name, in: "query", required: (q.required ?? []).includes(name), schema });
    }
    const opName = `${d.method}_${oaPath.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "")}`;
    const body = schemaOf(d.body, "input", components, `${opName}_body`);
    const resp = schemaOf(d.response, "output", components, `${opName}_response`);
    (paths[oaPath] ??= {})[d.method] = {
      tags: [d.tag],
      summary: d.summary,
      ...(d.perm ? { description: d.perm === "session" ? "Requires a login." : `Requires permission \`${d.perm}\`.` } : { description: "Public." }),
      parameters,
      ...(body ? { requestBody: { required: true, content: { "application/json": { schema: body } } } } : {}),
      responses: {
        [String(d.status)]: { description: "OK", ...(resp ? { content: { "application/json": { schema: resp } } } : {}) },
        "400": { description: "Validation error" },
        ...(d.perm ? { "401": { description: "Not logged in" }, "403": { description: "Not allowed" } } : {}),
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Bonne Santé Back Office API", version: "0.1.0" },
    servers: [{ url: "/" }],
    components: { schemas: components, securitySchemes: { cookie: { type: "apiKey", in: "cookie", name: "bo_session" }, bearer: { type: "http", scheme: "bearer" } } },
    security: [{ cookie: [] }, { bearer: [] }],
    paths,
  };
}

export function pageParams(query: { limit?: string; offset?: string }, maxLimit = 200) {
  const limit = Math.min(Math.max(Number(query.limit ?? 50) || 50, 1), maxLimit);
  const offset = Math.max(Number(query.offset ?? 0) || 0, 0);
  return { limit, offset };
}

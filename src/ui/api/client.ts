import type { Init, Json, KeyOf, PathsOf } from "./types";

/** Every non-2xx response becomes an ApiError carrying the server's stable `code`. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: { path?: string; message: string }[] | undefined;
  constructor(status: number, code: string, message: string, issues?: { path?: string; message: string }[]) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

let unauthorizedHandler: (() => void) | undefined;
/** Called when any request gets a 401 (session expired): the shell shows the login page. */
export function onUnauthorized(fn: () => void): void {
  unauthorizedHandler = fn;
}

type Result<D> = { data?: D; error?: unknown; response: Response };
interface AnyInit { params?: { path?: Record<string, string>; query?: Record<string, unknown> }; body?: unknown }

async function send(method: string, path: string, init: AnyInit = {}): Promise<Result<unknown>> {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(init.params?.query ?? {})) if (v !== undefined && v !== null) query.set(k, String(v));
  const url = path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(init.params?.path?.[name] ?? ""));
  const response = await fetch(query.size ? `${url}?${query}` : url, {
    method, credentials: "same-origin",
    ...(init.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
  });
  if (response.ok) return { data: await response.json(), response };
  return { error: await response.json().catch(() => undefined), response };
}

const verb = <M extends string>(method: M) =>
  <P extends PathsOf<M>>(path: P, ...[init]: {} extends Init<KeyOf<M, P>> ? [init?: Init<KeyOf<M, P>>] : [init: Init<KeyOf<M, P>>]) =>
    send(method, path, init as AnyInit | undefined) as Promise<Result<Json<KeyOf<M, P>>>>;

/** Typed client: paths, params, bodies and responses come straight from the server's route maps. */
export const http = { GET: verb("GET"), POST: verb("POST"), PUT: verb("PUT"), PATCH: verb("PATCH"), DELETE: verb("DELETE") };

/**
 * Unwraps a result: returns the typed `data` or throws ApiError.
 *   const { orders } = await call(http.GET("/api/orders", { params: { query: { limit: 50 } } }));
 */
export async function call<D>(request: Promise<Result<D>>): Promise<D> {
  let result: Result<D>;
  try {
    result = await request;
  } catch {
    throw new ApiError(0, "network", "Cannot reach the server");
  }
  if (!result.response.ok) {
    const e = (result.error as { error?: { code?: string; message?: string; issues?: { path?: string; message: string }[] } } | undefined)?.error ?? {};
    const err = new ApiError(result.response.status, e.code ?? "error", e.message ?? `Request failed (${result.response.status})`, e.issues);
    if (result.response.status === 401 && err.code === "unauthorized") unauthorizedHandler?.();
    throw err;
  }
  return result.data as D;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError && e.issues?.length) return e.issues.map((i) => (i.path ? i.path + ": " : "") + i.message).join("; ");
  return e instanceof Error ? e.message : "Something went wrong";
}

/** Fetches raw bytes (print jobs). Same-origin cookies carry the session. */
export async function fetchBytes(path: string): Promise<Uint8Array> {
  const res = await fetch(path, { credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, "error", `Request failed (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

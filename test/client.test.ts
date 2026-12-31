import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { ApiError, call, http, onUnauthorized } from "../src/ui/api/client.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function stub(status: number, body: unknown) {
  const seen: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), init: init! }); return typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status }); };
  return seen;
}

test("client fills path params, skips undefined query values and sends JSON", async () => {
  const seen = stub(200, { ok: true });
  await call(http.GET("/api/orders", { params: { query: { status: undefined, q: "a b&c", limit: "50" } } }));
  assert.equal(seen[0]!.url, "/api/orders?q=a+b%26c&limit=50");
  assert.equal(seen[0]!.init.body, undefined);
  await call(http.PATCH("/api/orders/{id}", { params: { path: { id: "x/../y" } }, body: { notes: "hi" } }));
  assert.equal(seen[1]!.url, "/api/orders/x%2F..%2Fy");
  assert.equal(seen[1]!.init.method, "PATCH");
  assert.equal(seen[1]!.init.body, '{"notes":"hi"}');
});

test("client turns failures into ApiError and reports an ended session", async () => {
  let ended = 0;
  onUnauthorized(() => { ended++; });
  stub(409, { error: { code: "order_closed", message: "Closed" } });
  await assert.rejects(call(http.GET("/api/auth/me")), (e) => e instanceof ApiError && e.status === 409 && e.code === "order_closed" && e.message === "Closed");
  stub(502, "<html>bad gateway</html>");
  await assert.rejects(call(http.GET("/api/auth/me")), (e) => e instanceof ApiError && e.status === 502 && e.code === "error");
  globalThis.fetch = async () => { throw new TypeError("offline"); };
  await assert.rejects(call(http.GET("/api/auth/me")), (e) => e instanceof ApiError && e.code === "network");
  assert.equal(ended, 0);
  stub(401, { error: { code: "unauthorized", message: "Authentication required" } });
  await assert.rejects(call(http.GET("/api/auth/me")));
  assert.equal(ended, 1);
});

/** Never runs: `pnpm typecheck` fails if any of these mistakes stops being an error. */
export async function typeChecks() {
  const { order } = await call(http.GET("/api/orders/{id}", { params: { path: { id: "1" } } }));
  const cents: number = order.totalCents;
  void cents;
  // @ts-expect-error unknown response field
  void order.nope;
  // @ts-expect-error unknown path
  void http.GET("/api/nope");
  // @ts-expect-error wrong method
  void http.DELETE("/api/orders");
  // @ts-expect-error missing path params
  void http.GET("/api/orders/{id}");
  // @ts-expect-error missing body
  void http.POST("/api/batches");
  // @ts-expect-error wrong body value
  void http.POST("/api/orders/{id}/status", { params: { path: { id: "1" } }, body: { status: "nope" } });
  // @ts-expect-error unknown query option
  void http.GET("/api/orders", { params: { query: { stauts: "new" } } });
  // @ts-expect-error a template block with an unknown type
  void http.POST("/api/print/preview", { body: { kind: "order", entityId: "1", template: { widthChars: 42, blocks: [{ type: "nope" }] } } });
}

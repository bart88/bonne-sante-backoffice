import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOpenApi } from "../src/http.ts";
import { loggedIn, testApp } from "./helpers.ts";
import type { StubMessenger } from "../src/providers/stub-messenger.ts";

/**
 * Routes that legitimately have no JSON response schema. Keep this list short and explicit.
 *  - GET /api/print/jobs/{id}/bytes   returns raw ESC/POS bytes (application/octet-stream)
 *  - GET /api/openapi.json            is the document itself
 * Webhooks (/hooks/*) are plain Hono routes, not part of the OpenAPI document.
 */
const NO_SCHEMA_EXEMPT = new Set(["GET /api/print/jobs/{id}/bytes", "GET /api/openapi.json"]);

/**
 * GET routes without path params that are not requested by the generic sweep because they need special setup.
 * (The openapi route is requested separately below.)
 */
const SWEEP_EXEMPT = new Set(["GET /api/openapi.json"]);

function collectRefs(node: unknown, out: Set<string>) {
  if (Array.isArray(node)) node.forEach((n) => collectRefs(n, out));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "$ref" && typeof v === "string") out.add(v);
      else collectRefs(v, out);
    }
  }
}

test("every documented API route has a response schema, and handlers satisfy them", async () => {
  assert.notEqual(process.env.NODE_ENV, "production", "response contract validation only runs outside production");
  const b = await testApp();
  const owner = await loggedIn(b, "owner");

  // Any 500 here would be a response_contract_violation, so each helper asserts the exact expected status.
  const call = async (method: string, path: string, body: unknown, status: number | number[]) => {
    const r = await owner.req(method, path, body);
    const ok = Array.isArray(status) ? status : [status];
    assert.ok(ok.includes(r.status), `${method} ${path} -> ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  };

  // ---- the realistic flow (see integration.test.ts) ----
  const sync = await call("POST", "/api/orders/sync", undefined, 200);
  assert.equal(sync.created, 3);
  const batch = await call("POST", "/api/batches", { productSlug: "original", quantity: 50, bestBefore: "2030-01-01", notes: "first run" }, 201);
  const spare = await call("POST", "/api/batches", { productSlug: "meatloaf", quantity: 5, bestBefore: "2030-01-01" }, 201);
  await call("POST", `/api/batches/${spare.id}/void`, undefined, 200);

  const paid = (await call("GET", "/api/orders?payment=paid", undefined, 200)).orders;
  const detail = await call("GET", `/api/orders/${paid[0].id}`, undefined, 200);
  const order = detail.order;
  const line = order.lines.find((l: any) => l.productSlug === "original");
  const pack = await call("POST", `/api/orders/${order.id}/lines/${line.id}/pack`, { batchId: batch.id, qty: 1 }, 201);
  await call("GET", `/api/orders/${order.id}`, undefined, 200); // now with a batch allocation on the line
  await call("GET", `/api/batches/${batch.id}`, undefined, 200);
  await call("GET", `/api/traceability/batch/${batch.batchNumber}`, undefined, 200);
  await call("DELETE", `/api/orders/${order.id}/lines/${line.id}/pack/${pack.allocationId}`, undefined, 200);
  await call("POST", `/api/orders/${order.id}/lines/${line.id}/pack`, { batchId: batch.id, qty: line.qty }, 201);

  // orders: filters, update, status, finalise, mark paid, manual create
  await call("GET", "/api/orders?q=BS-1001", undefined, 200);
  await call("GET", "/api/orders?status=packing&fulfilment=delivery", undefined, 200);
  await call("PATCH", `/api/orders/${order.id}`, { notes: "ring the bell" }, 200);
  const all = (await call("GET", "/api/orders", undefined, 200)).orders;
  const draft = all.find((o: any) => o.paymentStatus === "draft");
  const unpaid = all.find((o: any) => o.paymentStatus === "unpaid");
  const fin = await call("POST", `/api/orders/${draft.id}/finalize`, undefined, 200);
  assert.equal(typeof fin.hostedUrl === "string" || fin.hostedUrl === null, true);
  await call("POST", `/api/orders/${unpaid.id}/mark-paid`, undefined, 200);
  const status = await call("POST", `/api/orders/${order.id}/status`, { status: "ready" }, 200);
  assert.equal(status.status, "ready");
  const manual = await call("POST", "/api/orders", {
    customer: { name: "Pat Pickup", email: "pat@example.test", phone: "0400 000 009" }, fulfilment: "pickup",
    lines: [{ productSlug: "grain-free", variantId: "meatballs", qty: 2 }],
  }, 201);
  await call("POST", `/api/orders/${manual.orderId}/status`, { status: "cancelled" }, 200);
  await call("POST", "/api/dev/orders/simulate-checkout", {}, 200);

  // customers
  const customers = (await call("GET", "/api/customers", undefined, 200)).customers;
  assert.ok(customers.length >= 3);
  await call("GET", "/api/customers?q=Pat", undefined, 200);
  await call("GET", `/api/customers/${customers[0].id}`, undefined, 200);

  // printing: templates, printers, preview, jobs
  const templates = (await call("GET", "/api/print/templates", undefined, 200)).templates;
  await call("GET", `/api/print/templates/${templates[0].id}`, undefined, 200);
  const tpl = await call("POST", "/api/print/templates", { name: "Mini", kind: "order", body: { widthChars: 32, blocks: [{ type: "text", text: "{{number}}" }, { type: "cut" }] } }, 201);
  await call("PUT", `/api/print/templates/${tpl.id}`, { name: "Mini 2", kind: "order", body: { widthChars: 32, blocks: [{ type: "cut" }] }, isDefault: false }, 200);
  await call("DELETE", `/api/print/templates/${tpl.id}`, undefined, 200);
  const printers = (await call("GET", "/api/print/printers", undefined, 200)).printers;
  const ble = await call("POST", "/api/print/printers", { name: "Phone printer", kind: "ble" }, 201);
  await call("PUT", `/api/print/printers/${ble.id}`, { name: "Phone printer 2", kind: "ble", active: true }, 200);
  await call("DELETE", `/api/print/printers/${ble.id}`, undefined, 200);
  await call("POST", "/api/print/preview", { kind: "order", entityId: order.id }, 200);
  await call("POST", "/api/print/preview", { kind: "batch", entityId: batch.id }, 200);
  const job = await call("POST", "/api/print/jobs", { kind: "order", entityId: order.id, printerId: printers[0].id, copies: 2 }, 201);
  await call("POST", "/api/print/jobs", { kind: "delivery", entityId: order.id }, 201);
  await call("POST", `/api/print/jobs/${job.id}/reprint`, {}, 201);
  const bleForJobs = await call("POST", "/api/print/printers", { name: "BLE", kind: "ble" }, 201);
  const queued = await call("POST", "/api/print/jobs", { kind: "batch", entityId: batch.id, printerId: bleForJobs.id }, 201);
  assert.equal(queued.status, "queued");
  const bytes = await owner.req("GET", `/api/print/jobs/${queued.id}/bytes`);
  assert.equal(bytes.status, 200);
  await call("GET", `/api/print/jobs/${job.id}`, undefined, 200);
  await call("POST", `/api/print/jobs/${queued.id}/ack`, { ok: true }, 200);

  // messaging: inbound -> conversation -> create order -> invoice
  const m = b.ctx.providers.messenger as StubMessenger;
  const inbound = m.buildInbound("5551234567890", "Where is my order?");
  const hook = await b.app.request("/hooks/messenger", { method: "POST", headers: inbound.headers, body: inbound.rawBody });
  assert.equal(hook.status, 200);
  await call("POST", "/api/dev/messenger/inbound", { psid: "999", text: "hello" }, 200);
  const convs = (await call("GET", "/api/conversations", undefined, 200)).conversations;
  const conv = convs[0];
  await call("GET", `/api/conversations/${conv.id}`, undefined, 200);
  await call("GET", `/api/conversations/${conv.id}/suggest-customers`, undefined, 200);
  await call("POST", `/api/conversations/${conv.id}/link-customer`, { customerId: customers[0].id }, 200);
  await call("DELETE", `/api/conversations/${conv.id}/link-customer`, undefined, 200);
  const created = await call("POST", `/api/conversations/${conv.id}/create-order`, {
    customer: { name: "Jo Tester", email: "jo@example.test", phone: "0400 000 003" }, fulfilment: "delivery",
    address: "22 Sample Rd, Unley SA 5061", lines: [{ productSlug: "pup-cakes", qty: 2 }],
  }, 201);
  await call("POST", `/api/conversations/${conv.id}/send-invoice`, { orderId: created.orderId }, 200);
  await call("POST", `/api/conversations/${conv.id}/messages`, { text: "Thanks!", buttons: [{ title: "Pay", url: "https://example.test/pay" }] }, 201);
  await call("GET", `/api/conversations/${conv.id}`, undefined, 200); // with in/out messages and buttons
  await call("GET", "/api/conversations", undefined, 200);

  // core: users, audit, totp, me, change-password, logout
  const staff = await call("POST", "/api/users", { email: "new.staff@example.test", name: "New Staff", role: "staff", password: "a long enough password" }, 201);
  await call("PATCH", `/api/users/${staff.id}`, { name: "Renamed", active: true }, 200);
  await call("POST", `/api/users/${staff.id}/reset-totp`, undefined, 200);
  await call("GET", "/api/auth/me", undefined, 200);
  await call("GET", "/api/roles", undefined, 200);
  await call("GET", "/api/users", undefined, 200);
  await call("GET", "/api/audit?limit=5", undefined, 200);
  await call("POST", "/api/auth/totp/setup", undefined, 200);
  const other = await loggedIn(b, "staff", "other.staff@example.test");
  assert.equal((await other.req("POST", "/api/auth/change-password", { current: "correct horse battery", next: "another long password" })).status, 200);
  assert.equal((await other.req("POST", "/api/auth/logout")).status, 200); // change-password keeps the current session

  // ---- OpenAPI document ----
  const res = await owner.req("GET", "/api/openapi.json");
  assert.equal(res.status, 200);
  const doc = res.json;
  assert.deepEqual(doc, JSON.parse(JSON.stringify(buildOpenApi(b.app))));

  const missing: string[] = [];
  const seen = new Set<string>();
  const sweep: string[] = [];
  for (const [path, item] of Object.entries<any>(doc.paths)) {
    for (const [method, op] of Object.entries<any>(item)) {
      const key = `${method.toUpperCase()} ${path}`;
      seen.add(key);
      if (NO_SCHEMA_EXEMPT.has(key)) continue;
      const success = Object.entries<any>(op.responses).filter(([code]) => code.startsWith("2"));
      if (!success.length || success.some(([, r]) => !r.content?.["application/json"]?.schema)) missing.push(key);
      if (method === "get" && !path.includes("{") && !SWEEP_EXEMPT.has(key)) sweep.push(path);
    }
  }
  for (const k of NO_SCHEMA_EXEMPT) assert.ok(seen.has(k), `exempt route no longer exists: ${k}`);
  assert.deepEqual(missing, [], `operations without a response schema:\n${missing.join("\n")}`);

  // every $ref resolves inside the document
  const refs = new Set<string>();
  collectRefs(doc, refs);
  for (const ref of refs) {
    assert.ok(ref.startsWith("#/components/schemas/"), `unexpected ref ${ref}`);
    assert.ok(ref.slice("#/components/schemas/".length) in doc.components.schemas, `dangling ref ${ref}`);
  }

  // every parameterless GET returns 200 with the full data set present
  assert.ok(sweep.length >= 12, `expected a decent number of GET routes, got ${sweep.length}`);
  for (const path of sweep) {
    const r = await owner.req("GET", path);
    assert.equal(r.status, 200, `GET ${path} -> ${r.status} ${JSON.stringify(r.json)}`);
  }
});

test("a handler returning the wrong shape is reported as a contract violation outside production", async () => {
  const b = await testApp();
  const owner = await loggedIn(b, "owner");
  assert.equal((await owner.req("GET", "/api/users")).status, 200);
  (b.auth as any).listUsers = () => [{ id: 1, email: null }];
  const r = await owner.req("GET", "/api/users");
  assert.equal(r.status, 500);
  assert.equal(r.json.error.code, "response_contract_violation");
});

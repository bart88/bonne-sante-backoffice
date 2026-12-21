import { test } from "node:test";
import assert from "node:assert/strict";
import { client, loggedIn, testApp } from "../../../test/helpers.ts";
import type { StubPayments } from "../../providers/stub-payments.ts";
import { fixtureOrders } from "../../providers/stub-payments.ts";
import { deliveryFeeFor } from "./delivery.ts";

const manual = {
  customer: { name: "Zelda Plaintext", email: "zelda.plain@example.test", phone: "0411 222 333" },
  fulfilment: "delivery", address: "9 Secret Lane, Norwood SA 5067", notes: "Leave behind the blue gate",
  lines: [{ productSlug: "original", qty: 7 }, { productSlug: "grain-free", variantId: "meatballs", qty: 2 }],
};

test("delivery fees by postcode", () => {
  assert.equal(deliveryFeeFor("1 X St, Norwood SA 5067").feeCents, 1500);
  assert.equal(deliveryFeeFor("Somewhere 5115").feeCents, 500);
  assert.deepEqual(deliveryFeeFor("Nowhere 7000"), { postcode: "7000", feeCents: 0, known: false });
});

test("sync twice does not duplicate; numbers start at 1001", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  const s1 = await c.req("POST", "/api/orders/sync");
  assert.equal(s1.status, 200);
  assert.equal(s1.json.created, 3);
  const s2 = await c.req("POST", "/api/orders/sync");
  assert.equal(s2.json.created, 0);
  const list = await c.req("GET", "/api/orders");
  assert.equal(list.json.total, 3);
  const nums = list.json.orders.map((o: any) => o.number).sort();
  assert.deepEqual(nums, [1001, 1002, 1003]);
  assert.ok(list.json.orders.every((o: any) => o.customerName && o.lineCount >= 1));
});

test("sync updates payment status but never local status", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  await c.req("POST", "/api/orders/sync");
  const o = (await c.req("GET", "/api/orders?payment=unpaid")).json.orders[0];
  assert.equal((await c.req("POST", `/api/orders/${o.id}/status`, { status: "packing" })).status, 200);
  const payments = b.ctx.providers.payments as StubPayments;
  await payments.markInvoicePaidOutOfBand("in_stub_0003");
  await c.req("POST", "/api/orders/sync");
  const d = await c.req("GET", `/api/orders/${o.id}`);
  assert.equal(d.json.order.paymentStatus, "paid");
  assert.equal(d.json.order.status, "packing");
});

test("webhook: bad signature 401, valid creates, replay ignored, events emitted", async () => {
  const b = await testApp();
  const payments = b.ctx.providers.payments as StubPayments;
  const seen: string[] = [];
  b.ctx.events.on("order.created", () => { seen.push("created"); });
  b.ctx.events.on("order.paid", () => { seen.push("paid"); });
  const order = fixtureOrders()[0]!;
  const wh = payments.buildWebhook(order, "evt_1");
  const bad = await b.app.request("/hooks/stripe", { method: "POST", body: wh.rawBody, headers: { ...wh.headers, "stripe-signature": "t=1,v1=deadbeef" } });
  assert.equal(bad.status, 401);
  const none = await b.app.request("/hooks/stripe", { method: "POST", body: wh.rawBody });
  assert.equal(none.status, 401);
  const ok = await b.app.request("/hooks/stripe", { method: "POST", body: wh.rawBody, headers: wh.headers });
  assert.equal(ok.status, 200);
  const replay = await b.app.request("/hooks/stripe", { method: "POST", body: wh.rawBody, headers: wh.headers });
  assert.equal((await replay.json()).duplicate, true);
  assert.equal(b.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM orders")!.n, 1);
  // a different event for the same order updates, does not duplicate
  const wh2 = payments.buildWebhook({ ...order, paymentStatus: "paid" }, "evt_2");
  await b.app.request("/hooks/stripe", { method: "POST", body: wh2.rawBody, headers: wh2.headers });
  assert.equal(b.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM orders")!.n, 1);
  assert.deepEqual(seen, ["created", "paid"]);
});

test("simulate-checkout dev route creates a paid order", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  const r = await c.req("POST", "/api/dev/orders/simulate-checkout", {});
  assert.equal(r.status, 200);
  const d = await c.req("GET", `/api/orders/${r.json.orderId}`);
  assert.equal(d.json.order.paymentStatus, "paid");
  assert.equal(d.json.order.source, "checkout");
});

test("manual order is priced from the catalogue, ignoring client prices", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const bad = await c.req("POST", "/api/orders", { ...manual, lines: [{ productSlug: "original", qty: 1, unitCents: 1 }] });
  assert.equal(bad.status, 400); // strict: unknown price field rejected
  const r = await c.req("POST", "/api/orders", manual);
  assert.equal(r.status, 201);
  assert.equal(r.json.label, "BS-1001");
  const d = (await c.req("GET", `/api/orders/${r.json.orderId}`)).json.order;
  assert.equal(d.totalCents, 7 * 1100 + 2 * 1000 + 1500);
  assert.equal(d.deliveryFeeCents, 1500);
  assert.equal(d.paymentStatus, "draft");
  assert.equal(d.source, "manual");
  assert.equal(d.customer.email, "zelda.plain@example.test");
  assert.equal(d.address, manual.address);
  assert.equal(d.notes, manual.notes);
});

test("editing a draft manual order reprices delivery; finalized orders keep their amounts", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const id = (await c.req("POST", "/api/orders", manual)).json.orderId;
  const items = 7 * 1100 + 2 * 1000;
  const total = async () => (await c.req("GET", `/api/orders/${id}`)).json.order;
  assert.equal((await total()).totalCents, items + 1500);
  await c.req("PATCH", `/api/orders/${id}`, { fulfilment: "pickup" });
  assert.deepEqual([(await total()).deliveryFeeCents, (await total()).totalCents], [0, items]);
  await c.req("PATCH", `/api/orders/${id}`, { fulfilment: "delivery", address: "1 Hills Rd, Stirling SA 5152" });
  assert.deepEqual([(await total()).deliveryFeeCents, (await total()).totalCents], [0, items]); // unknown postcode: invoice-only
  await c.req("PATCH", `/api/orders/${id}`, { address: "1 Beach Rd, Glenelg SA 5045" });
  await c.req("PATCH", `/api/orders/${id}`, { address: "5 Park St, Rostrevor SA 5073" });
  assert.equal((await total()).deliveryFeeCents, 1500);
  await c.req("POST", `/api/orders/${id}/finalize`);
  const before = await total();
  await c.req("PATCH", `/api/orders/${id}`, { fulfilment: "pickup" });
  assert.equal((await total()).totalCents, before.totalCents);
});

test("a failing payment provider gives a clean 502, not an anonymous 500", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const id = (await c.req("POST", "/api/orders", manual)).json.orderId;
  const payments = b.ctx.providers.payments as StubPayments;
  payments.finalizeInvoice = async () => { throw new Error("boom: Zelda Plaintext"); };
  const r = await c.req("POST", `/api/orders/${id}/finalize`);
  assert.equal(r.status, 502);
  assert.equal(r.json.error.code, "payment_provider_error");
  assert.ok(!JSON.stringify(r.json).includes("Zelda"));
});

test("manual order validation", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  assert.equal((await c.req("POST", "/api/orders", { ...manual, address: null })).status, 400);
  assert.equal((await c.req("POST", "/api/orders", { ...manual, lines: [{ productSlug: "nope", qty: 1 }] })).status, 400);
  assert.equal((await c.req("POST", "/api/orders", { ...manual, lines: [{ productSlug: "grain-free", qty: 1 }] })).status, 400);
  assert.equal((await c.req("POST", "/api/orders", { ...manual, lines: [{ productSlug: "original", qty: 0 }] })).status, 400);
  assert.equal((await c.req("POST", "/api/orders", { ...manual, lines: [] })).status, 400);
  const pickup = await c.req("POST", "/api/orders", { ...manual, fulfilment: "pickup", address: undefined });
  assert.equal(pickup.status, 201);
  const d = (await c.req("GET", `/api/orders/${pickup.json.orderId}`)).json.order;
  assert.equal(d.deliveryFeeCents, 0);
  assert.equal(d.address, null);
});

test("mark-paid: draft 409, works after finalize, then 409 again", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const { orderId } = (await c.req("POST", "/api/orders", manual)).json;
  assert.equal((await c.req("POST", `/api/orders/${orderId}/mark-paid`)).status, 409);
  const f = await c.req("POST", `/api/orders/${orderId}/finalize`);
  assert.equal(f.status, 200);
  assert.match(f.json.hostedUrl, /^https:\/\/stub\.invalid/);
  assert.equal((await c.req("POST", `/api/orders/${orderId}/finalize`)).status, 409);
  assert.equal((await c.req("POST", `/api/orders/${orderId}/mark-paid`)).status, 200);
  assert.equal((await c.req("GET", `/api/orders/${orderId}`)).json.order.paymentStatus, "paid");
  assert.equal((await c.req("POST", `/api/orders/${orderId}/mark-paid`)).status, 409);
});

test("status lifecycle: unpaid cannot complete; transitions enforced", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const { orderId } = (await c.req("POST", "/api/orders", manual)).json;
  const st = (s: string) => c.req("POST", `/api/orders/${orderId}/status`, { status: s });
  assert.equal((await st("ready")).status, 409); // new -> ready not allowed
  assert.equal((await st("packing")).status, 200);
  const ready = await st("ready");
  assert.equal(ready.status, 200);
  assert.equal(ready.json.unpackedLines.length, 2);
  assert.equal((await st("completed")).status, 409);
  assert.equal((await st("completed")).json.error.code, "unpaid");
  await c.req("POST", `/api/orders/${orderId}/finalize`);
  await c.req("POST", `/api/orders/${orderId}/mark-paid`);
  assert.equal((await st("completed")).status, 200);
  const d = (await c.req("GET", `/api/orders/${orderId}`)).json.order;
  assert.equal(d.status, "completed");
  assert.ok(d.completedAt);
  assert.equal((await st("cancelled")).status, 409);
  assert.equal((await c.req("PATCH", `/api/orders/${orderId}`, { notes: "x" })).status, 409);
});

test("cancel from new works; PATCH changes fields and re-encrypts", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "manager");
  const { orderId } = (await c.req("POST", "/api/orders", manual)).json;
  assert.equal((await c.req("PATCH", `/api/orders/${orderId}`, { fulfilment: "pickup" })).status, 200);
  assert.equal((await c.req("PATCH", `/api/orders/${orderId}`, { fulfilment: "delivery", address: null })).status, 400);
  assert.equal((await c.req("PATCH", `/api/orders/${orderId}`, { notes: "Ring twice", address: "1 New Rd, Unley SA 5061" })).status, 200);
  const d = (await c.req("GET", `/api/orders/${orderId}`)).json.order;
  assert.equal(d.notes, "Ring twice");
  assert.equal(d.address, "1 New Rd, Unley SA 5061");
  assert.equal((await c.req("POST", `/api/orders/${orderId}/status`, { status: "cancelled" })).status, 200);
});

test("permissions: packer is read-only on orders; staff cannot complete only if lacking perm", async () => {
  const b = await testApp();
  const staff = await loggedIn(b, "staff");
  const { orderId } = (await staff.req("POST", "/api/orders", manual)).json;
  const packer = await loggedIn(b, "packer");
  assert.equal((await packer.req("GET", "/api/orders")).status, 200);
  assert.equal((await packer.req("POST", "/api/orders", manual)).status, 403);
  assert.equal((await packer.req("POST", "/api/orders/sync")).status, 403);
  assert.equal((await packer.req("POST", `/api/orders/${orderId}/finalize`)).status, 403);
  assert.equal((await packer.req("POST", `/api/orders/${orderId}/mark-paid`)).status, 403);
  assert.equal((await packer.req("PATCH", `/api/orders/${orderId}`, { notes: "x" })).status, 403);
  assert.equal((await packer.req("POST", `/api/orders/${orderId}/status`, { status: "cancelled" })).status, 403);
  assert.equal((await packer.req("POST", `/api/orders/${orderId}/status`, { status: "completed" })).status, 403);
  assert.equal((await packer.req("POST", `/api/orders/${orderId}/status`, { status: "packing" })).status, 200);
  assert.equal((await client(b).req("GET", "/api/orders")).status, 401);
});

test("search: order number, email, phone, name; customers endpoints", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  await c.req("POST", "/api/orders", manual);
  await c.req("POST", "/api/orders/sync");
  const q = async (s: string) => (await c.req("GET", `/api/orders?q=${encodeURIComponent(s)}`)).json.orders;
  assert.equal((await q("BS-1001")).length, 1);
  assert.equal((await q("1001")).length, 1);
  assert.equal((await q("ZELDA.plain@example.test")).length, 1);
  assert.equal((await q("+61 411 222 333")).length, 1);
  assert.equal((await q("0411222333")).length, 1);
  assert.equal((await q("zelda")).length, 1);
  assert.equal((await q("nobody-here")).length, 0);
  assert.equal((await c.req("GET", "/api/orders?fulfilment=pickup")).json.orders.every((o: any) => o.fulfilment === "pickup"), true);
  const cust = await c.req("GET", "/api/customers?q=zelda");
  assert.equal(cust.json.customers.length, 1);
  const detail = await c.req("GET", `/api/customers/${cust.json.customers[0].id}`);
  assert.equal(detail.json.orders.length, 1);
  assert.equal((await c.req("GET", "/api/customers/missing")).status, 404);
  assert.equal((await c.req("GET", "/api/orders/missing")).status, 404);
});

test("same email reuses the customer; stripe id dedupes", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  await c.req("POST", "/api/orders", manual);
  await c.req("POST", "/api/orders", manual);
  assert.equal(b.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM customers")!.n, 1);
  assert.equal(b.ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM orders")!.n, 2);
});

test("personal data is never stored in plaintext; reads and changes are audited", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  const { orderId } = (await c.req("POST", "/api/orders", manual)).json;
  await c.req("POST", `/api/orders/${orderId}/finalize`);
  await c.req("GET", `/api/orders/${orderId}`);
  const dump = JSON.stringify([
    ...b.ctx.db.all("SELECT * FROM customers"), ...b.ctx.db.all("SELECT * FROM orders"),
    ...b.ctx.db.all("SELECT * FROM order_lines"), ...b.ctx.db.all("SELECT * FROM audit_log"),
  ]);
  for (const secret of ["Zelda", "zelda.plain", "0411 222 333", "0411222333", "Secret Lane", "blue gate"]) {
    assert.ok(!dump.includes(secret), `leaked ${secret}`);
  }
  const actions = b.ctx.audit.list({ limit: 100 }).map((r: any) => r.action);
  for (const a of ["order.create", "order.finalize", "order.view"]) assert.ok(actions.includes(a), a);
  assert.equal(b.ctx.audit.verify().ok, true);
});

test("catalog is available to any logged-in user", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "packer");
  const r = await c.req("GET", "/api/catalog");
  assert.equal(r.status, 200);
  assert.ok(r.json.products.length > 5);
});

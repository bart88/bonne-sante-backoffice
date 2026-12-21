import { test } from "node:test";
import assert from "node:assert/strict";
import { loggedIn, testApp } from "../../../test/helpers.ts";

const today = new Date().toISOString().slice(0, 10);
const yymmdd = today.slice(2, 4) + today.slice(5, 7) + today.slice(8, 10);
const bb = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

async function setup() {
  const b = await testApp();
  const c = await loggedIn(b, "manager");
  const order = await c.req("POST", "/api/orders", {
    customer: { name: "Trace Customer", email: "trace@example.test", phone: "0455 666 777" },
    fulfilment: "pickup",
    lines: [{ productSlug: "original", qty: 5 }, { productSlug: "meatloaf", qty: 2 }],
  });
  const detail = (await c.req("GET", `/api/orders/${order.json.orderId}`)).json.order;
  return { b, c, orderId: order.json.orderId as string, lines: detail.lines as any[] };
}

const mkBatch = (c: any, productSlug: string, quantity: number, extra: object = {}) =>
  c.req("POST", "/api/batches", { productSlug, quantity, bestBefore: bb, ...extra });

test("batch numbers are sequenced per product per day", async () => {
  const { c } = await setup();
  const a = await mkBatch(c, "original", 10);
  const b2 = await mkBatch(c, "original", 10);
  const m = await mkBatch(c, "meatloaf", 10);
  assert.equal(a.status, 201);
  assert.equal(a.json.batchNumber, `${yymmdd}-ORG-01`);
  assert.equal(b2.json.batchNumber, `${yymmdd}-ORG-02`);
  assert.equal(m.json.batchNumber, `${yymmdd}-MLF-01`);
  const past = await mkBatch(c, "original", 5, { madeOn: "2026-01-02", bestBefore: "2026-01-09" });
  assert.equal(past.json.batchNumber, "260102-ORG-01");
  const list = await c.req("GET", "/api/batches?product=original");
  assert.equal(list.json.batches.length, 3);
  assert.equal((await c.req("GET", "/api/batches?q=ORG-02")).json.batches.length, 1);
  assert.equal((await c.req("GET", "/api/batches?from=2026-01-01&to=2026-01-31")).json.batches.length, 1);
});

test("batch validation and permissions", async () => {
  const { b, c } = await setup();
  assert.equal((await mkBatch(c, "nope", 5)).status, 400);
  assert.equal((await mkBatch(c, "original", 0)).status, 400);
  assert.equal((await c.req("POST", "/api/batches", { productSlug: "original", quantity: 5, bestBefore: "tomorrow" })).status, 400);
  assert.equal((await mkBatch(c, "original", 5, { madeOn: "2026-05-05", bestBefore: "2026-05-01" })).status, 400);
  const packer = await loggedIn(b, "packer");
  assert.equal((await packer.req("GET", "/api/batches")).status, 200);
  assert.equal((await packer.req("POST", "/api/batches", { productSlug: "original", quantity: 5, bestBefore: bb })).status, 403);
});

test("packing: happy path moves order to packing, allocations visible, undo works", async () => {
  const { b, c, orderId, lines } = await setup();
  const batch = (await mkBatch(c, "original", 10)).json;
  const packer = await loggedIn(b, "packer");
  const line = lines.find((l) => l.productSlug === "original");
  const p = await packer.req("POST", `/api/orders/${orderId}/lines/${line.id}/pack`, { batchId: batch.id, qty: 3 });
  assert.equal(p.status, 201);
  const d = (await c.req("GET", `/api/orders/${orderId}`)).json.order;
  assert.equal(d.status, "packing");
  const l = d.lines.find((x: any) => x.id === line.id);
  assert.equal(l.packed, 3);
  assert.equal(l.batches[0].batchNumber, batch.batchNumber);
  const bd = (await c.req("GET", `/api/batches/${batch.id}`)).json;
  assert.equal(bd.batch.allocated, 3);
  assert.equal(bd.batch.remaining, 7);
  assert.equal(bd.allocations[0].orderLabel, "BS-1001");
  const undo = await packer.req("DELETE", `/api/orders/${orderId}/lines/${line.id}/pack/${p.json.allocationId}`);
  assert.equal(undo.status, 200);
  assert.equal((await c.req("GET", `/api/batches/${batch.id}`)).json.batch.allocated, 0);
  assert.equal((await packer.req("DELETE", `/api/orders/${orderId}/lines/${line.id}/pack/${p.json.allocationId}`)).status, 404);
});

test("packing rejects over-allocation, wrong product, exhausted and voided batches", async () => {
  const { c, orderId, lines } = await setup();
  const org = (await mkBatch(c, "original", 4)).json;
  const mlf = (await mkBatch(c, "meatloaf", 10)).json;
  const line = lines.find((l) => l.productSlug === "original");
  const pack = (batchId: string, qty: number, lid = line.id) => c.req("POST", `/api/orders/${orderId}/lines/${lid}/pack`, { batchId, qty });
  const over = await pack(org.id, 6);
  assert.equal(over.status, 409);
  const wrong = await pack(mlf.id, 1);
  assert.equal(wrong.status, 409);
  assert.equal(wrong.json.error.code, "wrong_product");
  assert.equal((await pack(org.id, 4)).status, 201);
  assert.equal((await pack(org.id, 1)).json.error.code, "batch_exhausted");
  const org2 = (await mkBatch(c, "original", 10)).json;
  assert.equal((await pack(org2.id, 2)).status, 409); // line has only 1 left
  assert.equal((await pack(org2.id, 1)).status, 201);
  const voided = (await mkBatch(c, "original", 10)).json;
  assert.equal((await c.req("POST", `/api/batches/${voided.id}/void`)).status, 200);
  assert.equal((await pack(voided.id, 1)).json.error.code, "batch_void");
  assert.equal((await pack("missing", 1)).status, 404);
  assert.equal((await pack(org.id, 1, "missing")).status, 404);
  assert.equal((await pack(org.id, 0)).status, 400);
});

test("void: refused when allocated, ok when unused, not twice; packing blocked once completed", async () => {
  const { c, orderId, lines } = await setup();
  const batch = (await mkBatch(c, "original", 10)).json;
  const line = lines.find((l) => l.productSlug === "original");
  await c.req("POST", `/api/orders/${orderId}/lines/${line.id}/pack`, { batchId: batch.id, qty: 1 });
  assert.equal((await c.req("POST", `/api/batches/${batch.id}/void`)).status, 409);
  const unused = (await mkBatch(c, "original", 3)).json;
  assert.equal((await c.req("POST", `/api/batches/${unused.id}/void`)).status, 200);
  assert.equal((await c.req("POST", `/api/batches/${unused.id}/void`)).status, 409);
  // cancel the order: packing refused
  await c.req("POST", `/api/orders/${orderId}/status`, { status: "cancelled" });
  assert.equal((await c.req("POST", `/api/orders/${orderId}/lines/${line.id}/pack`, { batchId: batch.id, qty: 1 })).status, 409);
});

test("traceability returns the right customers, audited, with no leakage in audit detail", async () => {
  const { b, c, orderId, lines } = await setup();
  const o2 = (await c.req("POST", "/api/orders", {
    customer: { name: "Other Person", email: "other@example.test", phone: "0400 999 888" },
    fulfilment: "pickup", lines: [{ productSlug: "original", qty: 1 }],
  })).json.orderId;
  const o3 = (await c.req("POST", "/api/orders", {
    customer: { name: "Unrelated", email: "unrelated@example.test", phone: "0400 111 000" },
    fulfilment: "pickup", lines: [{ productSlug: "original", qty: 1 }],
  })).json.orderId;
  const batchA = (await mkBatch(c, "original", 10)).json;
  const batchB = (await mkBatch(c, "original", 10)).json;
  const l1 = lines.find((l) => l.productSlug === "original").id;
  const l2 = (await c.req("GET", `/api/orders/${o2}`)).json.order.lines[0].id;
  const l3 = (await c.req("GET", `/api/orders/${o3}`)).json.order.lines[0].id;
  await c.req("POST", `/api/orders/${orderId}/lines/${l1}/pack`, { batchId: batchA.id, qty: 5 });
  await c.req("POST", `/api/orders/${o2}/lines/${l2}/pack`, { batchId: batchA.id, qty: 1 });
  await c.req("POST", `/api/orders/${o3}/lines/${l3}/pack`, { batchId: batchB.id, qty: 1 });
  const t = await c.req("GET", `/api/traceability/batch/${batchA.batchNumber}`);
  assert.equal(t.status, 200);
  const names = t.json.orders.map((o: any) => o.customer.name).sort();
  assert.deepEqual(names, ["Other Person", "Trace Customer"]);
  assert.equal(t.json.orders.find((o: any) => o.customer.name === "Trace Customer").customer.email, "trace@example.test");
  assert.equal((await c.req("GET", "/api/traceability/batch/000000-XXX-01")).status, 404);
  const audit = b.ctx.audit.list({ limit: 200 }).filter((r: any) => r.action === "batch.trace");
  assert.equal(audit.length, 1);
  assert.ok(!JSON.stringify(audit).includes("Trace Customer"));
  const packer = await loggedIn(b, "packer");
  assert.equal((await packer.req("GET", `/api/traceability/batch/${batchA.batchNumber}`)).status, 403);
});

test("production summary reflects made, demand and stock", async () => {
  const { c, orderId, lines } = await setup();
  const batch = (await mkBatch(c, "original", 8)).json;
  const line = lines.find((l) => l.productSlug === "original");
  await c.req("POST", `/api/orders/${orderId}/lines/${line.id}/pack`, { batchId: batch.id, qty: 2 });
  const s = (await c.req("GET", "/api/production/summary")).json.products;
  const org = s.find((p: any) => p.productSlug === "original");
  assert.equal(org.made30d, 8);
  assert.equal(org.openDemand, 5);
  assert.equal(org.toPack, 3);
  assert.equal(org.unallocatedStock, 6);
  assert.equal(org.shortfall, 0);
  const mlf = s.find((p: any) => p.productSlug === "meatloaf");
  assert.equal(mlf.shortfall, 2);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { loggedIn, testApp } from "../../../test/helpers.ts";
import type { AppContext } from "../../types.ts";

const NAME = "Zoë <b>Quirke</b>";
const PHONE = "0412 345 678";
const ADDRESS = "12 Unique Street, Magillville SA 5072";
const NOTES = "Leave with the neighbour <img src=x onerror=alert(1)>";

/** Inserts a customer, a delivery order with two lines, a batch and a packed allocation directly. */
function fixture(ctx: AppContext) {
  const now = new Date().toISOString();
  const cid = randomUUID(), oid = randomUUID(), l1 = randomUUID(), l2 = randomUUID(), bid = randomUUID();
  const c = ctx.crypto;
  ctx.db.run("INSERT INTO customers (id, name_enc, phone_enc, phone_bi, created_at) VALUES (?,?,?,?,?)",
    cid, c.encrypt(NAME, `customers.name.${cid}`), c.encrypt(PHONE, `customers.phone.${cid}`), c.blindPhone("customers.phone", PHONE), now);
  ctx.db.run(`INSERT INTO orders (id, number, source, customer_id, payment_status, fulfilment, status, address_enc, notes_enc, delivery_fee_cents, total_cents, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, oid, 1001, "manual", cid, "unpaid", "delivery", "new",
    c.encrypt(ADDRESS, `orders.address.${oid}`), c.encrypt(NOTES, `orders.notes.${oid}`), 1000, 3200, now, now);
  ctx.db.run("INSERT INTO order_lines (id, order_id, position, product_slug, name, variant_name, options_json, qty, unit_cents) VALUES (?,?,?,?,?,?,?,?,?)",
    l1, oid, 1, "grain-free", "Grain Free", "Meatballs (pack of 10)", JSON.stringify({ Protein: "Beef" }), 2, 1000, );
  ctx.db.run("INSERT INTO order_lines (id, order_id, position, product_slug, name, variant_name, options_json, qty, unit_cents) VALUES (?,?,?,?,?,?,?,?,?)",
    l2, oid, 2, "meatloaf", "Meatloaf", null, null, 1, 500);
  ctx.db.run("INSERT INTO batches (id, batch_number, product_slug, product_name, quantity, made_on, best_before, created_at) VALUES (?,?,?,?,?,?,?,?)",
    bid, "261221-GRF-01", "grain-free", "Grain Free", 40, "2026-12-21", "2027-01-21", now);
  ctx.db.run("INSERT INTO order_line_batches (id, order_line_id, batch_id, qty, packed_at) VALUES (?,?,?,?,?)", randomUUID(), l1, bid, 2, now);
  return { cid, oid, bid };
}

async function listen(handler: (data: Buffer) => void) {
  const chunks: Buffer[] = [];
  const server = createServer((sock) => {
    sock.on("data", (d: Buffer) => chunks.push(d));
    sock.on("end", () => { handler(Buffer.concat(chunks)); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, port: (server.address() as AddressInfo).port, chunks };
}

test("seeds four default templates and a virtual printer", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  const t = (await c.req("GET", "/api/print/templates")).json.templates;
  assert.deepEqual(t.map((x: any) => x.kind).sort(), ["batch", "delivery", "order", "pickup"]);
  assert.ok(t.every((x: any) => x.body.widthChars === 42));
  const p = (await c.req("GET", "/api/print/printers")).json.printers;
  assert.equal(p.length, 1);
  assert.equal(p[0].kind, "virtual");
  assert.equal(p[0].name, "Virtual printer");
});

test("preview renders all kinds with decrypted data and escaped HTML", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const { oid, bid } = fixture(b.ctx);
  const order = await c.req("POST", "/api/print/preview", { kind: "order", entityId: oid });
  assert.equal(order.status, 200);
  assert.match(order.json.text, /BS-1001/);
  assert.match(order.json.text, /Zoe <b>Quirke<\/b>/); // transliterated, not HTML-escaped in plain text
  assert.match(order.json.text, /2 x Grain Free/);
  assert.match(order.json.text, /Protein: Beef/);
  assert.match(order.json.text, /Batch: 261221-GRF-01/);
  assert.match(order.json.text, /Total\s+\$32\.00/);
  assert.match(order.json.text, /UNPAID/);
  assert.ok(!order.json.html.includes("<b>Quirke"));
  assert.ok(!order.json.html.includes("<img"));
  assert.ok(order.json.html.includes("&lt;img"));
  const bytes = Buffer.from(order.json.escposBase64, "base64");
  assert.deepEqual([...bytes.subarray(0, 2)], [0x1b, 0x40]);
  assert.deepEqual([...bytes.subarray(-4)], [0x1d, 0x56, 66, 3]);

  const delivery = await c.req("POST", "/api/print/preview", { kind: "delivery", entityId: oid });
  assert.match(delivery.json.text, /12 Unique Street/);
  assert.match(delivery.json.text, /2 x Grain Free \(Meatballs \(pack of 10\)\);\s+1\s+x Meatloaf/);
  const pickup = await c.req("POST", "/api/print/preview", { kind: "pickup", entityId: oid });
  assert.match(pickup.json.text, /PICKUP BS-1001/);
  const batch = await c.req("POST", "/api/print/preview", { kind: "batch", entityId: bid });
  assert.match(batch.json.text, /261221-GRF-01/);
  assert.match(batch.json.text, /\[QR: 261221-GRF-01\]/);
  assert.match(batch.json.text, /Best before\s+2027-01-21/);

  assert.equal((await c.req("POST", "/api/print/preview", { kind: "order", entityId: "nope" })).status, 404);
  // inline template
  const inline = await c.req("POST", "/api/print/preview", { kind: "order", entityId: oid, template: { widthChars: 30, blocks: [{ type: "text", text: "{{number}}" }] } });
  assert.equal(inline.json.text.trim(), "BS-1001");
  const bad = await c.req("POST", "/api/print/preview", { kind: "order", entityId: oid, template: { widthChars: 10, blocks: [] } });
  assert.equal(bad.status, 400);
});

test("virtual printer job: stored encrypted, previewable, audited with ids only", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const { oid } = fixture(b.ctx);
  const r = await c.req("POST", "/api/print/jobs", { kind: "order", entityId: oid, copies: 2 });
  assert.equal(r.status, 201);
  assert.equal(r.json.status, "sent");
  const job = await c.req("GET", `/api/print/jobs/${r.json.id}`);
  assert.match(job.json.text, /Zoe/);
  assert.equal(job.json.copies, 2);
  const bytes = await c.req("GET", `/api/print/jobs/${r.json.id}/bytes`);
  assert.equal(bytes.res.headers.get("content-type"), "application/octet-stream");
  const list = await c.req("GET", "/api/print/jobs");
  assert.equal(list.json.jobs.length, 1);
  assert.ok(!JSON.stringify(list.json).includes("Zoe"));

  const rows = JSON.stringify(b.ctx.db.all("SELECT * FROM print_jobs"));
  for (const secret of ["Zoe", "Quirke", "Unique Street", "0412", "BS-1001", "neighbour"]) assert.ok(!rows.includes(secret), secret);
  const stored = b.ctx.db.get<any>("SELECT * FROM print_jobs WHERE id = ?", r.json.id)!;
  assert.match(stored.payload_enc, /^v1:/);
  const payload = Buffer.from(b.ctx.crypto.decrypt(stored.payload_enc, `print_jobs.payload.${stored.id}`), "base64");
  assert.ok(payload.includes(Buffer.from("Zoe")));
  assert.throws(() => b.ctx.crypto.decrypt(stored.payload_enc, `print_jobs.preview.${stored.id}`));

  const audit = JSON.stringify(b.ctx.audit.list({ limit: 50 }));
  assert.ok(audit.includes("print.job"));
  for (const secret of ["Zoe", "Quirke", "Unique Street", "0412"]) assert.ok(!audit.includes(secret));
  assert.equal(b.ctx.audit.verify().ok, true);
});

test("reprint creates a new job from the stored bytes", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const { oid } = fixture(b.ctx);
  const first = (await c.req("POST", "/api/print/jobs", { kind: "order", entityId: oid, copies: 3 })).json;
  const again = await c.req("POST", `/api/print/jobs/${first.id}/reprint`, {});
  assert.equal(again.status, 201);
  assert.notEqual(again.json.id, first.id);
  const a = await c.req("GET", `/api/print/jobs/${again.json.id}`);
  assert.equal(a.json.copies, 1);
  assert.match(a.json.text, /BS-1001/);
  assert.equal((await c.req("POST", "/api/print/jobs/missing/reprint", {})).status, 404);
});

test("network printer: bytes arrive intact; refused connection marks the job failed without PII", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  const { oid } = fixture(b.ctx);
  let resolveGot!: (b: Buffer) => void;
  const gotP = new Promise<Buffer>((r) => { resolveGot = r; });
  const l = await listen((d) => resolveGot(d));
  const p = await c.req("POST", "/api/print/printers", { name: "Kitchen", kind: "network", host: "127.0.0.1", port: l.port });
  assert.equal(p.status, 201);
  const job = await c.req("POST", "/api/print/jobs", { kind: "order", entityId: oid, printerId: p.json.id });
  assert.equal(job.json.status, "sent");
  const got = await gotP;
  const stored = b.ctx.db.get<any>("SELECT * FROM print_jobs WHERE id = ?", job.json.id)!;
  const expected = Buffer.from(b.ctx.crypto.decrypt(stored.payload_enc, `print_jobs.payload.${stored.id}`), "base64");
  assert.deepEqual(got, expected);
  assert.equal(stored.status, "sent");
  await new Promise((r) => l.server.close(r));

  // refused connection: grab a free port, close it, then print to it
  const free = await listen(() => {});
  const deadPort = free.port;
  await new Promise((r) => free.server.close(r));
  const p2 = await c.req("POST", "/api/print/printers", { name: "Dead", kind: "network", host: "127.0.0.1", port: deadPort });
  const failed = await c.req("POST", "/api/print/jobs", { kind: "order", entityId: oid, printerId: p2.json.id });
  assert.equal(failed.status, 201);
  assert.equal(failed.json.status, "failed");
  assert.equal(failed.json.error, "ECONNREFUSED");
  const row = JSON.stringify(b.ctx.db.get("SELECT status, error FROM print_jobs WHERE id = ?", failed.json.id));
  assert.match(row, /failed/);
  for (const secret of ["Zoe", "Unique", "0412"]) assert.ok(!row.includes(secret));
});

test("network printer validation: host and port", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner");
  assert.equal((await c.req("POST", "/api/print/printers", { name: "x", kind: "network" })).status, 400);
  assert.equal((await c.req("POST", "/api/print/printers", { name: "x", kind: "network", host: "bad host!", port: 9100 })).status, 400);
  assert.equal((await c.req("POST", "/api/print/printers", { name: "x", kind: "network", host: "10.0.0.5", port: 70000 })).status, 400);
  const ok = await c.req("POST", "/api/print/printers", { name: "x", kind: "network", host: "printer.lan" });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.port, 9100);
});

test("BLE flow: queued -> bytes -> ack", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "packer");
  const owner = await loggedIn(b, "owner");
  const { oid, bid } = fixture(b.ctx);
  const ble = await owner.req("POST", "/api/print/printers", { name: "Bluetooth", kind: "ble" });
  const job = await c.req("POST", "/api/print/jobs", { kind: "order", entityId: oid, printerId: ble.json.id });
  assert.equal(job.json.status, "queued");
  const direct = await b.app.request(`/api/print/jobs/${job.json.id}/bytes`, { headers: { authorization: `Bearer ${c.token}` } });
  const raw = Buffer.from(await direct.arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 2)], [0x1b, 0x40]);
  assert.deepEqual([...raw.subarray(-4)], [0x1d, 0x56, 66, 3]);
  assert.ok(raw.includes(Buffer.from("BS-1001")));

  const ack = await c.req("POST", `/api/print/jobs/${job.json.id}/ack`, { ok: true });
  assert.equal(ack.json.status, "sent");
  assert.equal((await c.req("POST", `/api/print/jobs/${job.json.id}/ack`, { ok: true })).status, 409);

  const job2 = await c.req("POST", "/api/print/jobs", { kind: "batch", entityId: bid, printerId: ble.json.id });
  const nack = await c.req("POST", `/api/print/jobs/${job2.json.id}/ack`, { ok: false });
  assert.equal(nack.json.status, "failed");
  assert.equal(b.ctx.db.get<any>("SELECT error FROM print_jobs WHERE id = ?", job2.json.id)!.error, "client_reported_failure");
});

test("permissions: packer prints and previews but cannot manage templates or printers; anonymous is rejected", async () => {
  const b = await testApp();
  const packer = await loggedIn(b, "packer");
  const { oid } = fixture(b.ctx);
  assert.equal((await packer.req("POST", "/api/print/preview", { kind: "order", entityId: oid })).status, 200);
  assert.equal((await packer.req("POST", "/api/print/jobs", { kind: "order", entityId: oid })).status, 201);
  assert.equal((await packer.req("GET", "/api/print/templates")).status, 200);
  const body = { name: "T", kind: "order", body: { widthChars: 42, blocks: [{ type: "cut" }] } };
  assert.equal((await packer.req("POST", "/api/print/templates", body)).status, 403);
  assert.equal((await packer.req("POST", "/api/print/printers", { name: "P", kind: "virtual" })).status, 403);
  const tid = (await packer.req("GET", "/api/print/templates")).json.templates[0].id;
  assert.equal((await packer.req("PUT", `/api/print/templates/${tid}`, body)).status, 403);
  assert.equal((await packer.req("DELETE", `/api/print/templates/${tid}`)).status, 403);
  const staff = await loggedIn(b, "staff");
  assert.equal((await staff.req("POST", "/api/print/templates", body)).status, 403);
  const anon = (await import("../../../test/helpers.ts")).client(b);
  assert.equal((await anon.req("GET", "/api/print/jobs")).status, 401);
});

test("template CRUD with validation and audit", async () => {
  const b = await testApp();
  const m = await loggedIn(b, "manager");
  const good = { name: "Mine", kind: "pickup", body: { widthChars: 32, blocks: [{ type: "text", text: "{{number}}" }, { type: "cut" }] } };
  const created = await m.req("POST", "/api/print/templates", { ...good, isDefault: true });
  assert.equal(created.status, 201);
  assert.equal((await m.req("POST", "/api/print/templates", { ...good, body: { widthChars: 10, blocks: [] } })).status, 400);
  assert.equal((await m.req("POST", "/api/print/templates", { ...good, body: { widthChars: 42, blocks: [{ type: "video" }] } })).status, 400);
  const upd = await m.req("PUT", `/api/print/templates/${created.json.id}`, { ...good, name: "Renamed", isDefault: true });
  assert.equal(upd.json.name, "Renamed");
  assert.equal((await m.req("GET", `/api/print/templates/${created.json.id}`)).json.body.widthChars, 32);
  // default template for kind is now used
  const { oid } = fixture(b.ctx);
  const pv = await m.req("POST", "/api/print/preview", { kind: "pickup", entityId: oid });
  assert.equal(pv.json.text.split("\n")[0], "BS-1001");
  // kind mismatch
  assert.equal((await m.req("POST", "/api/print/preview", { kind: "order", entityId: oid, templateId: created.json.id })).status, 400);
  assert.equal((await m.req("DELETE", `/api/print/templates/${created.json.id}`)).status, 200);
  assert.equal((await m.req("GET", `/api/print/templates/${created.json.id}`)).status, 404);
  const actions = b.ctx.audit.list({ limit: 50 }).map((r: any) => r.action);
  for (const a of ["print.template.create", "print.template.update", "print.template.delete"]) assert.ok(actions.includes(a), a);
});

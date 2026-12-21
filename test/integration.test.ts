import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { buildApp } from "../src/app.ts";
import { Crypto } from "../src/crypto.ts";
import { rotateAll, verifyAllDecrypt } from "../src/rotation.ts";
import { client, loggedIn, testApp } from "./helpers.ts";
import type { StubMessenger } from "../src/providers/stub-messenger.ts";
import type { StubPayments } from "../src/providers/stub-payments.ts";
import type { BuiltApp } from "../src/app.ts";

const PII = ["alex@example.test", "0400 000 001", "1 Example St", "Alex Example", "Sam Sample", "sam@example.test", "Jo Tester", "Norwood please", "5551234567890", "Where is my order?"];

async function fullFlow(b: BuiltApp) {
  const owner = await loggedIn(b, "owner");
  // sync from the stub Stripe, make stock, pack, pay, complete
  const sync = await owner.req("POST", "/api/orders/sync");
  assert.equal(sync.status, 200);
  assert.equal(sync.json.created, 3);
  const batch = await owner.req("POST", "/api/batches", { productSlug: "original", quantity: 50, bestBefore: "2030-01-01" });
  assert.equal(batch.status, 201);
  const list = (await owner.req("GET", "/api/orders?payment=paid")).json.orders;
  const order = (await owner.req("GET", `/api/orders/${list[0].id}`)).json.order;
  const line = order.lines.find((l: any) => l.productSlug === "original" || l.product_slug === "original");
  const pack = await owner.req("POST", `/api/orders/${order.id}/lines/${line.id}/pack`, { batchId: batch.json.id, qty: line.qty });
  assert.equal(pack.status, 201);
  // second line has no stock yet -> cannot be packed from the wrong product
  // print the order ticket on the seeded virtual printer
  const printers = (await owner.req("GET", "/api/print/printers")).json;
  const printer = (printers.printers ?? printers)[0];
  const job = await owner.req("POST", "/api/print/jobs", { kind: "order", entityId: order.id, printerId: printer.id });
  assert.ok([200, 201].includes(job.status), JSON.stringify(job.json));
  assert.ok(["sent", "queued"].includes(job.json.status), JSON.stringify(job.json));
  // messenger chat -> order -> invoice link
  const m = b.ctx.providers.messenger as StubMessenger;
  const inbound = m.buildInbound("5551234567890", "Where is my order?");
  const hook = await b.app.request("/hooks/messenger", { method: "POST", headers: inbound.headers, body: inbound.rawBody });
  assert.equal(hook.status, 200);
  const convs = (await owner.req("GET", "/api/conversations")).json;
  const conv = (convs.conversations ?? convs)[0];
  assert.ok(conv);
  const created = await owner.req("POST", `/api/conversations/${conv.id}/create-order`, {
    customer: { name: "Jo Tester", email: "jo@example.test", phone: "0400 000 003" },
    fulfilment: "delivery", address: "22 Sample Rd, Unley SA 5061", notes: "Norwood please",
    lines: [{ productSlug: "pup-cakes", qty: 2 }],
  });
  assert.ok(created.status === 200 || created.status === 201, JSON.stringify(created.json));
  const orderId = created.json.orderId ?? created.json.order?.id;
  const sent = await owner.req("POST", `/api/conversations/${conv.id}/send-invoice`, { orderId });
  assert.equal(sent.status, 200, JSON.stringify(sent.json));
  assert.equal(m.sent.length, 1);
  assert.match(m.sent[0]!.content.buttons![0]!.url, /^https:/);
  return { owner, orderId: order.id as string };
}

test("end to end: sync, stock, pack, ticket, chat, order, invoice link", async () => {
  const b = await testApp();
  const { owner, orderId } = await fullFlow(b);
  const st = await owner.req("POST", `/api/orders/${orderId}/status`, { status: "ready" });
  assert.equal(st.status, 200, JSON.stringify(st.json));
  assert.equal((await owner.req("GET", "/api/audit/verify")).json.ok, true);
});

test("after a full workflow, no personal data exists in plaintext anywhere in the database", async () => {
  const b = await testApp();
  await fullFlow(b);
  const tables = b.ctx.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  assert.ok(tables.length > 10);
  const dump = tables.map((t) => JSON.stringify(b.ctx.db.all(`SELECT * FROM ${t.name}`))).join("\n");
  for (const secret of PII) assert.ok(!dump.includes(secret), `plaintext leaked: ${secret}`);
  // and the audit log never carries personal data either
  assert.ok(!JSON.stringify(b.ctx.db.all("SELECT * FROM audit_log")).includes("example.test"));
});

test("every encrypted column decrypts with the documented AAD, and master-key rotation keeps everything readable", async () => {
  const master1 = randomBytes(32), staticKey = randomBytes(32);
  const b = buildApp({ config: { dbPath: ":memory:", masterKey: master1, masterKeyId: "k1", staticKey } });
  await b.ready;
  await fullFlow(b);
  const count = verifyAllDecrypt(b.ctx, b.modules);
  assert.ok(count > 20, `only ${count} encrypted values found`);
  // switch the live context to a new master key (old one kept for reading), then rotate
  const master2 = randomBytes(32);
  (b.ctx as any).crypto = new Crypto(master2, "k2", { k1: master1 }, null, staticKey);
  assert.equal(verifyAllDecrypt(b.ctx, b.modules), count, "old key still readable");
  const res = rotateAll(b.ctx, b.modules);
  assert.ok(res.rewrapped >= count);
  assert.equal(res.remaining, 0);
  // new key alone (no old keys) now reads everything, and logins still work (static key unchanged)
  (b.ctx as any).crypto = new Crypto(master2, "k2", {}, null, staticKey);
  assert.equal(verifyAllDecrypt(b.ctx, b.modules), count);
  const rows = b.ctx.db.all<{ v: string }>("SELECT email_enc AS v FROM users");
  assert.ok(rows.every((r) => r.v.startsWith("v1:k2:")));
});

test("encrypted backup and restore round trip through the scripts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "bo-backup-"));
  const env = {
    ...process.env, NODE_ENV: "development", DATA_DIR: dir, DB_PATH: join(dir, "live.db"), BACKUP_DIR: join(dir, "backups"),
    BACKOFFICE_MASTER_KEY: randomBytes(32).toString("base64"), BACKOFFICE_STATIC_KEY: randomBytes(32).toString("base64"),
  };
  const run = (script: string, args: string[] = []) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "..", "scripts", script), ...args], { env, encoding: "utf8" });

  const created = run("create-user.ts", ["--email", "o@example.test", "--name", "Owner", "--role", "owner"]);
  assert.equal(created.status, 0, created.stderr);
  const bk = run("backup.ts");
  assert.equal(bk.status, 0, bk.stderr);
  const file = readdirSync(join(dir, "backups")).find((f) => f.endsWith(".db.enc"))!;
  const raw = readFileSync(join(dir, "backups", file));
  assert.ok(!raw.includes(Buffer.from("SQLite format 3")), "backup must be encrypted");
  assert.ok(!raw.includes(Buffer.from("o@example.test")));
  const restored = join(dir, "restored.db");
  const rs = run("restore.ts", [join(dir, "backups", file), "--to", restored]);
  assert.equal(rs.status, 0, rs.stderr);
  assert.match(rs.stdout, /Restored and verified/);
  // refuses to overwrite without --force, and rejects a wrong key
  assert.notEqual(run("restore.ts", [join(dir, "backups", file), "--to", restored]).status, 0);
  const wrong = spawnSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "restore.ts"), join(dir, "backups", file), "--to", join(dir, "x.db")], {
    env: { ...env, BACKOFFICE_STATIC_KEY: randomBytes(32).toString("base64") }, encoding: "utf8",
  });
  assert.notEqual(wrong.status, 0);
  // the restored database opens and the user can still log in with the original keys
  const b = buildApp({ config: { dbPath: restored, dataDir: dir, masterKey: Buffer.from(env.BACKOFFICE_MASTER_KEY, "base64"), staticKey: Buffer.from(env.BACKOFFICE_STATIC_KEY, "base64") } });
  await b.ready;
  assert.equal(b.auth.listUsers().length, 1);
  b.close();
});

test("production config refuses to start without keys, and dev helper routes are absent in production", async () => {
  const { loadConfig } = await import("../src/config.ts");
  assert.throws(() => loadConfig({ dbPath: ":memory:" }, { NODE_ENV: "production" }), /BACKOFFICE_MASTER_KEY/);
  assert.throws(() => loadConfig({ dbPath: ":memory:", masterKey: randomBytes(32) }, { NODE_ENV: "production" }), /BACKOFFICE_STATIC_KEY/);
  assert.throws(() => loadConfig({ dbPath: ":memory:" }, { PROVIDERS: "stripe" }), /not implemented/);
  const b = await testApp({ env: "production", masterKey: randomBytes(32), staticKey: randomBytes(32) });
  const owner = await loggedIn(b, "owner");
  const sim = await owner.req("POST", "/api/dev/orders/simulate-checkout", {});
  assert.equal(sim.status, 404);
  const sim2 = await owner.req("POST", "/api/dev/messenger/inbound", { psid: "1", text: "x" });
  assert.equal(sim2.status, 404);
});

test("webhooks are reachable without a session but refuse unsigned or forged payloads", async () => {
  const b = await testApp();
  const stripe = await b.app.request("/hooks/stripe", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
  assert.equal(stripe.status, 401);
  const meta = await b.app.request("/hooks/messenger", { method: "POST", body: "{}", headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=00" } });
  assert.equal(meta.status, 401);
  const p = b.ctx.providers.payments as StubPayments;
  const good = p.buildWebhook((await p.listRecentOrders())[0]!, "evt_int_1");
  assert.equal((await b.app.request("/hooks/stripe", { method: "POST", headers: good.headers, body: good.rawBody })).status, 200);
  const forged = good.rawBody.replace("Alex", "Evil");
  assert.equal((await b.app.request("/hooks/stripe", { method: "POST", headers: good.headers, body: forged })).status, 401);
  void client;
});

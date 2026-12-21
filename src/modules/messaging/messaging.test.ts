import { test } from "node:test";
import assert from "node:assert/strict";
import { client, loggedIn, testApp } from "../../../test/helpers.ts";
import { StubMessenger } from "../../providers/stub-messenger.ts";
import { signMeta } from "../../webhook-signatures.ts";
import { purgeOldMessages } from "./index.ts";
import { windowStatus } from "./window.ts";
import type { BuiltApp } from "../../app.ts";

const PSID = "psid_1234567890";
const TEXT = "Hi, do you deliver to Magillville? my number is 0412 345 678";
const HOUR = 3600_000;

const stub = (b: BuiltApp) => b.ctx.providers.messenger as StubMessenger;

async function deliver(b: BuiltApp, psid: string, text: string, opts: { fromAd?: boolean; timestamp?: number } = {}) {
  const m = stub(b).buildInbound(psid, text, opts);
  const res = await b.app.request("/hooks/messenger", { method: "POST", headers: m.headers, body: m.rawBody });
  return { status: res.status, json: await res.json() as any, m };
}

test("window logic: 24h standard, 7 days from an ad, closed exactly at the deadline", () => {
  const t0 = new Date("2026-12-01T00:00:00.000Z");
  const at = (ms: number) => new Date(t0.getTime() + ms);
  assert.equal(windowStatus(null, false, t0).open, false);
  assert.equal(windowStatus(t0.toISOString(), false, at(24 * HOUR - 1)).open, true);
  assert.equal(windowStatus(t0.toISOString(), false, at(24 * HOUR)).open, false);
  assert.equal(windowStatus(t0.toISOString(), false, at(24 * HOUR)).closesAt, "2026-12-02T00:00:00.000Z");
  assert.equal(windowStatus(t0.toISOString(), true, at(24 * HOUR + 1)).open, true);
  assert.equal(windowStatus(t0.toISOString(), true, at(7 * 24 * HOUR - 1)).open, true);
  assert.equal(windowStatus(t0.toISOString(), true, at(7 * 24 * HOUR)).open, false);
  assert.equal(windowStatus(t0.toISOString(), true, at(7 * 24 * HOUR)).closesAt, "2026-12-08T00:00:00.000Z");
});

test("webhook handshake: right token echoes the challenge, wrong token is 403", async () => {
  const b = await testApp();
  const ok = await b.app.request("/hooks/messenger?hub.mode=subscribe&hub.verify_token=stub_verify_token&hub.challenge=abc123");
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), "abc123");
  assert.equal((await b.app.request("/hooks/messenger?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123")).status, 403);
  assert.equal((await b.app.request("/hooks/messenger")).status, 403);
});

test("webhook POST: bad or missing signature is 401 and nothing is stored", async () => {
  const b = await testApp();
  const m = stub(b).buildInbound(PSID, TEXT);
  const bad = await b.app.request("/hooks/messenger", { method: "POST", headers: { ...m.headers, "x-hub-signature-256": signMeta(m.rawBody, "other secret") }, body: m.rawBody });
  assert.equal(bad.status, 401);
  const none = await b.app.request("/hooks/messenger", { method: "POST", headers: { "content-type": "application/json" }, body: m.rawBody });
  assert.equal(none.status, 401);
  const tampered = await b.app.request("/hooks/messenger", { method: "POST", headers: m.headers, body: m.rawBody.replace("Hi", "Yo") });
  assert.equal(tampered.status, 401);
  assert.equal(b.ctx.db.get<any>("SELECT COUNT(*) AS n FROM messages")!.n, 0);
  assert.equal(b.ctx.db.get<any>("SELECT COUNT(*) AS n FROM webhook_events")!.n, 0);
});

test("inbound: stored encrypted, same PSID maps to one conversation, duplicates are ignored", async () => {
  const b = await testApp();
  const first = await deliver(b, PSID, TEXT);
  assert.equal(first.status, 200);
  assert.equal(first.json.processed, 1);
  const again = await b.app.request("/hooks/messenger", { method: "POST", headers: first.m.headers, body: first.m.rawBody });
  assert.equal((await again.json() as any).duplicates, 1);
  await deliver(b, PSID, "second message");
  await deliver(b, "psid_other", "someone else");

  assert.equal(b.ctx.db.get<any>("SELECT COUNT(*) AS n FROM conversations")!.n, 2);
  assert.equal(b.ctx.db.get<any>("SELECT COUNT(*) AS n FROM messages")!.n, 3);

  const dump = JSON.stringify([b.ctx.db.all("SELECT * FROM conversations"), b.ctx.db.all("SELECT * FROM messages")]);
  for (const secret of [PSID, "Magillville", "0412", "second message", "Messenger user"]) assert.ok(!dump.includes(secret), secret);
  const conv = b.ctx.db.get<any>("SELECT * FROM conversations WHERE psid_bi = ?", b.ctx.crypto.blindIndex("conversations.psid", PSID))!;
  assert.equal(b.ctx.crypto.decrypt(conv.psid_enc, `conversations.psid.${conv.id}`), PSID);
  assert.throws(() => b.ctx.crypto.decrypt(conv.psid_enc, `conversations.display_name.${conv.id}`));
  assert.equal(b.ctx.crypto.decrypt(conv.display_name_enc, `conversations.display_name.${conv.id}`), "Messenger user 7890");
  assert.equal(conv.unread, 2);
  assert.equal(b.ctx.audit.verify().ok, true);
  const audit = JSON.stringify(b.ctx.audit.list({ limit: 50 }));
  assert.ok(!audit.includes(PSID) && !audit.includes("Magillville"));
});

test("list and open: unread counts, window status, mark read, audit", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  await deliver(b, PSID, TEXT);
  await deliver(b, PSID, "another");
  const list = (await c.req("GET", "/api/conversations")).json.conversations;
  assert.equal(list.length, 1);
  assert.equal(list[0].unread, 2);
  assert.equal(list[0].window.open, true);
  assert.equal(list[0].displayName, "Messenger user 7890");
  assert.equal(list[0].lastMessage.snippet, "another");
  const open = await c.req("GET", `/api/conversations/${list[0].id}`);
  assert.deepEqual(open.json.messages.map((m: any) => m.text), [TEXT, "another"]);
  assert.equal((await c.req("GET", "/api/conversations")).json.conversations[0].unread, 0);
  assert.ok(b.ctx.audit.list({ entity: "conversation" }).some((r: any) => r.action === "conversation.view" && r.user_id));
  assert.equal((await c.req("GET", "/api/conversations/nope")).status, 404);
});

test("sending: stub receives it, stored encrypted; closed window is 409 window_closed with closedAt", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  await deliver(b, PSID, "hello");
  const id = (await c.req("GET", "/api/conversations")).json.conversations[0].id;
  const sent = await c.req("POST", `/api/conversations/${id}/messages`, { text: "Yes we deliver!", buttons: [{ title: "Order", url: "https://example.test/shop" }] });
  assert.equal(sent.status, 201);
  assert.equal(stub(b).sent.length, 1);
  assert.equal(stub(b).sent[0]!.psid, PSID);
  assert.equal(stub(b).sent[0]!.content.text, "Yes we deliver!");
  const dump = JSON.stringify(b.ctx.db.all("SELECT * FROM messages"));
  assert.ok(!dump.includes("Yes we deliver") && !dump.includes("example.test"));
  const open = (await c.req("GET", `/api/conversations/${id}`)).json.messages;
  assert.equal(open[1].direction, "out");
  assert.deepEqual(open[1].buttons, [{ title: "Order", url: "https://example.test/shop" }]);

  assert.equal((await c.req("POST", `/api/conversations/${id}/messages`, { text: "" })).status, 400);
  assert.equal((await c.req("POST", `/api/conversations/${id}/messages`, { text: "x", buttons: [{ title: "a", url: "http://insecure.test" }] })).status, 400);

  await deliver(b, "psid_old", "ancient", { timestamp: Date.now() - 25 * HOUR });
  const old = (await c.req("GET", "/api/conversations")).json.conversations.find((x: any) => x.window.open === false);
  const closed = await c.req("POST", `/api/conversations/${old.id}/messages`, { text: "too late" });
  assert.equal(closed.status, 409);
  assert.equal(closed.json.error.code, "window_closed");
  assert.equal(new Date(closed.json.error.closedAt).getTime() > 0, true);
  assert.equal(stub(b).sent.length, 1);

  // from an ad, 25h is still open; 7 days + 1h is closed
  await deliver(b, "psid_ad", "from ad", { fromAd: true, timestamp: Date.now() - 25 * HOUR });
  await deliver(b, "psid_ad_old", "from ad old", { fromAd: true, timestamp: Date.now() - (7 * 24 + 1) * HOUR });
  const all = (await c.req("GET", "/api/conversations")).json.conversations;
  assert.equal(all.filter((x: any) => x.fromAd && x.window.open).length, 1);
  assert.equal(all.filter((x: any) => x.fromAd && !x.window.open).length, 1);
});

test("permissions: packer has no messaging access, anonymous is rejected", async () => {
  const b = await testApp();
  const packer = await loggedIn(b, "packer");
  assert.equal((await packer.req("GET", "/api/conversations")).status, 403);
  assert.equal((await packer.req("POST", "/api/dev/messenger/inbound", { psid: "x", text: "y" })).status, 403);
  assert.equal((await client(b).req("GET", "/api/conversations")).status, 401);
});

test("link, unlink and suggest customers by display name", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const { findOrCreateCustomer } = await import("../orders/service.ts");
  const cid = findOrCreateCustomer(b.ctx, { name: "Pat Magee", email: "pat@example.test", phone: "0400000000" });
  findOrCreateCustomer(b.ctx, { name: "Unrelated Person", email: "u@example.test", phone: "0400000001" });
  await deliver(b, PSID, "hi");
  const conv = b.ctx.db.get<any>("SELECT id FROM conversations")!;
  b.ctx.db.run("UPDATE conversations SET display_name_enc = ? WHERE id = ?", b.ctx.crypto.encrypt("Pat M", `conversations.display_name.${conv.id}`), conv.id);

  const s = await c.req("GET", `/api/conversations/${conv.id}/suggest-customers`);
  assert.deepEqual(s.json.customers, [{ id: cid, name: "Pat Magee" }]);
  const linked = await c.req("POST", `/api/conversations/${conv.id}/link-customer`, { customerId: cid });
  assert.equal(linked.json.customerName, "Pat Magee");
  assert.equal((await c.req("POST", `/api/conversations/${conv.id}/link-customer`, { customerId: "missing" })).status, 404);
  assert.equal((await c.req("GET", "/api/conversations")).json.conversations[0].customerName, "Pat Magee");
  const un = await c.req("DELETE", `/api/conversations/${conv.id}/link-customer`);
  assert.equal(un.json.customerId, null);
  const actions = b.ctx.audit.list({ limit: 50 }).map((r: any) => r.action);
  assert.ok(actions.includes("conversation.link") && actions.includes("conversation.unlink"));
});

test("create-order then send-invoice: finalises the draft and sends the payment link as a button", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  await deliver(b, PSID, "I'd like to order");
  const id = b.ctx.db.get<any>("SELECT id FROM conversations")!.id;
  const order = await c.req("POST", `/api/conversations/${id}/create-order`, {
    customer: { name: "Sam Sender", email: "sam@example.test", phone: "0411111111" }, fulfilment: "pickup",
    lines: [{ productSlug: "meatloaf", qty: 2 }],
  });
  assert.equal(order.status, 201, JSON.stringify(order.json));
  assert.ok(order.json.orderId);
  const conv = b.ctx.db.get<any>("SELECT customer_id FROM conversations WHERE id = ?", id)!;
  assert.equal(conv.customer_id, order.json.customerId);
  assert.equal(b.ctx.db.get<any>("SELECT payment_status FROM orders WHERE id = ?", order.json.orderId)!.payment_status, "draft");

  const inv = await c.req("POST", `/api/conversations/${id}/send-invoice`, { orderId: order.json.orderId });
  assert.equal(inv.status, 200, JSON.stringify(inv.json));
  const row = b.ctx.db.get<any>("SELECT payment_status, hosted_url FROM orders WHERE id = ?", order.json.orderId)!;
  assert.equal(row.payment_status, "unpaid");
  assert.ok(row.hosted_url);
  const last = stub(b).sent.at(-1)!;
  assert.deepEqual(last.content.buttons, [{ title: "Pay invoice", url: row.hosted_url }]);
  assert.match(last.content.text, /BS-\d+/);

  assert.equal((await c.req("POST", `/api/conversations/${id}/send-invoice`, { orderId: order.json.orderId })).status, 200);
  assert.equal((await c.req("POST", `/api/conversations/${id}/send-invoice`, { orderId: "missing" })).status, 404);
  const bad = await c.req("POST", `/api/conversations/${id}/create-order`, {
    customer: { name: "Sam", email: "s@example.test", phone: "0411111111" }, fulfilment: "pickup", lines: [{ productSlug: "no-such", qty: 1 }],
  });
  assert.ok(bad.status >= 400 && bad.status < 500);
  const audit = JSON.stringify(b.ctx.audit.list({ limit: 100 }));
  assert.ok(audit.includes("invoice.send"));
  assert.ok(!audit.includes("Sam Sender") && !audit.includes("sam@example.test"));
});

test("send-invoice is refused with 409 when the window is closed", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  await deliver(b, PSID, "old", { timestamp: Date.now() - 30 * HOUR });
  const id = b.ctx.db.get<any>("SELECT id FROM conversations")!.id;
  const order = await c.req("POST", `/api/conversations/${id}/create-order`, {
    customer: { name: "Sam Sender", email: "sam@example.test", phone: "0411111111" }, fulfilment: "pickup", lines: [{ productSlug: "meatloaf", qty: 1 }],
  });
  const r = await c.req("POST", `/api/conversations/${id}/send-invoice`, { orderId: order.json.orderId });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, "window_closed");
  assert.equal(b.ctx.db.get<any>("SELECT payment_status FROM orders WHERE id = ?", order.json.orderId)!.payment_status, "draft");
  assert.equal(stub(b).sent.length, 0);
});

test("dev simulate route runs a signed payload through the real handler", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "staff");
  const r = await c.req("POST", "/api/dev/messenger/inbound", { psid: "psid_dev", text: "simulated", fromAd: true });
  assert.equal(r.status, 200);
  assert.equal(r.json.processed, 1);
  const conv = (await c.req("GET", "/api/conversations")).json.conversations[0];
  assert.equal(conv.fromAd, true);
  assert.equal(conv.unread, 1);
});

test("retention purge deletes only messages older than the cutoff", async () => {
  const b = await testApp();
  await deliver(b, PSID, "recent");
  const conv = b.ctx.db.get<any>("SELECT id FROM conversations")!;
  const old = new Date(Date.now() - 400 * 24 * HOUR).toISOString();
  const borderline = new Date(Date.now() - 364 * 24 * HOUR).toISOString();
  for (const [id, ts] of [["m_old", old], ["m_border", borderline]] as const) {
    b.ctx.db.run("INSERT INTO messages (id, conversation_id, direction, body_enc, created_at) VALUES (?,?,?,?,?)",
      id, conv.id, "in", b.ctx.crypto.encrypt("x", `messages.body.${id}`), ts);
  }
  assert.equal(purgeOldMessages(b.ctx, 365), 1);
  const ids = b.ctx.db.all<any>("SELECT id FROM messages").map((r) => r.id);
  assert.equal(ids.length, 2);
  assert.ok(ids.includes("m_border") && !ids.includes("m_old"));
  assert.equal(purgeOldMessages(b.ctx, 30), 1);
  assert.equal(b.ctx.db.get<any>("SELECT COUNT(*) AS n FROM messages")!.n, 1);
  assert.ok(b.ctx.audit.list({ limit: 20 }).some((r: any) => r.action === "messages.purge"));
});

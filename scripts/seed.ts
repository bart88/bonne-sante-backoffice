import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { buildApp } from "../src/app.ts";
import type { StubMessenger } from "../src/providers/stub-messenger.ts";

// Development demo data. Refuses to run in production. Goes through the real HTTP routes, so it doubles
// as a smoke test of the API. Login details are written to .dev-credentials (git-ignored), not printed.
if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed in production");
  process.exit(1);
}
const built = buildApp();
await built.ready;
const { auth, ctx } = built;

if (auth.listUsers().length > 0) {
  console.log("Users already exist: not seeding. Delete .data/ to start over.");
  built.close();
  process.exit(0);
}

const password = randomBytes(12).toString("base64url");
const people = [
  { email: "owner@bonnesante.test", name: "Olive Owner", role: "owner" },
  { email: "manager@bonnesante.test", name: "Max Manager", role: "manager" },
  { email: "staff@bonnesante.test", name: "Sam Staff", role: "staff" },
  { email: "packer@bonnesante.test", name: "Pat Packer", role: "packer" },
];
for (const p of people) await auth.createUser({ ...p, password });
writeFileSync(".dev-credentials", people.map((p) => `${p.role}: ${p.email} / ${password}`).join("\n") + "\n", { mode: 0o600 });

// Log in as the owner through the real route and drive the API.
let token = "";
async function call(method: string, path: string, body?: unknown) {
  const res = await built.app.request(path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json?.error?.code ?? ""}`);
  return json;
}
token = (await call("POST", "/api/auth/login", { email: people[0]!.email, password })).token;

const sync = await call("POST", "/api/orders/sync");
console.log("Synced orders:", JSON.stringify(sync));

const today = new Date().toISOString().slice(0, 10);
const plus = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
const batchOriginal = await call("POST", "/api/batches", { productSlug: "original", quantity: 60, madeOn: today, bestBefore: plus(7), notes: "Chicken and salmon day" });
await call("POST", "/api/batches", { productSlug: "grain-free", quantity: 24, madeOn: today, bestBefore: plus(10) });
await call("POST", "/api/batches", { productSlug: "pup-cakes", quantity: 12, madeOn: today, bestBefore: plus(5) });
console.log("Batches created, e.g.", batchOriginal.batchNumber ?? batchOriginal.batch_number ?? "");

// Pack the first (paid, delivery) order line fully from the batch.
const list = await call("GET", "/api/orders?limit=50");
const paid = list.orders.find((o: any) => o.paymentStatus === "paid" || o.payment_status === "paid");
if (paid) {
  const order = (await call("GET", `/api/orders/${paid.id}`)).order;
  const line = order.lines.find((l: any) => (l.productSlug ?? l.product_slug) === "original");
  if (line) await call("POST", `/api/orders/${paid.id}/lines/${line.id}/pack`, { batchId: batchOriginal.id, qty: line.qty });
}

// A Messenger conversation arriving through the real signed webhook path.
const messenger = ctx.providers.messenger as StubMessenger;
const inbound = messenger.buildInbound("1234567890123456", "Hi! Can I get 7 chicken meals delivered to Norwood this week?");
const hook = await built.app.request("/hooks/messenger", { method: "POST", headers: inbound.headers, body: inbound.rawBody });
console.log("Messenger webhook ->", hook.status);

console.log("Seeded. Credentials are in .dev-credentials");
built.close();

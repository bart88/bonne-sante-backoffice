import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { App, AppContext } from "../../types.ts";
import type { ExternalOrder } from "../../providers/types.ts";
import { CATALOG } from "../../catalog.ts";
import { badRequest, conflict, forbidden, notFound, pageParams } from "../../http.ts";
import type { Router } from "../../http.ts";
import { can } from "../../roles.ts";
import { okResponse } from "../common-schemas.ts";
import * as S from "./schemas.ts";
import { deliveryFeeFor } from "./delivery.ts";
import {
  createManualOrder, emitUpsertEvents, finalizeOrder, getCustomerContact, getOrderForRender, getOrderRow,
  markOrderPaid, orderLabel, searchCustomersByName, setOrderStatus, unpackedLines, upsertExternalOrder,
} from "./service.ts";

const id = z.object({ id: z.string().min(1) });
const now = () => new Date().toISOString();

const manualOrderBody = z.object({
  customer: z.object({ name: z.string().trim().min(1).max(200), email: z.string().trim().email().max(320), phone: z.string().trim().min(3).max(50) }),
  fulfilment: z.enum(["pickup", "delivery"]),
  address: z.string().max(500).nullish(),
  notes: z.string().max(2000).nullish(),
  lines: z.array(z.object({
    productSlug: z.string().min(1),
    variantId: z.string().optional(),
    qty: z.number().int().min(1).max(1000),
    options: z.record(z.string(), z.string()).optional(),
  }).strict()).min(1).max(50),
});

/** Handles a raw Stripe webhook: verify, dedupe by event id, upsert. Shared by the hook and the dev simulator. */
export async function processStripeWebhook(ctx: AppContext, rawBody: string, headers: Headers): Promise<{ status: 200 | 401; body: Record<string, unknown> }> {
  let parsed;
  try {
    parsed = ctx.providers.payments.parseWebhook(rawBody, headers);
  } catch {
    return { status: 401, body: { error: { code: "invalid_signature", message: "Invalid signature" } } };
  }
  const fresh = ctx.db.run("INSERT OR IGNORE INTO webhook_events (source, event_id, received_at) VALUES ('stripe', ?, ?)", parsed.eventId, now()).changes > 0;
  if (!fresh) return { status: 200, body: { ok: true, duplicate: true } };
  if (parsed.type !== "order.upsert" || !parsed.order) return { status: 200, body: { ok: true, ignored: true } };
  const r = upsertExternalOrder(ctx, parsed.order);
  await emitUpsertEvents(ctx, r);
  return { status: 200, body: { ok: true, orderId: r.orderId, created: r.created } };
}

export function registerOrderHooks(ctx: AppContext, app: App) {
  app.post("/hooks/stripe", async (c) => {
    const raw = await c.req.text();
    const out = await processStripeWebhook(ctx, raw, c.req.raw.headers);
    return c.json(out.body, out.status);
  });
}

function customerNames(ctx: AppContext, ids: string[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const cid of new Set(ids)) {
    const r = ctx.db.get<{ name_enc: string }>("SELECT name_enc FROM customers WHERE id = ?", cid);
    if (r) m.set(cid, ctx.crypto.decrypt(r.name_enc, `customers.name.${cid}`));
  }
  return m;
}

function customerIdsForQuery(ctx: AppContext, q: string): string[] {
  const ids = new Set<string>();
  if (q.includes("@")) {
    for (const r of ctx.db.all<{ id: string }>("SELECT id FROM customers WHERE email_bi = ?", ctx.crypto.blindIndex("customers.email", q))) ids.add(r.id);
  }
  if (/^[\d\s+()-]{6,}$/.test(q)) {
    for (const r of ctx.db.all<{ id: string }>("SELECT id FROM customers WHERE phone_bi = ?", ctx.crypto.blindPhone("customers.phone", q))) ids.add(r.id);
  }
  for (const c of searchCustomersByName(ctx, q, 500)) ids.add(c.id);
  return [...ids];
}

export function registerOrderRoutes(ctx: AppContext, r: Router) {
  r.add({
    method: "get", path: "/catalog", perm: "session", summary: "Product catalogue", response: S.catalogResponse,
    handler: () => ({ products: CATALOG }),
  });

  r.add({
    method: "get", path: "/orders", perm: "orders:read", summary: "List orders", response: S.ordersResponse,
    query: z.object({
      status: z.string().optional(), payment: z.string().optional(), fulfilment: z.string().optional(),
      q: z.string().trim().max(200).optional(), limit: z.string().optional(), offset: z.string().optional(),
    }),
    handler: ({ user, query }) => {
      const { limit, offset } = pageParams(query);
      const where: string[] = [];
      const params: (string | number)[] = [];
      if (query.status) { where.push("o.status = ?"); params.push(query.status); }
      if (query.payment) { where.push("o.payment_status = ?"); params.push(query.payment); }
      if (query.fulfilment) { where.push("o.fulfilment = ?"); params.push(query.fulfilment); }
      if (query.q) {
        const num = query.q.match(/^(?:bs-?(\d+)|(\d{1,6}))$/i);
        if (num) {
          where.push("o.number = ?"); params.push(Number(num[1] ?? num[2]));
        } else {
          const ids = customerIdsForQuery(ctx, query.q);
          if (!ids.length) where.push("0");
          else { where.push(`o.customer_id IN (${ids.map(() => "?").join(",")})`); params.push(...ids); }
        }
      }
      const w = where.length ? "WHERE " + where.join(" AND ") : "";
      const total = ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM orders o ${w}`, ...params)!.n;
      const rows = ctx.db.all<any>(
        `SELECT o.id, o.number, o.source, o.customer_id, o.payment_status, o.fulfilment, o.status, o.total_cents, o.created_at,
           (SELECT COUNT(*) FROM order_lines l WHERE l.order_id = o.id) AS line_count
         FROM orders o ${w} ORDER BY o.created_at DESC, o.number DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
      const names = customerNames(ctx, rows.map((x) => x.customer_id));
      ctx.audit.record({ userId: user.id, action: "order.list", entity: "order", detail: { count: rows.length } });
      return {
        total, limit, offset,
        orders: rows.map((x) => ({
          id: x.id, number: x.number, label: orderLabel(x.number), source: x.source, customerId: x.customer_id,
          customerName: names.get(x.customer_id) ?? null, paymentStatus: x.payment_status, fulfilment: x.fulfilment,
          status: x.status, totalCents: x.total_cents, lineCount: x.line_count, createdAt: x.created_at,
        })),
      };
    },
  });

  r.add({
    method: "post", path: "/orders/sync", perm: "orders:write", summary: "Pull recent orders from the payment provider", response: S.syncResponse,
    handler: async ({ user }) => {
      const list = await ctx.providers.payments.listRecentOrders();
      let created = 0, updated = 0;
      for (const ext of list) {
        const res = upsertExternalOrder(ctx, ext);
        if (res.created) created++; else updated++;
        await emitUpsertEvents(ctx, res);
      }
      ctx.audit.record({ userId: user.id, action: "order.sync", entity: "order", detail: { created, updated } });
      return { created, updated, total: list.length };
    },
  });

  r.add({
    method: "get", path: "/orders/:id", perm: "orders:read", summary: "Order detail", params: id, response: S.orderDetailResponse,
    handler: ({ user, params }) => {
      const o = getOrderForRender(ctx, params.id);
      if (!o) throw notFound("Order not found");
      ctx.audit.record({ userId: user.id, action: "order.view", entity: "order", entityId: o.id });
      return { order: o, unpackedLines: unpackedLines(ctx, o.id) };
    },
  });

  r.add({
    method: "post", path: "/orders", perm: "orders:write", summary: "Create a manual order (draft invoice)",
    body: manualOrderBody, status: 201, response: S.createOrderResponse,
    handler: async ({ user, body }) => {
      const res = await createManualOrder(ctx, body, user.id);
      return { orderId: res.orderId, number: res.number, label: orderLabel(res.number), deliveryFee: deliveryFeeFor(body.fulfilment === "delivery" ? body.address : null) };
    },
  });

  r.add({
    method: "post", path: "/orders/:id/finalize", perm: "orders:write", summary: "Finalise a draft invoice", params: id, response: S.finalizeResponse,
    handler: async ({ user, params }) => finalizeOrder(ctx, params.id, user.id),
  });

  r.add({
    method: "post", path: "/orders/:id/mark-paid", perm: "orders:pay", summary: "Mark an unpaid invoice paid out-of-band", params: id, response: okResponse,
    handler: async ({ user, params }) => {
      await markOrderPaid(ctx, params.id, user.id);
      return { ok: true };
    },
  });

  r.add({
    method: "patch", path: "/orders/:id", perm: "orders:write", summary: "Change fulfilment, address or notes", params: id, response: okResponse,
    body: z.object({
      fulfilment: z.enum(["pickup", "delivery"]).optional(),
      address: z.string().max(500).nullable().optional(),
      notes: z.string().max(2000).nullable().optional(),
    }),
    handler: ({ user, params, body }) => {
      const o = getOrderRow(ctx, params.id);
      if (!o) throw notFound("Order not found");
      if (o.status === "completed" || o.status === "cancelled") throw conflict("Order can no longer be changed", "order_closed");
      const fulfilment = body.fulfilment ?? o.fulfilment;
      const curAddress = o.address_enc ? ctx.crypto.decrypt(o.address_enc, `orders.address.${o.id}`) : null;
      const address = body.address !== undefined ? (body.address?.trim() || null) : curAddress;
      if (fulfilment === "delivery" && !address) throw badRequest("A delivery address is required", "address_required");
      const notes = body.notes !== undefined ? (body.notes?.trim() || null) : undefined;
      // A draft manual invoice has no money attached yet, so its delivery fee follows the fulfilment and address.
      // Paid, finalized and Stripe-created orders keep the amounts the customer was charged.
      const reprice = o.source === "manual" && o.payment_status === "draft";
      const feeCents = reprice ? (fulfilment === "delivery" ? deliveryFeeFor(address).feeCents : 0) : o.delivery_fee_cents;
      const totalCents = o.total_cents - o.delivery_fee_cents + feeCents;
      ctx.db.run(
        "UPDATE orders SET delivery_fee_cents = ?, total_cents = ?, fulfilment = ?, address_enc = ?, notes_enc = CASE WHEN ? THEN ? ELSE notes_enc END, updated_at = ? WHERE id = ?",
        feeCents, totalCents,
        fulfilment,
        address ? ctx.crypto.encrypt(address, `orders.address.${o.id}`) : null,
        notes !== undefined ? 1 : 0,
        notes ? ctx.crypto.encrypt(notes, `orders.notes.${o.id}`) : null,
        now(), o.id,
      );
      ctx.audit.record({ userId: user.id, action: "order.update", entity: "order", entityId: o.id, detail: { fields: Object.keys(body) } });
      return { ok: true };
    },
  });

  r.add({
    method: "post", path: "/orders/:id/status", perm: "orders:read", summary: "Move an order through its lifecycle", params: id, response: S.statusChangeResponse,
    body: z.object({ status: z.enum(["packing", "ready", "completed", "cancelled"]) }),
    handler: async ({ user, params, body }) => {
      const need = body.status === "completed" ? "orders:complete" : body.status === "cancelled" ? "orders:write" : null;
      const allowed = need ? can(user.role, need) : can(user.role, "orders:write") || can(user.role, "orders:pack");
      if (!allowed) throw forbidden();
      const res = await setOrderStatus(ctx, params.id, body.status, user.id);
      return { ok: true, status: res.to, unpackedLines: res.unpackedLines };
    },
  });

  r.add({
    method: "get", path: "/customers", perm: "orders:read", summary: "Search customers", response: S.customersResponse,
    query: z.object({ q: z.string().trim().max(200).optional(), limit: z.string().optional(), offset: z.string().optional() }),
    handler: ({ user, query }) => {
      const { limit, offset } = pageParams(query);
      let ids: string[];
      if (query.q) ids = customerIdsForQuery(ctx, query.q).slice(offset, offset + limit);
      else ids = ctx.db.all<{ id: string }>("SELECT id FROM customers ORDER BY created_at DESC LIMIT ? OFFSET ?", limit, offset).map((x) => x.id);
      const customers = ids.map((cid) => getCustomerContact(ctx, cid)!).filter(Boolean);
      ctx.audit.record({ userId: user.id, action: "customer.list", entity: "customer", detail: { count: customers.length } });
      return { customers };
    },
  });

  r.add({
    method: "get", path: "/customers/:id", perm: "orders:read", summary: "Customer with order history", params: id, response: S.customerDetailResponse,
    handler: ({ user, params }) => {
      const c = getCustomerContact(ctx, params.id);
      if (!c) throw notFound("Customer not found");
      const orders = ctx.db.all<any>(
        "SELECT id, number, payment_status, fulfilment, status, total_cents, created_at FROM orders WHERE customer_id = ? ORDER BY created_at DESC", params.id)
        .map((o) => ({ id: o.id, number: o.number, label: orderLabel(o.number), paymentStatus: o.payment_status, fulfilment: o.fulfilment, status: o.status, totalCents: o.total_cents, createdAt: o.created_at }));
      ctx.audit.record({ userId: user.id, action: "customer.view", entity: "customer", entityId: c.id });
      return { customer: c, orders };
    },
  });

  if (ctx.config.env !== "production") {
    r.add({
      method: "post", path: "/dev/orders/simulate-checkout", perm: "orders:write", summary: "DEV: deliver a signed Stripe checkout webhook", response: S.simulateCheckoutResponse,
      body: z.object({
        name: z.string().optional(), email: z.string().optional(), phone: z.string().optional(),
        fulfilment: z.enum(["pickup", "delivery"]).optional(), address: z.string().optional(),
        lines: z.array(z.object({ productSlug: z.string(), variantId: z.string().optional(), qty: z.number().int().min(1) })).optional(),
      }).optional().default({}),
      handler: async ({ body }) => {
        const payments = ctx.providers.payments as unknown as { buildWebhook?: (o: ExternalOrder, id?: string) => { rawBody: string; headers: Record<string, string> } };
        if (!payments.buildWebhook) throw badRequest("Simulation needs the stub payments provider");
        const fulfilment = body.fulfilment ?? "delivery";
        const address = fulfilment === "delivery" ? body.address ?? "5 Simulated St, Norwood SA 5067" : null;
        const specs = body.lines ?? [{ productSlug: "original", qty: 7 }];
        const lines = specs.map((l) => {
          const p = CATALOG.find((x) => x.slug === l.productSlug);
          if (!p) throw badRequest(`Unknown product: ${l.productSlug}`);
          const v = p.variants?.find((x) => x.id === l.variantId) ?? p.variants?.[0];
          return { productSlug: p.slug, name: p.name, variantName: v?.name ?? null, qty: l.qty, unitCents: v?.priceCents ?? p.priceCents };
        });
        const fee = fulfilment === "delivery" ? deliveryFeeFor(address).feeCents : 0;
        const tag = randomUUID().slice(0, 6);
        const ext: ExternalOrder = {
          externalId: "cs_sim_" + tag, kind: "checkout", paymentStatus: "paid",
          customer: { name: body.name ?? "Simulated Customer", email: body.email ?? `sim-${tag}@example.test`, phone: body.phone ?? "0400 111 222", stripeCustomerId: "cus_sim_" + tag },
          fulfilment, address, lines, deliveryFeeCents: fee,
          totalCents: lines.reduce((s, l) => s + l.qty * l.unitCents, 0) + fee, createdAt: now(),
        };
        const wh = payments.buildWebhook(ext);
        const out = await processStripeWebhook(ctx, wh.rawBody, new Headers(wh.headers));
        return out.body;
      },
    });
  }
}

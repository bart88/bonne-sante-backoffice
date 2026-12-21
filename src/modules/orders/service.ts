import { randomUUID } from "node:crypto";
import type { AppContext } from "../../types.ts";
import type { ExternalLine, ExternalOrder } from "../../providers/types.ts";
import { findProduct } from "../../catalog.ts";
import { badRequest, conflict, HttpError, notFound } from "../../http.ts";
import { deliveryFeeFor } from "./delivery.ts";

export interface ManualOrderInput {
  customer: { name: string; email: string; phone: string };
  fulfilment: "pickup" | "delivery";
  address?: string | null;
  notes?: string | null;
  lines: { productSlug: string; variantId?: string; qty: number; options?: Record<string, string> }[];
}

const now = () => new Date().toISOString();
const clean = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

export const orderLabel = (n: number) => `BS-${n}`;

// ---- customers ---------------------------------------------------------------

export function findOrCreateCustomer(
  ctx: AppContext,
  c: { name: string; email?: string | null; phone?: string | null; stripeCustomerId?: string | null },
): string {
  const email = clean(c.email);
  const phone = clean(c.phone);
  const stripeId = clean(c.stripeCustomerId);
  const emailBi = email ? ctx.crypto.blindIndex("customers.email", email) : null;
  const phoneBi = phone ? ctx.crypto.blindPhone("customers.phone", phone) : null;

  return ctx.db.tx(() => {
    let row: { id: string; stripe_customer_id: string | null } | undefined;
    if (stripeId) row = ctx.db.get("SELECT id, stripe_customer_id FROM customers WHERE stripe_customer_id = ?", stripeId);
    if (!row && emailBi) row = ctx.db.get("SELECT id, stripe_customer_id FROM customers WHERE email_bi = ? ORDER BY created_at LIMIT 1", emailBi);
    if (row) {
      if (stripeId && !row.stripe_customer_id) {
        const taken = ctx.db.get("SELECT 1 AS x FROM customers WHERE stripe_customer_id = ?", stripeId);
        if (!taken) ctx.db.run("UPDATE customers SET stripe_customer_id = ? WHERE id = ?", stripeId, row.id);
      }
      return row.id;
    }
    const id = randomUUID();
    ctx.db.run(
      `INSERT INTO customers (id, stripe_customer_id, name_enc, email_enc, email_bi, phone_enc, phone_bi, created_at)
       VALUES (?,?,?,?,?,?,?,?)`,
      id, stripeId,
      ctx.crypto.encrypt(c.name.trim() || "Unknown", `customers.name.${id}`),
      email ? ctx.crypto.encrypt(email, `customers.email.${id}`) : null, emailBi,
      phone ? ctx.crypto.encrypt(phone, `customers.phone.${id}`) : null, phoneBi,
      now(),
    );
    return id;
  });
}

export function getCustomerName(ctx: AppContext, customerId: string): string | null {
  const r = ctx.db.get<{ name_enc: string }>("SELECT name_enc FROM customers WHERE id = ?", customerId);
  return r ? ctx.crypto.decrypt(r.name_enc, `customers.name.${customerId}`) : null;
}

export function searchCustomersByName(ctx: AppContext, q: string, limit = 20): { id: string; name: string }[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const out: { id: string; name: string }[] = [];
  for (const r of ctx.db.all<{ id: string; name_enc: string }>("SELECT id, name_enc FROM customers ORDER BY created_at DESC")) {
    const name = ctx.crypto.decrypt(r.name_enc, `customers.name.${r.id}`);
    if (name.toLowerCase().includes(needle)) {
      out.push({ id: r.id, name });
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function getCustomerContact(ctx: AppContext, customerId: string) {
  const r = ctx.db.get<{ id: string; name_enc: string; email_enc: string | null; phone_enc: string | null; created_at: string }>(
    "SELECT id, name_enc, email_enc, phone_enc, created_at FROM customers WHERE id = ?", customerId);
  if (!r) return null;
  return {
    id: r.id,
    name: ctx.crypto.decrypt(r.name_enc, `customers.name.${r.id}`),
    email: r.email_enc ? ctx.crypto.decrypt(r.email_enc, `customers.email.${r.id}`) : null,
    phone: r.phone_enc ? ctx.crypto.decrypt(r.phone_enc, `customers.phone.${r.id}`) : null,
    createdAt: r.created_at,
  };
}

// ---- orders --------------------------------------------------------------------

function nextOrderNumber(ctx: AppContext): number {
  const r = ctx.db.get<{ m: number | null }>("SELECT MAX(number) AS m FROM orders");
  return (r?.m ?? 1000) + 1;
}

function insertLines(ctx: AppContext, orderId: string, lines: ExternalLine[]) {
  lines.forEach((l, i) => {
    ctx.db.run(
      "INSERT INTO order_lines (id, order_id, position, product_slug, name, variant_name, options_json, qty, unit_cents) VALUES (?,?,?,?,?,?,?,?,?)",
      randomUUID(), orderId, i, l.productSlug, l.name, l.variantName ?? null,
      l.options && Object.keys(l.options).length ? JSON.stringify(l.options) : null, l.qty, l.unitCents,
    );
  });
}

function insertOrder(
  ctx: AppContext,
  o: {
    externalId: string | null; source: "checkout" | "invoice" | "manual"; customerId: string; paymentStatus: string;
    fulfilment: string; address?: string | null; notes?: string | null; deliveryFeeCents: number; totalCents: number;
    hostedUrl?: string | null; createdAt?: string; lines: ExternalLine[];
  },
): { orderId: string; number: number } {
  const id = randomUUID();
  const number = nextOrderNumber(ctx);
  const ts = now();
  const address = clean(o.address);
  const notes = clean(o.notes);
  ctx.db.run(
    `INSERT INTO orders (id, number, external_id, source, customer_id, payment_status, fulfilment, status, address_enc, notes_enc,
       delivery_fee_cents, total_cents, hosted_url, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,'new',?,?,?,?,?,?,?)`,
    id, number, o.externalId, o.source, o.customerId, o.paymentStatus, o.fulfilment,
    address ? ctx.crypto.encrypt(address, `orders.address.${id}`) : null,
    notes ? ctx.crypto.encrypt(notes, `orders.notes.${id}`) : null,
    o.deliveryFeeCents, o.totalCents, o.hostedUrl ?? null, o.createdAt ?? ts, ts,
  );
  insertLines(ctx, id, o.lines);
  return { orderId: id, number };
}

export interface UpsertResult { orderId: string; number: number; created: boolean; becamePaid: boolean }

/** Inserts or updates an order from the payment provider. Never overwrites the local `status`. Synchronous DB work only. */
export function upsertExternalOrder(ctx: AppContext, ext: ExternalOrder): UpsertResult {
  return ctx.db.tx(() => {
    const existing = ctx.db.get<{ id: string; number: number; payment_status: string }>(
      "SELECT id, number, payment_status FROM orders WHERE external_id = ?", ext.externalId);
    if (existing) {
      ctx.db.run(
        "UPDATE orders SET payment_status = ?, total_cents = ?, delivery_fee_cents = ?, hosted_url = COALESCE(?, hosted_url), updated_at = ? WHERE id = ?",
        ext.paymentStatus, ext.totalCents, ext.deliveryFeeCents, ext.hostedUrl ?? null, now(), existing.id,
      );
      return { orderId: existing.id, number: existing.number, created: false, becamePaid: existing.payment_status !== "paid" && ext.paymentStatus === "paid" };
    }
    const customerId = findOrCreateCustomer(ctx, ext.customer);
    const { orderId, number } = insertOrder(ctx, {
      externalId: ext.externalId, source: ext.kind, customerId, paymentStatus: ext.paymentStatus,
      fulfilment: ext.fulfilment, address: ext.address, deliveryFeeCents: ext.deliveryFeeCents, totalCents: ext.totalCents,
      hostedUrl: ext.hostedUrl, createdAt: ext.createdAt, lines: ext.lines,
    });
    return { orderId, number, created: true, becamePaid: ext.paymentStatus === "paid" };
  });
}

export async function emitUpsertEvents(ctx: AppContext, r: UpsertResult): Promise<void> {
  if (r.created) await ctx.events.emit("order.created", { orderId: r.orderId, number: r.number });
  if (r.becamePaid) await ctx.events.emit("order.paid", { orderId: r.orderId, number: r.number });
}

export async function createManualOrder(ctx: AppContext, input: ManualOrderInput, userId: string): Promise<{ orderId: string; number: number }> {
  if (!input.lines.length) throw badRequest("An order needs at least one line");
  if (input.fulfilment === "delivery" && !clean(input.address)) throw badRequest("A delivery address is required", "address_required");

  // Prices always come from the catalogue.
  const lines: ExternalLine[] = input.lines.map((l) => {
    const p = findProduct(l.productSlug);
    if (!p) throw badRequest(`Unknown product: ${l.productSlug}`, "unknown_product");
    if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > 1000) throw badRequest("Invalid quantity");
    let unitCents = p.priceCents;
    let variantName: string | null = null;
    if (p.variants?.length) {
      const v = p.variants.find((x) => x.id === l.variantId);
      if (!v) throw badRequest(`Choose a variant for ${p.name}`, "variant_required");
      unitCents = v.priceCents;
      variantName = v.name;
    } else if (l.variantId) {
      throw badRequest(`${p.name} has no variants`, "unknown_variant");
    }
    return { productSlug: p.slug, name: p.name, variantName, options: l.options ?? null, qty: l.qty, unitCents };
  });

  const fee = input.fulfilment === "delivery" ? deliveryFeeFor(input.address).feeCents : 0;
  const subtotal = lines.reduce((s, l) => s + l.qty * l.unitCents, 0);
  const address = input.fulfilment === "delivery" ? clean(input.address) : null;

  const invoice = await ctx.providers.payments.createDraftInvoice({
    customer: { name: input.customer.name, email: input.customer.email, phone: input.customer.phone },
    lines, deliveryFeeCents: fee, fulfilment: input.fulfilment, address,
  });

  const res = ctx.db.tx(() => {
    const customerId = findOrCreateCustomer(ctx, { ...input.customer, stripeCustomerId: invoice.customer.stripeCustomerId });
    return insertOrder(ctx, {
      externalId: invoice.externalId, source: "manual", customerId, paymentStatus: "draft",
      fulfilment: input.fulfilment, address, notes: input.notes, deliveryFeeCents: fee, totalCents: subtotal + fee, lines,
    });
  });
  ctx.audit.record({ userId, action: "order.create", entity: "order", entityId: res.orderId, detail: { number: res.number, source: "manual", lines: lines.length } });
  await ctx.events.emit("order.created", { orderId: res.orderId, number: res.number });
  return res;
}

interface OrderRow {
  id: string; number: number; external_id: string | null; source: string; customer_id: string; payment_status: string;
  fulfilment: string; status: string; address_enc: string | null; notes_enc: string | null; delivery_fee_cents: number;
  total_cents: number; hosted_url: string | null; created_at: string; updated_at: string; completed_at: string | null;
}

export function getOrderRow(ctx: AppContext, orderId: string): OrderRow | undefined {
  return ctx.db.get<OrderRow>("SELECT * FROM orders WHERE id = ?", orderId);
}

/** A failing payment provider is a 502 with a stable code, not an anonymous 500. The provider's message is not forwarded (it could contain customer data). */
async function providerCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    throw new HttpError(502, "payment_provider_error", "The payment provider could not complete that request. Try again, or check the invoice in Stripe.");
  }
}

export async function finalizeOrder(ctx: AppContext, orderId: string, userId: string): Promise<{ hostedUrl: string | null }> {
  const o = getOrderRow(ctx, orderId);
  if (!o) throw notFound("Order not found");
  if (o.payment_status !== "draft" || !o.external_id) throw conflict("Only a draft invoice can be finalised", "not_draft");
  const ext = await providerCall(() => ctx.providers.payments.finalizeInvoice(o.external_id!));
  ctx.db.run("UPDATE orders SET payment_status = ?, hosted_url = ?, updated_at = ? WHERE id = ?", ext.paymentStatus, ext.hostedUrl ?? null, now(), orderId);
  ctx.audit.record({ userId, action: "order.finalize", entity: "order", entityId: orderId, detail: { number: o.number } });
  return { hostedUrl: ext.hostedUrl ?? null };
}

export async function markOrderPaid(ctx: AppContext, orderId: string, userId: string): Promise<void> {
  const o = getOrderRow(ctx, orderId);
  if (!o) throw notFound("Order not found");
  if (o.payment_status !== "unpaid" || !o.external_id) throw conflict("Only an unpaid order can be marked paid", "not_unpaid");
  const ext = await providerCall(() => ctx.providers.payments.markInvoicePaidOutOfBand(o.external_id!));
  ctx.db.run("UPDATE orders SET payment_status = ?, updated_at = ? WHERE id = ?", ext.paymentStatus, now(), orderId);
  ctx.audit.record({ userId, action: "order.mark_paid", entity: "order", entityId: orderId, detail: { number: o.number } });
  await ctx.events.emit("order.paid", { orderId, number: o.number });
}

// ---- status ----------------------------------------------------------------------

const TRANSITIONS: Record<string, string[]> = {
  new: ["packing", "cancelled"],
  packing: ["ready", "cancelled"],
  ready: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export function unpackedLines(ctx: AppContext, orderId: string) {
  return ctx.db.all<{ id: string; product_slug: string; qty: number; packed: number }>(
    `SELECT l.id, l.product_slug, l.qty, COALESCE((SELECT SUM(b.qty) FROM order_line_batches b WHERE b.order_line_id = l.id), 0) AS packed
     FROM order_lines l WHERE l.order_id = ? ORDER BY l.position`, orderId,
  ).filter((l) => l.packed < l.qty).map((l) => ({ lineId: l.id, productSlug: l.product_slug, qty: l.qty, packed: l.packed }));
}

/** Validates and applies a status change. Permission checks for who may request it live in the route. */
export async function setOrderStatus(ctx: AppContext, orderId: string, to: string, userId: string) {
  const o = getOrderRow(ctx, orderId);
  if (!o) throw notFound("Order not found");
  if (!(TRANSITIONS[o.status] ?? []).includes(to)) throw conflict(`Cannot move an order from ${o.status} to ${to}`, "invalid_transition");
  if (to === "completed" && o.payment_status !== "paid") throw conflict("Order is not paid", "unpaid");
  const ts = now();
  ctx.db.run("UPDATE orders SET status = ?, updated_at = ?, completed_at = ? WHERE id = ?", to, ts, to === "completed" ? ts : o.completed_at, orderId);
  ctx.audit.record({ userId, action: "order.status", entity: "order", entityId: orderId, detail: { from: o.status, to } });
  await ctx.events.emit("order.status_changed", { orderId, from: o.status, to });
  return { from: o.status, to, unpackedLines: to === "ready" || to === "completed" ? unpackedLines(ctx, orderId) : [] };
}

// ---- rendering ------------------------------------------------------------------

export function getOrderForRender(ctx: AppContext, orderId: string) {
  const o = getOrderRow(ctx, orderId);
  if (!o) return null;
  const customer = getCustomerContact(ctx, o.customer_id);
  const lines = ctx.db.all<{
    id: string; position: number; product_slug: string; name: string; variant_name: string | null; options_json: string | null; qty: number; unit_cents: number;
  }>("SELECT * FROM order_lines WHERE order_id = ? ORDER BY position", orderId).map((l) => {
    const batches = ctx.db.all<{ id: string; batch_id: string; batch_number: string; qty: number; packed_at: string }>(
      `SELECT a.id, a.batch_id, b.batch_number, a.qty, a.packed_at FROM order_line_batches a JOIN batches b ON b.id = a.batch_id
       WHERE a.order_line_id = ? ORDER BY a.packed_at`, l.id,
    ).map((a) => ({ id: a.id, batchId: a.batch_id, batchNumber: a.batch_number, qty: a.qty, packedAt: a.packed_at }));
    return {
      id: l.id, productSlug: l.product_slug, name: l.name, variantName: l.variant_name,
      options: l.options_json ? (JSON.parse(l.options_json) as Record<string, string>) : null,
      qty: l.qty, unitCents: l.unit_cents, packed: batches.reduce((s, b) => s + b.qty, 0), batches,
    };
  });
  return {
    id: o.id, number: o.number, label: orderLabel(o.number), source: o.source, externalId: o.external_id,
    paymentStatus: o.payment_status, fulfilment: o.fulfilment, status: o.status,
    address: o.address_enc ? ctx.crypto.decrypt(o.address_enc, `orders.address.${o.id}`) : null,
    notes: o.notes_enc ? ctx.crypto.decrypt(o.notes_enc, `orders.notes.${o.id}`) : null,
    deliveryFeeCents: o.delivery_fee_cents, totalCents: o.total_cents, hostedUrl: o.hosted_url,
    createdAt: o.created_at, updatedAt: o.updated_at, completedAt: o.completed_at,
    customer, lines,
  };
}

import type { AppContext } from "../../types.ts";
import { notFound } from "../../http.ts";
import type { Data } from "./template.ts";

export const PRINT_KINDS = ["order", "delivery", "pickup", "batch"] as const;
export type PrintKind = (typeof PRINT_KINDS)[number];

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const TZ = "Australia/Adelaide";
const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-AU", { timeZone: TZ, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const PAYMENT_LABEL: Record<string, string> = { paid: "PAID", unpaid: "UNPAID", draft: "DRAFT INVOICE", void: "VOID" };

interface OrderRow {
  id: string; number: number; customer_id: string; payment_status: string; fulfilment: string; status: string;
  address_enc: string | null; notes_enc: string | null; delivery_fee_cents: number; total_cents: number; updated_at: string;
}

function loadOrder(ctx: AppContext, orderId: string) {
  const o = ctx.db.get<OrderRow>("SELECT * FROM orders WHERE id = ?", orderId);
  if (!o) throw notFound("Order not found");
  const c = ctx.db.get<{ name_enc: string; phone_enc: string | null }>("SELECT name_enc, phone_enc FROM customers WHERE id = ?", o.customer_id);
  const lines = ctx.db.all<{ id: string; name: string; variant_name: string | null; options_json: string | null; qty: number }>(
    "SELECT * FROM order_lines WHERE order_id = ? ORDER BY position", orderId);
  const lineData = lines.map((l) => {
    let options = "";
    if (l.options_json) {
      try { options = Object.entries(JSON.parse(l.options_json) as Record<string, string>).map(([k, v]) => `${k}: ${v}`).join(", "); } catch { /* ignore */ }
    }
    const batches = ctx.db.all<{ batch_number: string }>(
      `SELECT DISTINCT b.batch_number FROM order_line_batches x JOIN batches b ON b.id = x.batch_id WHERE x.order_line_id = ? ORDER BY b.batch_number`, l.id,
    ).map((r) => r.batch_number).join(", ");
    return {
      qty: l.qty, name: l.name, variant: l.variant_name ?? "", options, batches,
      label: `${l.qty} x ${l.name}${l.variant_name ? ` (${l.variant_name})` : ""}`,
    };
  });
  return {
    number: `BS-${o.number}`,
    customerName: c ? ctx.crypto.decrypt(c.name_enc, `customers.name.${o.customer_id}`) : "",
    customerPhone: c?.phone_enc ? ctx.crypto.decrypt(c.phone_enc, `customers.phone.${o.customer_id}`) : "",
    address: ctx.crypto.decryptOpt(o.address_enc, `orders.address.${o.id}`) ?? "",
    notes: ctx.crypto.decryptOpt(o.notes_enc, `orders.notes.${o.id}`) ?? "",
    order: o, lines: lineData,
  };
}

/** Builds the template data for a print kind, decrypting personal fields. Throws 404 if the entity does not exist. */
export function buildData(ctx: AppContext, kind: PrintKind, entityId: string): Data {
  const printedAt = fmtDateTime(new Date().toISOString());
  if (kind === "batch") {
    const b = ctx.db.get<{ batch_number: string; product_name: string; made_on: string; best_before: string; quantity: number }>(
      "SELECT * FROM batches WHERE id = ?", entityId);
    if (!b) throw notFound("Batch not found");
    return { batchNumber: b.batch_number, productName: b.product_name, madeOn: b.made_on, bestBefore: b.best_before, quantity: b.quantity, printedAt };
  }
  const o = loadOrder(ctx, entityId);
  const payment = PAYMENT_LABEL[o.order.payment_status] ?? o.order.payment_status.toUpperCase();
  const fulfilment = o.order.fulfilment === "delivery" ? "DELIVERY" : "PICKUP";
  const base = {
    number: o.number,
    customer: { name: o.customerName, phone: o.customerPhone },
    fulfilment, address: o.order.fulfilment === "delivery" ? o.address : "", notes: o.notes,
    paymentStatus: payment, status: o.order.status, printedAt,
  };
  if (kind === "order") {
    return {
      ...base, lines: o.lines,
      deliveryFeeFormatted: o.order.delivery_fee_cents ? money(o.order.delivery_fee_cents) : "",
      totalFormatted: money(o.order.total_cents),
    };
  }
  const itemsSummary = o.lines.map((l) => l.label).join("; ");
  if (kind === "delivery") return { ...base, itemsSummary };
  return {
    ...base, itemsSummary, lines: o.lines,
    readyAt: o.order.status === "ready" || o.order.status === "completed" ? fmtDateTime(o.order.updated_at) : "",
  };
}

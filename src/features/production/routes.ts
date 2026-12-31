import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { AppContext } from "../../types.ts";
import { CATALOG, findProduct } from "../../catalog.ts";
import { badRequest, conflict, notFound } from "../../http.ts";
import type { Router } from "../../http.ts";
import { okResponse } from "../common-schemas.ts";
import * as S from "./schemas.ts";
import { getCustomerContact, getOrderRow, orderLabel, setOrderStatus } from "../orders/service.ts";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const today = () => new Date().toISOString().slice(0, 10);
const now = () => new Date().toISOString();

const BATCH_SQL = `SELECT b.*, COALESCE((SELECT SUM(a.qty) FROM order_line_batches a WHERE a.batch_id = b.id), 0) AS allocated FROM batches b`;

function present(b: any) {
  return {
    id: b.id, batchNumber: b.batch_number, productSlug: b.product_slug, productName: b.product_name, quantity: b.quantity,
    allocated: b.allocated, remaining: b.quantity - b.allocated, madeOn: b.made_on, bestBefore: b.best_before,
    notes: b.notes, voided: !!b.voided, createdAt: b.created_at,
  };
}

export function registerProductionRoutes(ctx: AppContext, r: Router) {
  r.add({
    method: "get", path: "/batches", perm: "production:read", summary: "List batches", response: S.batchesResponse,
    query: z.object({ product: z.string().optional(), from: date.optional(), to: date.optional(), q: z.string().max(60).optional() }),
    handler: ({ query }) => {
      const where: string[] = [];
      const params: string[] = [];
      if (query.product) { where.push("b.product_slug = ?"); params.push(query.product); }
      if (query.from) { where.push("b.made_on >= ?"); params.push(query.from); }
      if (query.to) { where.push("b.made_on <= ?"); params.push(query.to); }
      if (query.q) { where.push("b.batch_number LIKE ?"); params.push(`%${query.q.replace(/[%_]/g, "")}%`); }
      const rows = ctx.db.all(`${BATCH_SQL} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY b.made_on DESC, b.batch_number DESC LIMIT 500`, ...params);
      return { batches: rows.map(present) };
    },
  });

  r.add({
    method: "get", path: "/batches/:id", perm: "production:read", summary: "Batch detail with allocations", response: S.batchDetailResponse,
    params: z.object({ id: z.string() }),
    handler: ({ user, params }) => {
      const b = ctx.db.get(`${BATCH_SQL} WHERE b.id = ?`, params.id);
      if (!b) throw notFound("Batch not found");
      const allocations = ctx.db.all<any>(
        `SELECT a.id, a.qty, a.packed_at, l.id AS line_id, o.id AS order_id, o.number FROM order_line_batches a
         JOIN order_lines l ON l.id = a.order_line_id JOIN orders o ON o.id = l.order_id WHERE a.batch_id = ? ORDER BY a.packed_at`, params.id)
        .map((a) => ({ allocationId: a.id, orderId: a.order_id, orderNumber: a.number, orderLabel: orderLabel(a.number), lineId: a.line_id, qty: a.qty, packedAt: a.packed_at }));
      void user;
      return { batch: present(b), allocations };
    },
  });

  r.add({
    method: "post", path: "/batches", perm: "production:write", summary: "Record a production batch", status: 201, response: S.batch,
    body: z.object({
      productSlug: z.string(), quantity: z.number().int().min(1).max(100000),
      madeOn: date.optional(), bestBefore: date, notes: z.string().max(1000).nullish(),
    }),
    handler: ({ user, body }) => {
      const p = findProduct(body.productSlug);
      if (!p) throw badRequest("Unknown product", "unknown_product");
      const madeOn = body.madeOn ?? today();
      if (body.bestBefore < madeOn) throw badRequest("Best before cannot be earlier than the made-on date");
      const yymmdd = madeOn.slice(2, 4) + madeOn.slice(5, 7) + madeOn.slice(8, 10);
      const id = randomUUID();
      for (let attempt = 0; attempt < 10; attempt++) {
        const n = ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM batches WHERE product_slug = ? AND made_on = ?", p.slug, madeOn)!.n + 1 + attempt;
        const batchNumber = `${yymmdd}-${p.code}-${String(n).padStart(2, "0")}`;
        try {
          ctx.db.run(
            `INSERT INTO batches (id, batch_number, product_slug, product_name, quantity, made_on, best_before, notes, voided, created_by, created_at)
             VALUES (?,?,?,?,?,?,?,?,0,?,?)`,
            id, batchNumber, p.slug, p.name, body.quantity, madeOn, body.bestBefore, body.notes?.trim() || null, user.id, now());
        } catch (e) {
          if (String((e as Error).message).includes("UNIQUE")) continue;
          throw e;
        }
        ctx.audit.record({ userId: user.id, action: "batch.create", entity: "batch", entityId: id, detail: { batchNumber, quantity: body.quantity } });
        return present(ctx.db.get(`${BATCH_SQL} WHERE b.id = ?`, id));
      }
      throw conflict("Could not allocate a batch number, try again");
    },
  });

  r.add({
    method: "post", path: "/batches/:id/void", perm: "production:write", summary: "Void a batch (only when nothing is allocated)", response: okResponse,
    params: z.object({ id: z.string() }),
    handler: ({ user, params }) => {
      const b = ctx.db.get<any>(`${BATCH_SQL} WHERE b.id = ?`, params.id);
      if (!b) throw notFound("Batch not found");
      if (b.voided) throw conflict("Batch is already void", "already_void");
      if (b.allocated > 0) throw conflict("Batch has been packed into orders; undo those first", "batch_allocated");
      ctx.db.run("UPDATE batches SET voided = 1 WHERE id = ?", params.id);
      ctx.audit.record({ userId: user.id, action: "batch.void", entity: "batch", entityId: params.id, detail: { batchNumber: b.batch_number } });
      return { ok: true };
    },
  });

  const packParams = z.object({ orderId: z.string(), lineId: z.string() });

  r.add({
    method: "post", path: "/orders/:orderId/lines/:lineId/pack", perm: "orders:pack", summary: "Allocate a batch to an order line", response: S.packResponse,
    params: packParams, body: z.object({ batchId: z.string(), qty: z.number().int().min(1) }), status: 201,
    handler: async ({ user, params, body }) => {
      const order = getOrderRow(ctx, params.orderId);
      if (!order) throw notFound("Order not found");
      const line = ctx.db.get<{ id: string; product_slug: string; qty: number }>("SELECT id, product_slug, qty FROM order_lines WHERE id = ? AND order_id = ?", params.lineId, params.orderId);
      if (!line) throw notFound("Order line not found");
      if (order.status === "completed" || order.status === "cancelled") throw conflict("Order is closed", "order_closed");
      const batch = ctx.db.get<any>(`${BATCH_SQL} WHERE b.id = ?`, body.batchId);
      if (!batch) throw notFound("Batch not found");
      if (batch.voided) throw conflict("Batch is void", "batch_void");
      if (batch.product_slug !== line.product_slug) throw conflict("Batch is for a different product", "wrong_product");

      const allocationId = randomUUID();
      ctx.db.tx(() => {
        const packed = ctx.db.get<{ n: number }>("SELECT COALESCE(SUM(qty),0) AS n FROM order_line_batches WHERE order_line_id = ?", line.id)!.n;
        if (body.qty > line.qty - packed) throw conflict("Quantity exceeds what is left to pack on this line", "over_packed");
        const used = ctx.db.get<{ n: number }>("SELECT COALESCE(SUM(qty),0) AS n FROM order_line_batches WHERE batch_id = ?", batch.id)!.n;
        if (body.qty > batch.quantity - used) throw conflict("Quantity exceeds the batch's remaining stock", "batch_exhausted");
        ctx.db.run("INSERT INTO order_line_batches (id, order_line_id, batch_id, qty, packed_by, packed_at) VALUES (?,?,?,?,?,?)",
          allocationId, line.id, batch.id, body.qty, user.id, now());
      });
      ctx.audit.record({ userId: user.id, action: "order.pack", entity: "order", entityId: order.id, detail: { lineId: line.id, batchId: batch.id, qty: body.qty, allocationId } });
      if (order.status === "new") await setOrderStatus(ctx, order.id, "packing", user.id);
      return { allocationId, batchNumber: batch.batch_number };
    },
  });

  r.add({
    method: "delete", path: "/orders/:orderId/lines/:lineId/pack/:allocationId", perm: "orders:pack", summary: "Undo a packing allocation", response: okResponse,
    params: packParams.extend({ allocationId: z.string() }),
    handler: ({ user, params }) => {
      const order = getOrderRow(ctx, params.orderId);
      if (!order) throw notFound("Order not found");
      if (order.status === "completed") throw conflict("Order is completed", "order_closed");
      const a = ctx.db.get<{ id: string; qty: number; batch_id: string }>(
        `SELECT a.id, a.qty, a.batch_id FROM order_line_batches a JOIN order_lines l ON l.id = a.order_line_id
         WHERE a.id = ? AND l.id = ? AND l.order_id = ?`, params.allocationId, params.lineId, params.orderId);
      if (!a) throw notFound("Allocation not found");
      ctx.db.run("DELETE FROM order_line_batches WHERE id = ?", a.id);
      ctx.audit.record({ userId: user.id, action: "order.unpack", entity: "order", entityId: order.id, detail: { lineId: params.lineId, batchId: a.batch_id, qty: a.qty } });
      return { ok: true };
    },
  });

  r.add({
    method: "get", path: "/traceability/batch/:batchNumber", perm: "production:write", summary: "Recall trace: who received a batch", response: S.traceResponse,
    params: z.object({ batchNumber: z.string() }),
    handler: ({ user, params }) => {
      const b = ctx.db.get<any>(`${BATCH_SQL} WHERE b.batch_number = ?`, params.batchNumber);
      if (!b) throw notFound("Batch not found");
      const rows = ctx.db.all<any>(
        `SELECT a.qty, o.id AS order_id, o.number, o.status, o.customer_id FROM order_line_batches a
         JOIN order_lines l ON l.id = a.order_line_id JOIN orders o ON o.id = l.order_id WHERE a.batch_id = ? ORDER BY o.number`, b.id);
      const byOrder = new Map<string, any>();
      for (const x of rows) {
        const e = byOrder.get(x.order_id);
        if (e) e.qty += x.qty;
        else {
          const c = getCustomerContact(ctx, x.customer_id);
          byOrder.set(x.order_id, {
            orderId: x.order_id, orderNumber: x.number, orderLabel: orderLabel(x.number), orderStatus: x.status, qty: x.qty,
            customer: c ? { id: c.id, name: c.name, email: c.email, phone: c.phone } : null,
          });
        }
      }
      const orders = [...byOrder.values()];
      ctx.audit.record({ userId: user.id, action: "batch.trace", entity: "batch", entityId: b.id, detail: { batchNumber: b.batch_number, orders: orders.length } });
      return { batch: present(b), orders };
    },
  });

  r.add({
    method: "get", path: "/production/summary", perm: "production:read", summary: "Units made, open demand and stock", response: S.summaryResponse,
    handler: () => {
      const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      const made = new Map(ctx.db.all<{ s: string; n: number }>("SELECT product_slug AS s, SUM(quantity) AS n FROM batches WHERE voided = 0 AND made_on >= ? GROUP BY product_slug", since).map((x) => [x.s, x.n]));
      const demand = new Map(ctx.db.all<{ s: string; n: number }>(
        `SELECT l.product_slug AS s, SUM(l.qty) AS n FROM order_lines l JOIN orders o ON o.id = l.order_id
         WHERE o.status NOT IN ('completed','cancelled') GROUP BY l.product_slug`).map((x) => [x.s, x.n]));
      const packed = new Map(ctx.db.all<{ s: string; n: number }>(
        `SELECT l.product_slug AS s, SUM(a.qty) AS n FROM order_line_batches a JOIN order_lines l ON l.id = a.order_line_id JOIN orders o ON o.id = l.order_id
         WHERE o.status NOT IN ('completed','cancelled') GROUP BY l.product_slug`).map((x) => [x.s, x.n]));
      const stock = new Map(ctx.db.all<{ s: string; n: number }>(
        `SELECT b.product_slug AS s, SUM(b.quantity - COALESCE((SELECT SUM(a.qty) FROM order_line_batches a WHERE a.batch_id = b.id),0)) AS n
         FROM batches b WHERE b.voided = 0 GROUP BY b.product_slug`).map((x) => [x.s, x.n]));
      const products = CATALOG.map((p) => {
        const openDemand = demand.get(p.slug) ?? 0;
        const toPack = openDemand - (packed.get(p.slug) ?? 0);
        const unallocatedStock = stock.get(p.slug) ?? 0;
        return { productSlug: p.slug, name: p.name, made30d: made.get(p.slug) ?? 0, openDemand, toPack, unallocatedStock, shortfall: Math.max(0, toPack - unallocatedStock) };
      }).filter((p) => p.made30d || p.openDemand || p.unallocatedStock);
      return { since, products };
    },
  });
}

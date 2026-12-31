import { z } from "zod";
import { cents, isoDateTime, pageFields } from "../common-schemas.ts";

export const orderStatus = z.enum(["new", "packing", "ready", "completed", "cancelled"]);
export const paymentStatus = z.enum(["paid", "unpaid", "draft", "void"]);
export const fulfilment = z.enum(["pickup", "delivery"]);
export const orderSource = z.enum(["checkout", "invoice", "manual"]);

// ---- catalogue ---------------------------------------------------------------

export const catalogVariant = z.object({ id: z.string(), name: z.string(), priceCents: cents });
export const catalogProduct = z.object({
  slug: z.string(), name: z.string(),
  /** Three letters used in batch numbers. */
  code: z.string(),
  category: z.enum(["fresh-meals", "treats", "pup-cakes", "bundles"]),
  priceCents: cents,
  variants: z.array(catalogVariant).optional(),
});
export const catalogResponse = z.object({ products: z.array(catalogProduct) });

// ---- customers ---------------------------------------------------------------

export const customer = z.object({
  id: z.string(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable(), createdAt: isoDateTime,
});

export const customerOrder = z.object({
  id: z.string(), number: z.number().int(), label: z.string(), paymentStatus, fulfilment, status: orderStatus,
  totalCents: cents, createdAt: isoDateTime,
});

export const customersResponse = z.object({ customers: z.array(customer) });
export const customerDetailResponse = z.object({ customer, orders: z.array(customerOrder) });

// ---- orders ------------------------------------------------------------------

export const orderSummary = z.object({
  id: z.string(), number: z.number().int(), label: z.string(), source: orderSource, customerId: z.string(),
  customerName: z.string().nullable(), paymentStatus, fulfilment, status: orderStatus, totalCents: cents,
  lineCount: z.number().int(), createdAt: isoDateTime,
});

export const ordersResponse = z.object({ ...pageFields, orders: z.array(orderSummary) });

/** A batch allocation shown on an order line. */
export const lineBatch = z.object({
  id: z.string(), batchId: z.string(), batchNumber: z.string(), qty: z.number().int(), packedAt: isoDateTime,
});

export const orderLine = z.object({
  id: z.string(), productSlug: z.string(), name: z.string(), variantName: z.string().nullable(),
  options: z.record(z.string(), z.string()).nullable(),
  qty: z.number().int(), unitCents: cents, packed: z.number().int(), batches: z.array(lineBatch),
});

export const orderDetail = z.object({
  id: z.string(), number: z.number().int(), label: z.string(), source: orderSource, externalId: z.string().nullable(),
  paymentStatus, fulfilment, status: orderStatus, address: z.string().nullable(), notes: z.string().nullable(),
  deliveryFeeCents: cents, totalCents: cents, hostedUrl: z.string().nullable(),
  createdAt: isoDateTime, updatedAt: isoDateTime, completedAt: isoDateTime.nullable(),
  customer: customer.nullable(), lines: z.array(orderLine),
});

export const unpackedLine = z.object({ lineId: z.string(), productSlug: z.string(), qty: z.number().int(), packed: z.number().int() });

export const orderDetailResponse = z.object({ order: orderDetail, unpackedLines: z.array(unpackedLine) });

export const syncResponse = z.object({ created: z.number().int(), updated: z.number().int(), total: z.number().int() });

export const deliveryFee = z.object({ postcode: z.string().nullable(), feeCents: cents, known: z.boolean() });

export const createOrderResponse = z.object({ orderId: z.string(), number: z.number().int(), label: z.string(), deliveryFee });

export const finalizeResponse = z.object({ hostedUrl: z.string().nullable() });

export const statusChangeResponse = z.object({
  ok: z.literal(true), status: orderStatus, unpackedLines: z.array(unpackedLine),
});

/** Dev-only: result of delivering a simulated Stripe webhook (the stub's body is passed through as-is). */
export const simulateCheckoutResponse = z.union([
  z.object({ ok: z.literal(true), orderId: z.string(), created: z.boolean() }),
  z.object({ ok: z.literal(true), duplicate: z.literal(true) }),
  z.object({ ok: z.literal(true), ignored: z.literal(true) }),
  z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
]);

// ---- types used by the UI ----

export type Fulfilment = z.output<typeof fulfilment>;
export type CatalogProduct = z.output<typeof catalogProduct>;
export type Customer = z.output<typeof customer>;
export type OrderSummary = z.output<typeof orderSummary>;
export type OrderLine = z.output<typeof orderLine>;
export type OrderDetail = z.output<typeof orderDetail>;

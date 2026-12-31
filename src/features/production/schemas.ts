import { z } from "zod";
import { isoDateTime, isoDay } from "../common-schemas.ts";

export const orderStatus = z.enum(["new", "packing", "ready", "completed", "cancelled"]);

export const batch = z.object({
  id: z.string(),
  /** YYMMDD-CODE-NN, e.g. 261221-ORG-01 */
  batchNumber: z.string(),
  productSlug: z.string(), productName: z.string(),
  /** Units made. */
  quantity: z.number().int(),
  allocated: z.number().int(), remaining: z.number().int(),
  madeOn: isoDay, bestBefore: isoDay, notes: z.string().nullable(), voided: z.boolean(), createdAt: isoDateTime,
});

export const batchesResponse = z.object({ batches: z.array(batch) });

export const allocation = z.object({
  allocationId: z.string(), orderId: z.string(), orderNumber: z.number().int(), orderLabel: z.string(),
  lineId: z.string(), qty: z.number().int(), packedAt: isoDateTime,
});

export const batchDetailResponse = z.object({ batch, allocations: z.array(allocation) });

export const packResponse = z.object({ allocationId: z.string(), batchNumber: z.string() });

export const traceCustomer = z.object({ id: z.string(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable() });

export const traceOrder = z.object({
  orderId: z.string(), orderNumber: z.number().int(), orderLabel: z.string(), orderStatus, qty: z.number().int(),
  customer: traceCustomer.nullable(),
});

export const traceResponse = z.object({ batch, orders: z.array(traceOrder) });

export const productSummary = z.object({
  productSlug: z.string(), name: z.string(), made30d: z.number().int(), openDemand: z.number().int(),
  toPack: z.number().int(), unallocatedStock: z.number().int(), shortfall: z.number().int(),
});

export const summaryResponse = z.object({ since: isoDay, products: z.array(productSummary) });

// ---- types used by the UI ----

export type Batch = z.output<typeof batch>;
export type Allocation = z.output<typeof allocation>;
export type TraceOrder = z.output<typeof traceOrder>;

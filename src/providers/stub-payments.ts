import { randomUUID } from "node:crypto";
import type {
  ExternalOrder, NewInvoiceInput, ParsedWebhook, PaymentsProvider,
} from "./types.ts";
import { signStripe, verifyStripe } from "../webhook-signatures.ts";

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

export function fixtureOrders(): ExternalOrder[] {
  return [
    {
      externalId: "cs_stub_0001", kind: "checkout", paymentStatus: "paid",
      customer: { name: "Alex Example", email: "alex@example.test", phone: "0400 000 001", stripeCustomerId: "cus_stub_1" },
      fulfilment: "delivery", address: "1 Example St, Norwood SA 5067",
      lines: [
        { productSlug: "original", name: "Original Bonne Santé (meal)", variantName: "Chicken", qty: 7, unitCents: 1100 },
        { productSlug: "grain-free", name: "Grain Free", variantName: "Meatballs (pack of 10)", options: { protein: "beef" }, qty: 1, unitCents: 1000 },
      ],
      deliveryFeeCents: 1000, totalCents: 7700 + 1000 + 1000, createdAt: daysAgo(1),
    },
    {
      externalId: "in_stub_0002", kind: "invoice", paymentStatus: "draft",
      customer: { name: "Sam Sample", email: "sam@example.test", phone: "0400 000 002", stripeCustomerId: "cus_stub_2" },
      fulfilment: "pickup", address: null,
      lines: [{ productSlug: "pup-cakes", name: "Winnie's Pup Cakes", variantName: "Individual", options: { flavour: "carrot-zucchini" }, qty: 2, unitCents: 1000 }],
      deliveryFeeCents: 0, totalCents: 2000, createdAt: daysAgo(2),
    },
    {
      externalId: "in_stub_0003", kind: "invoice", paymentStatus: "unpaid",
      customer: { name: "Jo Tester", email: "jo@example.test", phone: "0400 000 003", stripeCustomerId: "cus_stub_3" },
      fulfilment: "delivery", address: "22 Sample Rd, Unley SA 5061",
      lines: [{ productSlug: "original", name: "Original Bonne Santé (meal)", variantName: "Salmon", qty: 14, unitCents: 1100 }],
      deliveryFeeCents: 1000, totalCents: 14 * 1100 + 1000, createdAt: daysAgo(3), hostedUrl: "https://stub.invalid/invoice/in_stub_0003",
    },
  ];
}

/** In-memory stand-in for Stripe. Webhook signatures use the real Stripe scheme. */
export class StubPayments implements PaymentsProvider {
  readonly name = "stub";
  private orders = new Map<string, ExternalOrder>();
  private secret: string;

  constructor(webhookSecret: string, seed = true) {
    this.secret = webhookSecret;
    if (seed) for (const o of fixtureOrders()) this.orders.set(o.externalId, o);
  }

  async listRecentOrders(sinceIso?: string): Promise<ExternalOrder[]> {
    return [...this.orders.values()]
      .filter((o) => !sinceIso || o.createdAt >= sinceIso)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((o) => structuredClone(o));
  }

  async getOrder(id: string) {
    const o = this.orders.get(id);
    return o ? structuredClone(o) : null;
  }

  async createDraftInvoice(input: NewInvoiceInput): Promise<ExternalOrder> {
    const subtotal = input.lines.reduce((s, l) => s + l.qty * l.unitCents, 0);
    const o: ExternalOrder = {
      externalId: "in_stub_" + randomUUID().slice(0, 8), kind: "invoice", paymentStatus: "draft",
      customer: { ...input.customer, stripeCustomerId: input.customer.stripeCustomerId ?? "cus_stub_" + randomUUID().slice(0, 6) },
      fulfilment: input.fulfilment, address: input.address ?? null, lines: input.lines,
      deliveryFeeCents: input.deliveryFeeCents, totalCents: subtotal + input.deliveryFeeCents,
      createdAt: new Date().toISOString(),
    };
    this.orders.set(o.externalId, o);
    return structuredClone(o);
  }

  async finalizeInvoice(id: string): Promise<ExternalOrder> {
    const o = this.must(id);
    if (o.kind !== "invoice") throw new Error("not an invoice");
    if (o.paymentStatus === "draft") o.paymentStatus = "unpaid";
    o.hostedUrl = `https://stub.invalid/invoice/${id}`;
    return structuredClone(o);
  }

  async markInvoicePaidOutOfBand(id: string): Promise<ExternalOrder> {
    const o = this.must(id);
    if (o.kind !== "invoice") throw new Error("not an invoice");
    if (o.paymentStatus === "draft") throw new Error("finalise the invoice before marking it paid");
    o.paymentStatus = "paid";
    return structuredClone(o);
  }

  parseWebhook(rawBody: string, headers: Headers): ParsedWebhook {
    if (!verifyStripe(rawBody, headers.get("stripe-signature"), this.secret)) {
      throw new Error("invalid webhook signature");
    }
    const evt = JSON.parse(rawBody) as { id: string; type: string; data?: { order?: ExternalOrder } };
    if (evt.type === "order.upsert" && evt.data?.order) {
      this.orders.set(evt.data.order.externalId, evt.data.order);
      return { eventId: evt.id, type: "order.upsert", order: evt.data.order };
    }
    return { eventId: evt.id, type: "ignored" };
  }

  // ---- stub-only helpers (dev routes and tests) ---------------------------

  /** Builds a correctly signed webhook request for an order, as Stripe would send it. */
  buildWebhook(order: ExternalOrder, eventId = "evt_stub_" + randomUUID().slice(0, 8)) {
    const rawBody = JSON.stringify({ id: eventId, type: "order.upsert", data: { order } });
    return { rawBody, headers: { "stripe-signature": signStripe(rawBody, this.secret), "content-type": "application/json" } };
  }

  private must(id: string): ExternalOrder {
    const o = this.orders.get(id);
    if (!o) throw new Error(`unknown order ${id}`);
    return o;
  }
}

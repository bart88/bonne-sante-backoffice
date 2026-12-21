/**
 * Boundaries to third parties. Only stub implementations exist today (see stub-*.ts).
 * A real adapter must implement the same interface; nothing else in the app changes.
 */

export interface ExternalLine {
  productSlug: string;
  name: string;
  variantName?: string | null;
  options?: Record<string, string> | null;
  qty: number;
  unitCents: number;
}

export interface ExternalCustomer {
  name: string;
  email: string;
  phone: string;
  stripeCustomerId?: string | null;
}

export interface ExternalOrder {
  /** Stripe checkout session id (cs_...) or invoice id (in_...). Unique. */
  externalId: string;
  kind: "checkout" | "invoice";
  paymentStatus: "paid" | "unpaid" | "draft" | "void";
  customer: ExternalCustomer;
  fulfilment: "pickup" | "delivery";
  address?: string | null;
  lines: ExternalLine[];
  deliveryFeeCents: number;
  totalCents: number;
  createdAt: string; // ISO
  hostedUrl?: string | null;
}

export interface ParsedWebhook {
  eventId: string;
  type: "order.upsert" | "ignored";
  order?: ExternalOrder;
}

export interface NewInvoiceInput {
  customer: ExternalCustomer;
  lines: ExternalLine[];
  deliveryFeeCents: number;
  fulfilment: "pickup" | "delivery";
  address?: string | null;
}

export interface PaymentsProvider {
  readonly name: string;
  /** Pull recent checkout sessions and invoices, normalised. */
  listRecentOrders(sinceIso?: string): Promise<ExternalOrder[]>;
  getOrder(externalId: string): Promise<ExternalOrder | null>;
  createDraftInvoice(input: NewInvoiceInput): Promise<ExternalOrder>;
  /** draft -> open. Returns the updated order including a hosted payment URL. */
  finalizeInvoice(externalId: string): Promise<ExternalOrder>;
  /** Marks an invoice paid out-of-band (cash, bank transfer). */
  markInvoicePaidOutOfBand(externalId: string): Promise<ExternalOrder>;
  /** Verifies the signature on the raw body and normalises the event. Throws on a bad signature. */
  parseWebhook(rawBody: string, headers: Headers): ParsedWebhook;
}

export interface InboundMessage {
  messageId: string;
  psid: string;
  text: string | null;
  timestamp: number; // ms
  /** Set when the conversation started from a Click-to-Messenger ad (window extends to 7 days). */
  fromAd?: boolean;
}

export interface OutboundContent {
  text: string;
  buttons?: { title: string; url: string }[];
}

export interface MessengerProvider {
  readonly name: string;
  verifySignature(rawBody: string, headers: Headers): boolean;
  verifyChallenge(query: URLSearchParams): string | null;
  parseInbound(body: unknown): InboundMessage[];
  send(psid: string, content: OutboundContent): Promise<{ messageId: string }>;
  getProfile(psid: string): Promise<{ name: string }>;
}

export interface Providers {
  payments: PaymentsProvider;
  messenger: MessengerProvider;
}

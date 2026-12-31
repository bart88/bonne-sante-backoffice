import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppContext, App } from "../../types.ts";
import { HttpError, badRequest, conflict, forbidden, notFound, route } from "../../http.ts";
import { can } from "../../roles.ts";
import { StubMessenger } from "../../providers/stub-messenger.ts";
import { createManualOrder, finalizeOrder, findOrCreateCustomer, getCustomerName } from "../orders/service.ts";
import type { ManualOrderInput } from "../orders/service.ts";
import { handleInbound } from "./inbound.ts";
import type { ConvRow } from "./inbound.ts";
import { windowStatus } from "./window.ts";
import * as S from "./schemas.ts";

const idParams = z.object({ id: z.string().min(1).max(64) });

const buttons = z.array(z.object({ title: z.string().trim().min(1).max(20), url: z.url().max(1000).refine((u) => /^https:\/\//i.test(u), "https only") })).max(3);
const linkBody = z.object({ customerId: z.string().min(1).max(64) });
const sendBody = z.object({ text: z.string().trim().min(1).max(2000), buttons: buttons.optional() });

const manualOrderBody: z.ZodType<ManualOrderInput> = z.object({
  customer: z.object({ name: z.string().trim().min(1).max(200), email: z.string().trim().max(200), phone: z.string().trim().max(50) }),
  fulfilment: z.enum(["pickup", "delivery"]),
  address: z.string().max(500).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  lines: z.array(z.object({
    productSlug: z.string().min(1).max(100), variantId: z.string().max(100).optional(),
    qty: z.number().int().min(1).max(500), options: z.record(z.string(), z.string()).optional(),
  })).min(1).max(50),
});

function getConv(ctx: AppContext, id: string): ConvRow {
  const c = ctx.db.get<ConvRow>("SELECT * FROM conversations WHERE id = ?", id);
  if (!c) throw notFound("Conversation not found");
  return c;
}

const displayName = (ctx: AppContext, c: ConvRow) => c.display_name_enc ? ctx.crypto.decrypt(c.display_name_enc, `conversations.display_name.${c.id}`) : null;
const psidOf = (ctx: AppContext, c: ConvRow) => ctx.crypto.decrypt(c.psid_enc, `conversations.psid.${c.id}`);

function summary(ctx: AppContext, c: ConvRow) {
  const w = windowStatus(c.last_inbound_at, !!c.from_ad);
  return {
    id: c.id, displayName: displayName(ctx, c), customerId: c.customer_id,
    customerName: c.customer_id ? getCustomerName(ctx, c.customer_id) : null,
    unread: c.unread, lastMessageAt: c.last_message_at, lastInboundAt: c.last_inbound_at, fromAd: !!c.from_ad,
    window: w,
  };
}

function windowClosed(closesAt: string | null): Response {
  return Response.json({ error: { code: "window_closed", message: "The 24 hour messaging window is closed", closedAt: closesAt } }, { status: 409 });
}

/** Sends through the provider and stores the outbound message. */
async function sendAndStore(ctx: AppContext, c: ConvRow, content: { text: string; buttons?: { title: string; url: string }[] }, userId: string) {
  let messageId: string;
  try {
    ({ messageId } = await ctx.providers.messenger.send(psidOf(ctx, c), content));
  } catch {
    throw new HttpError(502, "send_failed", "Could not send the message");
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  ctx.db.tx(() => {
    ctx.db.run("INSERT INTO messages (id, conversation_id, direction, mid, body_enc, buttons_enc, sent_by, created_at) VALUES (?,?,?,?,?,?,?,?)",
      id, c.id, "out", messageId, ctx.crypto.encrypt(content.text, `messages.body.${id}`),
      content.buttons?.length ? ctx.crypto.encrypt(JSON.stringify(content.buttons), `messages.buttons.${id}`) : null, userId, now);
    ctx.db.run("UPDATE conversations SET last_message_at = ? WHERE id = ?", now, c.id);
  });
  ctx.audit.record({ userId, action: "message.send", entity: "conversation", entityId: c.id, detail: { messageId: id, buttons: content.buttons?.length ?? 0 } });
  return { id, createdAt: now };
}

export const messagingRoutes = (ctx: AppContext) => ({
  "GET /api/conversations": route({
    perm: "messaging:use", summary: "List conversations by latest activity", response: S.conversationsResponse,
    handler: () => {
      const rows = ctx.db.all<ConvRow>("SELECT * FROM conversations ORDER BY last_message_at DESC LIMIT 200");
      return { conversations: rows.map((c) => {
        const last = ctx.db.get<{ id: string; direction: string; body_enc: string | null }>(
          "SELECT id, direction, body_enc FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", c.id);
        const snippet = last?.body_enc ? ctx.crypto.decrypt(last.body_enc, `messages.body.${last.id}`).slice(0, 80) : null;
        return { ...summary(ctx, c), lastMessage: last ? { direction: last.direction, snippet } : null };
      }) };
    },
  }),

  "GET /api/conversations/{id}": route({
    perm: "messaging:use", summary: "Open a conversation (marks it read)", params: idParams, response: S.conversationDetailResponse,
    handler: ({ params, user }) => {
      const c = getConv(ctx, params.id);
      ctx.db.run("UPDATE conversations SET unread = 0 WHERE id = ?", c.id);
      ctx.audit.record({ userId: user.id, action: "conversation.view", entity: "conversation", entityId: c.id });
      const msgs = ctx.db.all<{ id: string; direction: string; body_enc: string | null; buttons_enc: string | null; created_at: string }>(
        "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC", c.id);
      return {
        conversation: { ...summary(ctx, { ...c, unread: 0 }) },
        messages: msgs.map((m) => ({
          id: m.id, direction: m.direction, createdAt: m.created_at,
          text: m.body_enc ? ctx.crypto.decrypt(m.body_enc, `messages.body.${m.id}`) : null,
          buttons: m.buttons_enc ? JSON.parse(ctx.crypto.decrypt(m.buttons_enc, `messages.buttons.${m.id}`)) : [],
        })),
      };
    },
  }),

  "POST /api/conversations/{id}/messages": route({
    perm: "messaging:use", summary: "Send a message (inside the messaging window)",
    params: idParams, body: sendBody, status: 201, response: S.sendMessageResponse,
    handler: async ({ params, body, user, c }) => {
      const conv = getConv(ctx, params.id);
      const w = windowStatus(conv.last_inbound_at, !!conv.from_ad);
      if (!w.open) return windowClosed(w.closesAt);
      const out = await sendAndStore(ctx, conv, body, user.id);
      return c.json(out, 201);
    },
  }),

  "POST /api/conversations/{id}/link-customer": route({
    perm: "messaging:use", summary: "Link a conversation to a customer",
    params: idParams, body: linkBody, response: S.conversation,
    handler: ({ params, body, user }) => {
      const conv = getConv(ctx, params.id);
      if (!ctx.db.get("SELECT 1 AS x FROM customers WHERE id = ?", body.customerId)) throw notFound("Customer not found");
      ctx.db.run("UPDATE conversations SET customer_id = ? WHERE id = ?", body.customerId, conv.id);
      ctx.audit.record({ userId: user.id, action: "conversation.link", entity: "conversation", entityId: conv.id, detail: { customerId: body.customerId } });
      return summary(ctx, getConv(ctx, conv.id));
    },
  }),
  "DELETE /api/conversations/{id}/link-customer": route({
    perm: "messaging:use", summary: "Unlink the customer", params: idParams, response: S.conversation,
    handler: ({ params, user }) => {
      const conv = getConv(ctx, params.id);
      ctx.db.run("UPDATE conversations SET customer_id = NULL WHERE id = ?", conv.id);
      ctx.audit.record({ userId: user.id, action: "conversation.unlink", entity: "conversation", entityId: conv.id });
      return summary(ctx, getConv(ctx, conv.id));
    },
  }),

  "GET /api/conversations/{id}/suggest-customers": route({
    perm: "messaging:use", summary: "Suggest customers matching the Messenger display name", params: idParams, response: S.suggestCustomersResponse,
    handler: ({ params, user }) => {
      const conv = getConv(ctx, params.id);
      const dn = (displayName(ctx, conv) ?? "").trim().toLowerCase();
      const tokens = dn.split(/\s+/).filter((t) => t.length >= 3);
      const out: { id: string; name: string }[] = [];
      if (dn) {
        for (const row of ctx.db.all<{ id: string }>("SELECT id FROM customers ORDER BY created_at DESC")) {
          const name = getCustomerName(ctx, row.id);
          if (!name) continue;
          const n = name.toLowerCase();
          if (n.includes(dn) || dn.includes(n) || tokens.some((t) => n.includes(t))) {
            out.push({ id: row.id, name });
            if (out.length >= 10) break;
          }
        }
      }
      ctx.audit.record({ userId: user.id, action: "customer.search", entity: "conversation", entityId: conv.id, detail: { count: out.length } });
      return { customers: out };
    },
  }),

  "POST /api/conversations/{id}/create-order": route({
    perm: "messaging:use", summary: "Create a manual order for this conversation's customer",
    params: idParams, body: manualOrderBody, status: 201, response: S.createOrderResponse,
    handler: async ({ params, body, user }) => {
      if (!can(user.role, "orders:write")) throw forbidden();
      const conv = getConv(ctx, params.id);
      const customerId = findOrCreateCustomer(ctx, body.customer);
      const { orderId, number } = await createManualOrder(ctx, body, user.id);
      ctx.db.run("UPDATE conversations SET customer_id = ? WHERE id = ?", customerId, conv.id);
      ctx.audit.record({ userId: user.id, action: "conversation.create_order", entity: "conversation", entityId: conv.id, detail: { orderId, customerId } });
      return { orderId, number, customerId };
    },
  }),

  "POST /api/conversations/{id}/send-invoice": route({
    perm: "messaging:use", summary: "Finalise the order's invoice and send the payment link",
    params: idParams, body: z.object({ orderId: z.string().min(1).max(64) }), response: S.sendInvoiceResponse,
    handler: async ({ params, body, user }) => {
      if (!can(user.role, "orders:write")) throw forbidden();
      const conv = getConv(ctx, params.id);
      const w = windowStatus(conv.last_inbound_at, !!conv.from_ad);
      if (!w.open) return windowClosed(w.closesAt);
      const order = ctx.db.get<{ id: string; number: number; customer_id: string; payment_status: string; hosted_url: string | null }>(
        "SELECT id, number, customer_id, payment_status, hosted_url FROM orders WHERE id = ?", body.orderId);
      if (!order) throw notFound("Order not found");
      if (conv.customer_id && conv.customer_id !== order.customer_id) throw conflict("Order belongs to a different customer", "wrong_customer");
      if (order.payment_status === "paid" || order.payment_status === "void") throw conflict("Order does not need an invoice", "not_payable");
      let url = order.hosted_url;
      if (order.payment_status === "draft") url = (await finalizeOrder(ctx, order.id, user.id)).hostedUrl;
      if (!url) throw conflict("No payment link is available for this order", "no_payment_link");
      if (!conv.customer_id) ctx.db.run("UPDATE conversations SET customer_id = ? WHERE id = ?", order.customer_id, conv.id);
      const sent = await sendAndStore(ctx, conv, { text: `Here is your invoice for BS-${order.number}.`, buttons: [{ title: "Pay invoice", url }] }, user.id);
      ctx.audit.record({ userId: user.id, action: "invoice.send", entity: "order", entityId: order.id, detail: { conversationId: conv.id, messageId: sent.id } });
      return { ok: true, messageId: sent.id };
    },
  }),
});

/** Mounted outside production only. */
export const messagingDevRoutes = (ctx: AppContext) => ({
  "POST /api/dev/messenger/inbound": route({
    perm: "messaging:use", summary: "Dev: simulate a signed inbound Messenger message", response: S.inboundResponse,
    body: z.object({ psid: z.string().min(1).max(100), text: z.string().max(2000), fromAd: z.boolean().optional() }),
    handler: async ({ body }) => {
      const m = ctx.providers.messenger;
      if (!(m instanceof StubMessenger)) throw badRequest("Only available with the stub messenger", "not_stub");
      const built = m.buildInbound(body.psid, body.text, { fromAd: body.fromAd });
      return handleInbound(ctx, built.rawBody, new Headers(built.headers));
    },
  }),
});

export function registerHooks(ctx: AppContext, app: App): void {
  app.get("/hooks/messenger", (c) => {
    const challenge = ctx.providers.messenger.verifyChallenge(new URL(c.req.url).searchParams);
    if (challenge === null) return c.json({ error: { code: "forbidden", message: "Verification failed" } }, 403);
    return c.text(challenge, 200);
  });
  app.post("/hooks/messenger", async (c) => {
    const raw = await c.req.text(); // raw body: the signature covers the exact bytes
    const out = await handleInbound(ctx, raw, c.req.raw.headers);
    return c.json({ ok: true, ...out });
  });
}

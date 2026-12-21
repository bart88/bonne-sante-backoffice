import { z } from "zod";
import { isoDateTime } from "../common-schemas.ts";

export const messageDirection = z.enum(["in", "out"]).meta({ id: "MessageDirection" });

/** Messenger's 24h (7 day for ad conversations) messaging window. */
export const messagingWindow = z.object({ open: z.boolean(), closesAt: isoDateTime.nullable() });

export const conversation = z.object({
  id: z.string(), displayName: z.string().nullable(), customerId: z.string().nullable(), customerName: z.string().nullable(),
  unread: z.number().int(), lastMessageAt: isoDateTime, lastInboundAt: isoDateTime.nullable(), fromAd: z.boolean(),
  window: messagingWindow,
}).meta({ id: "Conversation" });

export const conversationListItem = conversation.extend({
  lastMessage: z.object({ direction: messageDirection, snippet: z.string().nullable() }).nullable(),
});

export const conversationsResponse = z.object({ conversations: z.array(conversationListItem) });

export const button = z.object({ title: z.string(), url: z.string() });

export const message = z.object({
  id: z.string(), direction: messageDirection, createdAt: isoDateTime, text: z.string().nullable(), buttons: z.array(button),
}).meta({ id: "Message" });

export const conversationDetailResponse = z.object({ conversation, messages: z.array(message) });

export const sendMessageResponse = z.object({ id: z.string(), createdAt: isoDateTime });

export const suggestCustomersResponse = z.object({ customers: z.array(z.object({ id: z.string(), name: z.string() })) });

export const createOrderResponse = z.object({ orderId: z.string(), number: z.number().int(), customerId: z.string() });

export const sendInvoiceResponse = z.object({ ok: z.literal(true), messageId: z.string() });

/** Dev: result of a simulated inbound webhook. */
export const inboundResponse = z.object({ processed: z.number().int(), duplicates: z.number().int() });

import { randomUUID } from "node:crypto";
import type { AppContext } from "../../types.ts";
import { HttpError, badRequest } from "../../http.ts";

export interface ConvRow {
  id: string; psid_enc: string; psid_bi: string; display_name_enc: string | null; customer_id: string | null;
  from_ad: number; last_inbound_at: string | null; last_message_at: string; unread: number; profile_fetched: number; created_at: string;
}

export const psidBi = (ctx: AppContext, psid: string) => ctx.crypto.blindIndex("conversations.psid", psid);

/**
 * Verifies the signature on the raw body, then stores each inbound message exactly once.
 * Shared by the public webhook and the dev simulate route.
 */
export async function handleInbound(ctx: AppContext, rawBody: string, headers: Headers): Promise<{ processed: number; duplicates: number }> {
  if (!ctx.providers.messenger.verifySignature(rawBody, headers)) throw new HttpError(401, "bad_signature", "Invalid signature");
  let json: unknown;
  try { json = JSON.parse(rawBody); } catch { throw badRequest("Invalid JSON body", "invalid_json"); }
  const inbound = ctx.providers.messenger.parseInbound(json);
  let processed = 0;
  let duplicates = 0;
  for (const m of inbound) {
    const bi = psidBi(ctx, m.psid);
    const at = new Date(m.timestamp).toISOString();
    const convId = ctx.db.tx(() => {
      const fresh = ctx.db.run("INSERT OR IGNORE INTO webhook_events (source, event_id, received_at) VALUES ('messenger', ?, ?)", m.messageId, new Date().toISOString()).changes;
      if (fresh === 0) return null;
      let conv = ctx.db.get<ConvRow>("SELECT * FROM conversations WHERE psid_bi = ?", bi);
      if (!conv) {
        const id = randomUUID();
        ctx.db.run(
          "INSERT INTO conversations (id, psid_enc, psid_bi, from_ad, last_inbound_at, last_message_at, unread, created_at) VALUES (?,?,?,?,?,?,?,?)",
          id, ctx.crypto.encrypt(m.psid, `conversations.psid.${id}`), bi, m.fromAd ? 1 : 0, at, at, 0, new Date().toISOString(),
        );
        conv = ctx.db.get<ConvRow>("SELECT * FROM conversations WHERE id = ?", id)!;
      }
      const mid = randomUUID();
      ctx.db.run("INSERT INTO messages (id, conversation_id, direction, mid, body_enc, created_at) VALUES (?,?,?,?,?,?)",
        mid, conv.id, "in", m.messageId, m.text === null ? null : ctx.crypto.encrypt(m.text, `messages.body.${mid}`), at);
      const newer = !conv.last_inbound_at || at >= conv.last_inbound_at;
      ctx.db.run(
        `UPDATE conversations SET unread = unread + 1, last_message_at = MAX(last_message_at, ?),
           last_inbound_at = ?, from_ad = ? WHERE id = ?`,
        at, newer ? at : conv.last_inbound_at, newer ? (m.fromAd ? 1 : 0) : conv.from_ad, conv.id,
      );
      ctx.audit.record({ action: "message.inbound", entity: "conversation", entityId: conv.id, detail: { messageId: mid } });
      return conv.id;
    });
    if (!convId) { duplicates++; continue; }
    processed++;
    const conv = ctx.db.get<ConvRow>("SELECT * FROM conversations WHERE id = ?", convId)!;
    if (!conv.profile_fetched) {
      ctx.db.run("UPDATE conversations SET profile_fetched = 1 WHERE id = ?", convId); // once, even if the lookup fails
      try {
        const p = await ctx.providers.messenger.getProfile(m.psid);
        if (p.name) ctx.db.run("UPDATE conversations SET display_name_enc = ? WHERE id = ?", ctx.crypto.encrypt(p.name, `conversations.display_name.${convId}`), convId);
      } catch { /* profile is optional */ }
    }
    await ctx.events.emit("messenger.inbound", { conversationId: convId });
  }
  return { processed, duplicates };
}

/** Deletes messages older than `days`. Returns how many were removed. */
export function purgeOldMessages(ctx: AppContext, days: number, now: Date = new Date()): number {
  const cutoff = new Date(now.getTime() - days * 24 * 3600_000).toISOString();
  const n = ctx.db.run("DELETE FROM messages WHERE created_at < ?", cutoff).changes;
  if (n > 0) ctx.audit.record({ action: "messages.purge", detail: { deleted: n, days } });
  return n;
}

import { randomUUID } from "node:crypto";
import type { InboundMessage, MessengerProvider, OutboundContent } from "./types.ts";
import { signMeta, verifyMeta } from "../webhook-signatures.ts";

/** In-memory stand-in for the Messenger Platform. Signature and payload formats match Meta's. */
export class StubMessenger implements MessengerProvider {
  readonly name = "stub";
  readonly sent: { psid: string; content: OutboundContent; messageId: string }[] = [];
  private appSecret: string;
  private verifyToken: string;

  constructor(appSecret: string, verifyToken: string) {
    this.appSecret = appSecret;
    this.verifyToken = verifyToken;
  }

  verifySignature(rawBody: string, headers: Headers): boolean {
    return verifyMeta(rawBody, headers.get("x-hub-signature-256"), this.appSecret);
  }

  /** GET handshake: returns the challenge to echo, or null if the token is wrong. */
  verifyChallenge(q: URLSearchParams): string | null {
    if (q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === this.verifyToken) {
      return q.get("hub.challenge");
    }
    return null;
  }

  parseInbound(body: any): InboundMessage[] {
    const out: InboundMessage[] = [];
    if (body?.object !== "page") return out;
    for (const entry of body.entry ?? []) {
      for (const m of entry.messaging ?? []) {
        if (!m.message || m.message.is_echo) continue;
        out.push({
          messageId: String(m.message.mid ?? randomUUID()),
          psid: String(m.sender?.id),
          text: typeof m.message.text === "string" ? m.message.text : null,
          timestamp: Number(m.timestamp ?? Date.now()),
          fromAd: Boolean(m.referral?.ad_id || m.message?.referral?.ad_id),
        });
      }
    }
    return out;
  }

  async send(psid: string, content: OutboundContent) {
    const messageId = "m_stub_" + randomUUID().slice(0, 8);
    this.sent.push({ psid, content, messageId });
    return { messageId };
  }

  async getProfile(psid: string) {
    return { name: "Messenger user " + psid.slice(-4) };
  }

  // ---- stub-only helpers ----------------------------------------------------

  buildInbound(psid: string, text: string, opts: { fromAd?: boolean; timestamp?: number } = {}) {
    const body = {
      object: "page",
      entry: [{
        id: "PAGE_STUB", time: Date.now(),
        messaging: [{
          sender: { id: psid }, recipient: { id: "PAGE_STUB" }, timestamp: opts.timestamp ?? Date.now(),
          message: { mid: "mid." + randomUUID().slice(0, 10), text },
          ...(opts.fromAd ? { referral: { ad_id: "ad_stub" } } : {}),
        }],
      }],
    };
    const rawBody = JSON.stringify(body);
    return { rawBody, headers: { "x-hub-signature-256": signMeta(rawBody, this.appSecret), "content-type": "application/json" } };
  }
}

import { createEffect, createMemo, createSignal, For, Loading, onSettled, refresh, Show } from "solid-js";
import { call, http } from "../../../ui/api/client";
import { useSession } from "../../../ui/session";
import { attempt, toast } from "../../../ui/toast";
import { fmtDate } from "../../../ui/lib/format";
import { LinkDialog } from "./LinkDialog";
import { CreateOrderDialog, OrderCreatedDialog, SendInvoiceDialog } from "./OrderDialogs";
import type { ChatMessage, Conversation, CreatedOrder, CustomerOrder } from "./types";

export const POLL_MS = 15000;

function MessageList(props: { messages: ChatMessage[] }) {
  let box!: HTMLDivElement;
  // Scroll to the newest message whenever the message count (or the last message) changes.
  const key = createMemo(() => `${props.messages.length}:${props.messages[props.messages.length - 1]?.id ?? ""}`);
  createEffect(key, () => { box.scrollTop = box.scrollHeight; });
  return (
    <div class="messages" ref={(el) => (box = el)}>
      <For each={props.messages} keyed={(m) => m.id} fallback={<div class="empty">No messages yet</div>}>
        {(m) => (
          <div class={["msg", { out: m().direction === "out" }]}>
            {m().text ?? "[attachment]"}
            <For each={m().buttons}>{(b) => <div class="small">{`[${b.title}]`}</div>}</For>
            <div class="small">{fmtDate(m().createdAt)}</div>
          </div>
        )}
      </For>
    </div>
  );
}

function ThreadBody(props: { conv: Conversation; messages: ChatMessage[]; onChanged: () => void }) {
  const session = useSession();
  // The draft lives in a signal, so polling refreshes never clobber what is being typed.
  const [draft, setDraft] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const [linkOpen, setLinkOpen] = createSignal(false);
  const [orderOpen, setOrderOpen] = createSignal(false);
  const [created, setCreated] = createSignal<CreatedOrder | null>(null);
  const [invoiceOrders, setInvoiceOrders] = createSignal<CustomerOrder[] | null>(null);

  const open = () => props.conv.window.open;

  const send = async (e: SubmitEvent) => {
    e.preventDefault();
    const text = draft().trim();
    if (!text || !open()) return;
    setSending(true);
    const r = await attempt(() => call(http.POST("/api/conversations/{id}/messages", { params: { path: { id: props.conv.id } }, body: { text } })));
    setSending(false);
    if (r) setDraft("");
    props.onChanged(); // also after a failure: the window may have just closed (409)
  };

  const unlink = async () => {
    if (await attempt(() => call(http.DELETE("/api/conversations/{id}/link-customer", { params: { path: { id: props.conv.id } } })), "Customer unlinked")) props.onChanged();
  };

  const openInvoice = async () => {
    const customerId = props.conv.customerId;
    if (!customerId) { toast("Link a customer first", "bad"); return; }
    const res = await attempt(() => call(http.GET("/api/customers/{id}", { params: { path: { id: customerId } } })));
    if (!res || res === true) return;
    const orders = res.orders.filter((o) => o.paymentStatus === "draft" || o.paymentStatus === "unpaid");
    if (!orders.length) { toast("This customer has no orders awaiting payment", "bad"); return; }
    setInvoiceOrders(orders);
  };

  return (
    <>
      <div class="pagehead">
        <div>
          <h2>{props.conv.displayName || "Unknown customer"}</h2>
          <Show when={props.conv.customerId} fallback={<div class="muted small">Not linked to a customer</div>}>
            <div class="muted small">Customer: <strong>{props.conv.customerName || "(unnamed)"}</strong></div>
          </Show>
        </div>
        <div class="actions">
          <button type="button" class="small" onClick={() => setLinkOpen(true)}>{props.conv.customerId ? "Change customer" : "Link customer"}</button>
          <Show when={props.conv.customerId}><button type="button" class="small" onClick={() => void unlink()}>Unlink</button></Show>
          <Show when={session.can("orders:write")}>
            <button type="button" class="small primary" onClick={() => setOrderOpen(true)}>Create order from chat</button>
            <button type="button" class="small" onClick={() => void openInvoice()}>Send invoice</button>
          </Show>
        </div>
      </div>
      <div class={["small", "banner", open() ? "muted" : "err"]}>
        {open()
          ? `Reply window open until ${fmtDate(props.conv.window.closesAt)}`
          : "Reply window closed: you can no longer send free-form messages; the customer must message first"}
      </div>
      <MessageList messages={props.messages} />
      <form class="composer" onSubmit={(e) => void send(e)}>
        <input type="text" maxlength="2000" placeholder="Type a message" autocomplete="off" value={draft()} disabled={!open()} onInput={(e) => setDraft(e.currentTarget.value)} />
        <button type="submit" class="primary" disabled={!open() || sending()}>Send</button>
      </form>

      <Show when={linkOpen()}>
        <LinkDialog conversationId={props.conv.id} onClose={() => setLinkOpen(false)} onLinked={() => props.onChanged()} />
      </Show>
      <Show when={orderOpen()}>
        <CreateOrderDialog
          conversationId={props.conv.id}
          customerId={props.conv.customerId}
          onClose={() => setOrderOpen(false)}
          onCreated={(r) => { setOrderOpen(false); setCreated(r); props.onChanged(); }}
        />
      </Show>
      <Show when={created()}>
        {(c) => <OrderCreatedDialog conversationId={props.conv.id} windowOpen={open()} created={c()} onClose={() => setCreated(null)} onSent={() => props.onChanged()} />}
      </Show>
      <Show when={invoiceOrders()}>
        {(orders) => <SendInvoiceDialog conversation={props.conv} orders={orders()} onClose={() => setInvoiceOrders(null)} onSent={() => props.onChanged()} />}
      </Show>
    </>
  );
}

/** One open conversation. Mounted per conversation id (keyed by the parent), so the draft resets when switching. */
export function Thread(props: { id: string; onListChanged: () => void }) {
  const detail = createMemo(() => call(http.GET("/api/conversations/{id}", { params: { path: { id: props.id } } })));
  onSettled(() => {
    const t = setInterval(() => { if (!document.hidden) refresh(detail); }, POLL_MS);
    return () => clearInterval(t);
  });
  const reload = () => { refresh(detail); props.onListChanged(); };
  return (
    <div class="thread">
      <Loading fallback={<div class="empty">Loading conversation…</div>}>
        <ThreadBody conv={detail().conversation} messages={detail().messages} onChanged={reload} />
      </Loading>
    </div>
  );
}

import { createMemo, createSignal, createStore, For, onSettled, Show } from "solid-js";

import { call, errorMessage, http } from "../../../ui/api/client";
import { Modal } from "../../../ui/Modal";
import { Field } from "../../../ui/components";
import { attempt } from "../../../ui/toast";
import { fmtDate, money } from "../../../ui/lib/format";
import { DialogBoundary } from "./DialogBoundary";
import type { CatalogProducts, Conversation, CreateOrderBody, CreatedOrder, CustomerOrder } from "./types";
import type { components } from "../../../ui/api/types";

type Customer = components["schemas"]["Customer"];

interface Line { id: number; slug: string; variantId: string; qty: string }
let nextLineId = 1;

// ---- create order from chat -------------------------------------------------------------------

function OrderForm(props: { products: CatalogProducts; known: Customer | null; conversationId: string; onClose: () => void; onCreated: (r: CreatedOrder) => void }) {
  const [name, setName] = createSignal(() => props.known?.name ?? "");
  const [email, setEmail] = createSignal(() => props.known?.email ?? "");
  const [phone, setPhone] = createSignal(() => props.known?.phone ?? "");
  const [fulfilment, setFulfilment] = createSignal<"pickup" | "delivery">("pickup");
  const [address, setAddress] = createSignal("");
  const [notes, setNotes] = createSignal("");
  const [err, setErr] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [state, setState] = createStore<{ lines: Line[] }>({ lines: [] });

  const variantsOf = (slug: string) => props.products.find((p) => p.slug === slug)?.variants ?? [];

  const addLine = () => {
    const first = props.products[0];
    if (!first) return;
    setState((s) => { s.lines.push({ id: nextLineId++, slug: first.slug, variantId: first.variants?.[0]?.id ?? "", qty: "1" }); });
  };
  onSettled(() => addLine());

  const patchLine = (id: number, fn: (l: Line) => void) => setState((s) => { const l = s.lines.find((x) => x.id === id); if (l) fn(l); });
  const setProduct = (id: number, slug: string) => patchLine(id, (l) => { l.slug = slug; l.variantId = variantsOf(slug)[0]?.id ?? ""; });
  const removeLine = (id: number) => setState((s) => { s.lines = s.lines.filter((l) => l.id !== id); });

  const total = createMemo(() =>
    state.lines.reduce((sum, l) => {
      const p = props.products.find((x) => x.slug === l.slug);
      if (!p) return sum;
      const v = p.variants?.find((x) => x.id === l.variantId);
      return sum + (v ? v.priceCents : p.priceCents) * (parseInt(l.qty, 10) || 0);
    }, 0),
  );

  const submit = async () => {
    setErr("");
    const problems: string[] = [];
    if (!name().trim()) problems.push("Customer name is required");
    if (!/^\S+@\S+\.\S+$/.test(email().trim())) problems.push("A valid email is required");
    if (phone().trim().length < 3) problems.push("Phone is required");
    if (fulfilment() === "delivery" && !address().trim()) problems.push("Delivery address is required");
    const lines: CreateOrderBody["lines"] = state.lines.map((l) => {
      const qty = parseInt(l.qty, 10);
      return variantsOf(l.slug).length ? { productSlug: l.slug, qty, variantId: l.variantId } : { productSlug: l.slug, qty };
    });
    if (!lines.length) problems.push("Add at least one item");
    if (lines.some((l) => !Number.isInteger(l.qty) || l.qty < 1)) problems.push("Quantities must be whole numbers of 1 or more");
    if (problems.length) { setErr(problems.join(". ")); return; }
    setBusy(true);
    try {
      const body: CreateOrderBody = {
        customer: { name: name().trim(), email: email().trim(), phone: phone().trim() },
        fulfilment: fulfilment(),
        address: fulfilment() === "delivery" ? address().trim() : null,
        notes: notes().trim() || null,
        lines,
      };
      const created = await call(http.POST("/api/conversations/{id}/create-order", { params: { path: { id: props.conversationId } }, body }));
      props.onCreated(created);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal wide title="Create order from chat" onClose={props.onClose} footer={<button type="button" class="primary" disabled={busy()} onClick={() => void submit()}>Create order</button>}>
      <div class="row">
        <Field label="Customer name"><input autocomplete="off" value={name()} onInput={(e) => setName(e.currentTarget.value)} /></Field>
        <Field label="Email"><input type="email" autocomplete="off" value={email()} onInput={(e) => setEmail(e.currentTarget.value)} /></Field>
        <Field label="Phone"><input type="tel" autocomplete="off" value={phone()} onInput={(e) => setPhone(e.currentTarget.value)} /></Field>
      </div>
      <div class="row">
        <Field label="Fulfilment">
          <select value={fulfilment()} onChange={(e) => setFulfilment(e.currentTarget.value === "delivery" ? "delivery" : "pickup")}>
            <option value="pickup">Pickup</option>
            <option value="delivery">Delivery</option>
          </select>
        </Field>
        <Show when={fulfilment() === "delivery"}>
          <Field label="Delivery address"><textarea rows="2" value={address()} onInput={(e) => setAddress(e.currentTarget.value)} /></Field>
        </Show>
      </div>
      <Field label="Notes"><textarea rows="2" value={notes()} onInput={(e) => setNotes(e.currentTarget.value)} /></Field>
      <h3>Items</h3>
      <For each={state.lines}>
        {(line) => (
          <div class="orderline">
            <select value={line.slug} onChange={(e) => setProduct(line.id, e.currentTarget.value)}>
              <For each={props.products}>{(p) => <option value={p.slug}>{`${p.name} (${money(p.priceCents)})`}</option>}</For>
            </select>
            <Show when={variantsOf(line.slug).length > 0}>
              <select value={line.variantId} onChange={(e) => { const v = e.currentTarget.value; patchLine(line.id, (l) => { l.variantId = v; }); }}>
                <For each={variantsOf(line.slug)}>{(v) => <option value={v.id}>{`${v.name} (${money(v.priceCents)})`}</option>}</For>
              </select>
            </Show>
            <input type="number" min="1" max="500" value={line.qty} onInput={(e) => { const v = e.currentTarget.value; patchLine(line.id, (l) => { l.qty = v; }); }} />
            <button type="button" class="small danger" onClick={() => removeLine(line.id)}>Remove</button>
          </div>
        )}
      </For>
      <div class="filters"><button type="button" class="small" onClick={addLine}>Add item</button></div>
      <p class="muted small">Estimated total (before delivery fee): <strong>{money(total())}</strong>. The server calculates final prices.</p>
      <Show when={err()}><div class="err">{err()}</div></Show>
    </Modal>
  );
}

export function CreateOrderDialog(props: { conversationId: string; customerId: string | null; onClose: () => void; onCreated: (r: CreatedOrder) => void }) {
  const data = createMemo(async () => {
    const customerId = props.customerId;
    const catalog = await call(http.GET("/api/catalog"));
    const known = customerId ? (await call(http.GET("/api/customers/{id}", { params: { path: { id: customerId } } }))).customer : null;
    return { products: catalog.products, known };
  });
  return (
    <DialogBoundary title="Create order from chat" onClose={props.onClose}>
      <OrderForm products={data().products} known={data().known} conversationId={props.conversationId} onClose={props.onClose} onCreated={props.onCreated} />
    </DialogBoundary>
  );
}

// ---- invoice ----------------------------------------------------------------------------------

async function sendInvoice(conversationId: string, orderId: string): Promise<boolean> {
  const r = await attempt(() => call(http.POST("/api/conversations/{id}/send-invoice", { params: { path: { id: conversationId } }, body: { orderId } })), "Invoice sent");
  return r !== undefined;
}

/** Shown after "Create order from chat": link to the order and offer to send the invoice link. */
export function OrderCreatedDialog(props: { conversationId: string; windowOpen: boolean; created: CreatedOrder; onClose: () => void; onSent: () => void }) {
  const send = async () => { if (await sendInvoice(props.conversationId, props.created.orderId)) { props.onSent(); props.onClose(); } };
  return (
    <Modal
      title="Order created"
      cancelLabel="Not now"
      onClose={props.onClose}
      footer={<button type="button" class="primary" disabled={!props.windowOpen} onClick={() => void send()}>Send invoice link</button>}
    >
      <p>Created BS-{props.created.number}. <a href={`/orders/${props.created.orderId}`} onClick={() => props.onClose()}>Open order</a></p>
      <p class="muted small">
        {props.windowOpen ? "Send the customer an invoice link in this chat now?" : "The reply window is closed, so an invoice cannot be sent in this chat yet."}
      </p>
    </Modal>
  );
}

export function SendInvoiceDialog(props: { conversation: Conversation; orders: CustomerOrder[]; onClose: () => void; onSent: () => void }) {
  const [orderId, setOrderId] = createSignal(() => props.orders[0]?.id ?? "");
  const send = async () => { if (await sendInvoice(props.conversation.id, orderId())) { props.onSent(); props.onClose(); } };
  return (
    <Modal title="Send invoice" onClose={props.onClose} footer={<button type="button" class="primary" onClick={() => void send()}>Send invoice link</button>}>
      <Field label="Order">
        <select value={orderId()} onChange={(e) => setOrderId(e.currentTarget.value)}>
          <For each={props.orders}>{(o) => <option value={o.id}>{`${o.label} · ${money(o.totalCents)} · ${o.paymentStatus} · ${fmtDate(o.createdAt)}`}</option>}</For>
        </select>
      </Field>
      <Show when={!props.conversation.window.open}><div class="err">The reply window is closed; the server will refuse to send.</div></Show>
    </Modal>
  );
}

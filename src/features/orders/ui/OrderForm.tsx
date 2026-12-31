import { createMemo, createSignal, createStore, For, Loading, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { call, errorMessage, http } from "../../../ui/api/client";
import type { components } from "../../../ui/api/types";
import { ErrorBox, Field, PageHead } from "../../../ui/components";
import { toast } from "../../../ui/toast";
import { money } from "../../../ui/lib/format";
import "./orders.css";

type Product = components["schemas"]["CatalogProduct"];
type Fulfilment = components["schemas"]["Fulfilment"];
interface LineDraft { key: number; slug: string; variantId: string; qty: string }

const asFulfilment = (v: string): Fulfilment => (v === "delivery" ? "delivery" : "pickup");

/** Create a manual order (draft invoice). */
export default function OrderForm() {
  const catalog = createMemo(() => call(http.GET("/api/catalog")));
  return (
    <>
      <div class="small backlink"><a href="/orders">← All orders</a></div>
      <PageHead title="New order" subtitle="Manual invoice. The server calculates final prices." />
      <Loading fallback={<div class="muted">Loading catalogue…</div>}>
        <OrderFormBody products={catalog().products} />
      </Loading>
    </>
  );
}

function OrderFormBody(props: { products: Product[] }) {
  const navigate = useNavigate();
  const [name, setName] = createSignal("");
  const [email, setEmail] = createSignal("");
  const [phone, setPhone] = createSignal("");
  const [fulfilment, setFulfilment] = createSignal<Fulfilment>("pickup");
  const [address, setAddress] = createSignal("");
  const [notes, setNotes] = createSignal("");
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [form, setForm] = createStore<{ lines: LineDraft[] }>({ lines: [{ key: 1, slug: "", variantId: "", qty: "1" }] });
  let nextKey = 2;

  // An empty slug / variant means "the first one", so no initial coupling to the loaded catalogue is needed.
  const productOf = (l: LineDraft): Product | undefined => props.products.find((p) => p.slug === l.slug) ?? props.products[0];
  const variantOf = (l: LineDraft) => {
    const p = productOf(l);
    return p?.variants?.find((v) => v.id === l.variantId) ?? p?.variants?.[0];
  };
  const priceOf = (l: LineDraft) => variantOf(l)?.priceCents ?? productOf(l)?.priceCents ?? 0;
  const total = () => form.lines.reduce((s, l) => s + priceOf(l) * (parseInt(l.qty, 10) || 0), 0);

  const patchLine = (key: number, change: Partial<LineDraft>) =>
    setForm((s) => {
      const l = s.lines.find((x) => x.key === key);
      if (l) Object.assign(l, change);
    });
  const addLine = () => setForm((s) => { s.lines.push({ key: nextKey++, slug: "", variantId: "", qty: "1" }); });
  const removeLine = (key: number) => setForm((s) => { s.lines = s.lines.filter((l) => l.key !== key); });

  const submit = async (e: Event) => {
    e.preventDefault();
    const problems: string[] = [];
    if (!name().trim()) problems.push("Customer name is required");
    if (!/^\S+@\S+\.\S+$/.test(email().trim())) problems.push("A valid email is required");
    if (phone().trim().length < 3) problems.push("Phone is required");
    if (fulfilment() === "delivery" && !address().trim()) problems.push("Delivery address is required");
    const lines = form.lines.flatMap((l) => {
      const p = productOf(l);
      if (!p) return [];
      const v = variantOf(l);
      return [{ productSlug: p.slug, qty: parseInt(l.qty, 10), ...(v ? { variantId: v.id } : {}) }];
    });
    if (!lines.length) problems.push("Add at least one item");
    if (lines.some((l) => !Number.isInteger(l.qty) || l.qty < 1 || l.qty > 1000)) problems.push("Quantities must be whole numbers from 1 to 1000");
    if (problems.length) { setError(problems.join(". ")); return; }

    setError("");
    setBusy(true);
    try {
      const r = await call(http.POST("/api/orders", {
        body: {
          customer: { name: name().trim(), email: email().trim(), phone: phone().trim() },
          fulfilment: fulfilment(),
          address: fulfilment() === "delivery" ? address().trim() : null,
          notes: notes().trim() || null,
          lines,
        },
      }));
      toast(`Created ${r.label}`, "ok");
      navigate(`/orders/${r.orderId}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="card" onSubmit={(e) => void submit(e)}>
      <div class="row">
        <Field label="Customer name"><input autocomplete="off" value={name()} onInput={(e) => setName(e.currentTarget.value)} /></Field>
        <Field label="Email"><input type="email" autocomplete="off" value={email()} onInput={(e) => setEmail(e.currentTarget.value)} /></Field>
        <Field label="Phone"><input type="tel" autocomplete="off" value={phone()} onInput={(e) => setPhone(e.currentTarget.value)} /></Field>
      </div>
      <div class="row">
        <Field label="Fulfilment">
          <select value={fulfilment()} onChange={(e) => setFulfilment(asFulfilment(e.currentTarget.value))}>
            <option value="pickup">Pickup</option>
            <option value="delivery">Delivery</option>
          </select>
        </Field>
        <Show when={fulfilment() === "delivery"}>
          <Field label="Delivery address"><textarea rows={2} value={address()} onInput={(e) => setAddress(e.currentTarget.value)} /></Field>
        </Show>
      </div>
      <Field label="Notes"><textarea rows={2} value={notes()} onInput={(e) => setNotes(e.currentTarget.value)} /></Field>

      <h3>Items</h3>
      <div class="orderlines">
        <For each={form.lines}>
          {(l) => (
            <div class="row">
              <Field label="Product">
                <select value={productOf(l)?.slug ?? ""} onChange={(e) => patchLine(l.key, { slug: e.currentTarget.value, variantId: "" })}>
                  <For each={props.products}>{(p) => <option value={p.slug}>{`${p.name} (${money(p.priceCents)})`}</option>}</For>
                </select>
              </Field>
              <Show when={productOf(l)?.variants?.length}>
                <Field label="Variant">
                  <select value={variantOf(l)?.id ?? ""} onChange={(e) => patchLine(l.key, { variantId: e.currentTarget.value })}>
                    <For each={productOf(l)?.variants ?? []}>{(v) => <option value={v.id}>{`${v.name} (${money(v.priceCents)})`}</option>}</For>
                  </select>
                </Field>
              </Show>
              <div class="qty">
                <Field label="Qty"><input type="number" min="1" max="1000" value={l.qty} onInput={(e) => patchLine(l.key, { qty: e.currentTarget.value })} /></Field>
              </div>
              <div class="rm">
                <button type="button" class="small danger" disabled={form.lines.length < 2} onClick={() => removeLine(l.key)}>Remove</button>
              </div>
            </div>
          )}
        </For>
      </div>
      <div class="filters"><button type="button" class="small" onClick={addLine}>Add item</button></div>
      <p class="muted small">Estimated total (before delivery fee): <strong>{money(total())}</strong>.</p>

      <Show when={error()}><ErrorBox error={error()} /></Show>
      <div class="actions">
        <a class="btn" href="/orders">Cancel</a>
        <button type="submit" class="primary" disabled={busy()}>Create order</button>
      </div>
    </form>
  );
}

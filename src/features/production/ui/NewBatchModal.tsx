import { createSignal, For } from "solid-js";
import { call, errorMessage, http } from "../../../ui/api/client";
import type { components } from "../../../ui/api/types";
import { Field } from "../../../ui/components";
import { Modal } from "../../../ui/Modal";
import { toast } from "../../../ui/toast";
import { isoDay } from "./batch-status";

type CatalogProduct = components["schemas"]["CatalogProduct"];

const suggestBestBefore = (products: readonly CatalogProduct[], slug: string, madeOn: string): string => {
  const p = products.find((x) => x.slug === slug);
  if (!p) return "";
  const days = p.category === "fresh-meals" ? 7 : 30;
  const base = madeOn ? new Date(`${madeOn}T00:00:00Z`) : new Date();
  return new Date(base.getTime() + days * 86400000).toISOString().slice(0, 10);
};

export function NewBatchModal(props: { products: readonly CatalogProduct[]; onClose: () => void; onCreated: () => void }) {
  const [product, setProduct] = createSignal("");
  const [qty, setQty] = createSignal("20");
  const [madeOn, setMadeOn] = createSignal(isoDay(0));
  const [bestBefore, setBestBefore] = createSignal("");
  const [notes, setNotes] = createSignal("");
  const [err, setErr] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  // Plain flag, only read/written in handlers: once the user types a best-before date we stop suggesting one.
  let touched = false;

  const resuggest = (slug: string, made: string) => {
    if (!touched) setBestBefore(suggestBestBefore(props.products, slug, made));
  };

  const save = async () => {
    setErr("");
    const n = Number(qty());
    if (!product()) return setErr("Choose a product");
    if (!Number.isInteger(n) || n < 1) return setErr("Quantity must be a whole number of 1 or more");
    if (!madeOn() || !bestBefore()) return setErr("Dates are required");
    if (bestBefore() < madeOn()) return setErr("Best before cannot be earlier than the made-on date");
    setBusy(true);
    try {
      const b = await call(http.POST("/api/batches", {
        body: { productSlug: product(), quantity: n, madeOn: madeOn(), bestBefore: bestBefore(), notes: notes().trim() || null },
      }));
      toast(`Created batch ${b.batchNumber}`, "ok");
      props.onClose();
      props.onCreated();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="New batch" onClose={() => props.onClose()}
      footer={<button type="button" class="primary" disabled={busy()} onClick={() => void save()}>Create batch</button>}>
      <Field label="Product">
        <select value={product()} onChange={(e) => { setProduct(e.currentTarget.value); resuggest(e.currentTarget.value, madeOn()); }}>
          <option value="">Choose a product…</option>
          <For each={props.products}>{(p) => <option value={p.slug}>{p.name}</option>}</For>
        </select>
      </Field>
      <Field label="Quantity made">
        <input type="number" min="1" value={qty()} onInput={(e) => setQty(e.currentTarget.value)} />
      </Field>
      <div class="row">
        <Field label="Made on">
          <input type="date" value={madeOn()} onChange={(e) => { setMadeOn(e.currentTarget.value); resuggest(product(), e.currentTarget.value); }} />
        </Field>
        <Field label="Best before">
          <input type="date" value={bestBefore()} onInput={(e) => { touched = true; setBestBefore(e.currentTarget.value); }} />
        </Field>
      </div>
      <Field label="Notes">
        <textarea rows="2" value={notes()} onInput={(e) => setNotes(e.currentTarget.value)} />
      </Field>
      <div class="err" role="alert" hidden={!err()}>{err()}</div>
    </Modal>
  );
}

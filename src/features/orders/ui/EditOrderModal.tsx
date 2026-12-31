import { createSignal, Show } from "solid-js";
import { call, http } from "../../../ui/api/client";
import type { components } from "../../../ui/api/types";
import { Field } from "../../../ui/components";
import { Modal } from "../../../ui/Modal";
import { attempt, toast } from "../../../ui/toast";

type OrderDetail = components["schemas"]["OrderDetail"];
type Fulfilment = components["schemas"]["Fulfilment"];

const asFulfilment = (v: string): Fulfilment => (v === "delivery" ? "delivery" : "pickup");

/** Edit fulfilment, address and notes of an open order. */
export function EditOrderModal(props: { order: OrderDetail; onClose: () => void; onDone: () => void }) {
  const [fulfilment, setFulfilment] = createSignal<Fulfilment>(props.order.fulfilment);
  const [address, setAddress] = createSignal(props.order.address ?? "");
  const [notes, setNotes] = createSignal(props.order.notes ?? "");
  const [busy, setBusy] = createSignal(false);

  const save = async () => {
    const addr = address().trim();
    if (fulfilment() === "delivery" && !addr) {
      toast("A delivery address is required", "bad");
      return;
    }
    setBusy(true);
    const r = await attempt(
      () => call(http.PATCH("/api/orders/{id}", {
        params: { path: { id: props.order.id } },
        body: { fulfilment: fulfilment(), address: fulfilment() === "delivery" ? addr : null, notes: notes().trim() || null },
      })),
      "Order updated",
    );
    setBusy(false);
    if (r) props.onDone();
  };

  return (
    <Modal
      title="Edit order"
      onClose={() => props.onClose()}
      footer={<button type="button" class="primary" disabled={busy()} onClick={() => void save()}>Save</button>}
    >
      <Field label="Fulfilment">
        <select value={fulfilment()} onChange={(e) => setFulfilment(asFulfilment(e.currentTarget.value))}>
          <option value="pickup">Pickup</option>
          <option value="delivery">Delivery</option>
        </select>
      </Field>
      <Show when={fulfilment() === "delivery"}>
        <Field label="Address">
          <textarea rows={3} value={address()} onInput={(e) => setAddress(e.currentTarget.value)} />
        </Field>
      </Show>
      <Field label="Notes">
        <textarea rows={3} value={notes()} onInput={(e) => setNotes(e.currentTarget.value)} />
      </Field>
    </Modal>
  );
}

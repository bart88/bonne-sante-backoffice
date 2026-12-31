import { createMemo, createSignal, For, Loading } from "solid-js";
import { call, errorMessage, http } from "../../../ui/api/client";
import { Field } from "../../../ui/components";
import { Modal } from "../../../ui/Modal";
import { toast } from "../../../ui/toast";
import type { Batch } from "./batch-status";

/** "Print label" for a batch: pick an active printer and queue a `batch` print job. */
export function LabelModal(props: { batch: Batch; onClose: () => void }) {
  const printers = createMemo(async () => (await call(http.GET("/api/print/printers"))).printers.filter((p) => p.active));
  const [printerId, setPrinterId] = createSignal("");
  const [err, setErr] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const print = async () => {
    setErr("");
    const list = printers();
    const chosen = printerId() || (list.find((p) => p.isDefault) ?? list[0])?.id;
    if (!chosen) return setErr("No active printers configured");
    setBusy(true);
    try {
      const r = await call(http.POST("/api/print/jobs", { body: { kind: "batch", entityId: props.batch.id, printerId: chosen } }));
      toast(`Print job ${r.status}${r.error ? ": " + r.error : ""}`, r.status === "failed" ? "bad" : "ok");
      props.onClose();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Print label" onClose={() => props.onClose()}
      footer={<button type="button" class="primary" disabled={busy()} onClick={() => void print()}>Print</button>}>
      <p class="muted">Batch {props.batch.batchNumber}</p>
      <Loading fallback={<div class="muted">Loading printers…</div>}>
        <Field label="Printer">
          <select value={printerId() || ((printers().find((p) => p.isDefault) ?? printers()[0])?.id ?? "")} onChange={(e) => setPrinterId(e.currentTarget.value)}>
            <For each={printers()} fallback={<option value="">No active printers</option>}>{(p) => <option value={p.id}>{`${p.name} (${p.kind})`}</option>}</For>
          </select>
        </Field>
      </Loading>
      <div class="err" role="alert" hidden={!err()}>{err()}</div>
    </Modal>
  );
}

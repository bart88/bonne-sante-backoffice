import { createSignal, For, Show } from "solid-js";
import { call, errorMessage, http } from "../../../ui/api/client";
import { Field } from "../../../ui/components";
import { Modal } from "../../../ui/Modal";
import { toast } from "../../../ui/toast";
import { asPrinterKind, PRINTER_KINDS } from "./kinds";
import type { Printer } from "./kinds";

export default function PrinterModal(props: { existing: Printer | undefined; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = createSignal(() => props.existing?.name ?? "");
  const [kind, setKind] = createSignal(() => props.existing?.kind ?? "virtual");
  const [host, setHost] = createSignal(() => props.existing?.host ?? "");
  const [port, setPort] = createSignal(() => String(props.existing?.port ?? 9100));
  const [active, setActive] = createSignal(() => (props.existing ? props.existing.active : true));
  const [isDefault, setIsDefault] = createSignal(() => props.existing?.isDefault ?? false);
  const [err, setErr] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const save = async () => {
    setErr("");
    if (!name().trim()) return setErr("Name is required");
    const network = kind() === "network";
    if (network && !host().trim()) return setErr("Host is required for network printers");
    const body = {
      name: name().trim(),
      kind: kind(),
      active: active(),
      isDefault: isDefault(),
      host: network ? host().trim() : null,
      port: network ? parseInt(port(), 10) || 9100 : null,
    };
    setBusy(true);
    try {
      if (props.existing) await call(http.PUT("/api/print/printers/{id}", { params: { path: { id: props.existing.id } }, body }));
      else await call(http.POST("/api/print/printers", { body }));
      toast("Printer saved", "ok");
      props.onClose();
      props.onSaved();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={props.existing ? "Edit printer" : "Add printer"} onClose={() => props.onClose()}
      footer={<button type="button" class="primary" disabled={busy()} onClick={() => void save()}>Save</button>}>
      <Field label="Name"><input value={name()} onInput={(e) => setName(e.currentTarget.value)} /></Field>
      <Field label="Kind">
        <select value={kind()} onChange={(e) => setKind(asPrinterKind(e.currentTarget.value))}>
          <For each={PRINTER_KINDS}>{(k) => <option value={k.id}>{k.label}</option>}</For>
        </select>
      </Field>
      <Show when={kind() === "network"}>
        <div class="row">
          <Field label="Host"><input value={host()} placeholder="192.168.1.50" autocomplete="off" onInput={(e) => setHost(e.currentTarget.value)} /></Field>
          <Field label="Port"><input type="number" min="1" max="65535" value={port()} onInput={(e) => setPort(e.currentTarget.value)} /></Field>
        </div>
      </Show>
      <Field label="Active"><input type="checkbox" checked={active()} onChange={(e) => setActive(e.currentTarget.checked)} /></Field>
      <Field label="Default printer"><input type="checkbox" checked={isDefault()} onChange={(e) => setIsDefault(e.currentTarget.checked)} /></Field>
      <div class="err" role="alert" hidden={!err()}>{err()}</div>
    </Modal>
  );
}

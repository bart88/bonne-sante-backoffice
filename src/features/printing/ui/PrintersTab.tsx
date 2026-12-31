import { createMemo, createSignal, isPending, Loading, refresh, Show } from "solid-js";
import { call, http } from "../../../ui/api/client";
import { useSession } from "../../../ui/session";
import { Badge, DataTable } from "../../../ui/components";
import type { Column } from "../../../ui/components";
import { confirmDialog } from "../../../ui/Modal";
import { attempt } from "../../../ui/toast";
import { bleSupported } from "./ble-printer";
import { PRINTER_BADGE } from "./kinds";
import type { Printer } from "./kinds";
import PrinterModal from "./PrinterModal";
import "./printing.css";

export default function PrintersTab() {
  const session = useSession();
  const printers = createMemo(() => call(http.GET("/api/print/printers")));
  // null = closed, "new" = add dialog, otherwise the printer being edited
  const [editing, setEditing] = createSignal<Printer | "new" | null>(null);
  const toExisting = (v: Printer | "new"): Printer | undefined => (v === "new" ? undefined : v);

  const remove = async (p: Printer) => {
    if (!(await confirmDialog("Delete printer", `Delete "${p.name}"?`, "Delete", true))) return;
    const ok = await attempt(() => call(http.DELETE("/api/print/printers/{id}", { params: { path: { id: p.id } } })), "Printer deleted");
    if (ok) refresh(printers);
  };

  const columns: Column<Printer>[] = [
    { label: "Name", cell: (p) => <strong>{p.name}</strong> },
    { label: "Kind", cell: (p) => <Badge text={p.kind} kind={PRINTER_BADGE[p.kind]} /> },
    { label: "Address", cell: (p) => (p.kind === "network" ? `${p.host ?? ""}:${p.port ?? 9100}` : "—") },
    { label: "Default", cell: (p) => (p.isDefault ? <Badge text="default" kind="ok" /> : "") },
    { label: "Active", cell: (p) => <Badge text={p.active ? "active" : "inactive"} kind={p.active ? "ok" : "bad"} /> },
    {
      label: "",
      cell: (p) => (
        <Show when={session.can("printing:admin")}>
          <span class="actions">
            <button type="button" class="small" onClick={() => setEditing(p)}>Edit</button>
            <button type="button" class="small danger" onClick={() => void remove(p)}>Delete</button>
          </span>
        </Show>
      ),
    },
  ];

  return (
    <>
      <Show when={session.can("printing:admin")}>
        <div class="filters"><button type="button" class="primary" onClick={() => setEditing("new")}>Add printer</button></div>
      </Show>
      <Loading fallback={<div class="muted">Loading printers…</div>}>
        <div class={{ stale: isPending(() => printers()) }}>
          <DataTable columns={columns} rows={printers().printers} empty="No printers configured" />
        </div>
      </Loading>
      <p class="muted small printer-note">
        Bluetooth printing needs a Bluetooth-capable browser (Chrome or Edge on Android or desktop) and does not work in iOS Safari; for iPhones use a Wi-Fi printer or the native app shell.{" "}
        {bleSupported() ? "This browser supports Bluetooth." : "This browser does not support Bluetooth."}
      </p>
      <Show when={editing()}>
        {(e) => <PrinterModal existing={toExisting(e())} onClose={() => setEditing(null)} onSaved={() => refresh(printers)} />}
      </Show>
    </>
  );
}

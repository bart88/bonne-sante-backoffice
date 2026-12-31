import { createMemo, createSignal, isPending, Loading, refresh, Show } from "solid-js";
import { call, http } from "../../../ui/api/client";
import { useSession } from "../../../ui/session";
import { Badge, DataTable } from "../../../ui/components";
import type { Column } from "../../../ui/components";
import { confirmDialog } from "../../../ui/Modal";
import { attempt } from "../../../ui/toast";
import { fmtDate } from "../../../ui/lib/format";
import { kindLabel } from "./kinds";
import type { PrintTemplate } from "./kinds";
import TemplateModal from "./TemplateModal";
import "./printing.css";

export default function TemplatesTab() {
  const session = useSession();
  const templates = createMemo(() => call(http.GET("/api/print/templates")));
  const [editing, setEditing] = createSignal<PrintTemplate | "new" | null>(null);
  const toExisting = (v: PrintTemplate | "new"): PrintTemplate | undefined => (v === "new" ? undefined : v);

  const remove = async (t: PrintTemplate) => {
    if (!(await confirmDialog("Delete template", `Delete "${t.name}"?`, "Delete", true))) return;
    const ok = await attempt(() => call(http.DELETE("/api/print/templates/{id}", { params: { path: { id: t.id } } })), "Template deleted");
    if (ok) refresh(templates);
  };

  const columns: Column<PrintTemplate>[] = [
    { label: "Name", cell: (t) => <strong>{t.name}</strong> },
    { label: "Kind", cell: (t) => kindLabel(t.kind) },
    { label: "Default", cell: (t) => (t.isDefault ? <Badge text="default" kind="ok" /> : "") },
    { label: "Updated", class: "nowrap", cell: (t) => fmtDate(t.updatedAt) },
    {
      label: "",
      cell: (t) => (
        <span class="actions">
          <button type="button" class="small" onClick={() => setEditing(t)}>{session.can("printing:admin") ? "Edit" : "View"}</button>
          <Show when={session.can("printing:admin")}>
            <button type="button" class="small danger" onClick={() => void remove(t)}>Delete</button>
          </Show>
        </span>
      ),
    },
  ];

  return (
    <>
      <Show when={session.can("printing:admin")}>
        <div class="filters"><button type="button" class="primary" onClick={() => setEditing("new")}>New template</button></div>
      </Show>
      <Loading fallback={<div class="muted">Loading templates…</div>}>
        <div class={{ stale: isPending(() => templates()) }}>
          <DataTable columns={columns} rows={templates().templates} empty="No templates" />
        </div>
      </Loading>
      <Show when={editing()}>
        {(e) => (
          <TemplateModal existing={toExisting(e())} readOnly={!session.can("printing:admin")}
            onClose={() => setEditing(null)} onSaved={() => refresh(templates)} />
        )}
      </Show>
    </>
  );
}

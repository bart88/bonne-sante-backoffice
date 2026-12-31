import { createMemo, createSignal, isPending, Loading, Show } from "solid-js";
import { call, http } from "../../../../ui/api/client";
import type { Json } from "../../../../ui/api/types";
import { DataTable } from "../../../../ui/components";
import type { Column } from "../../../../ui/components";
import { attempt, toast } from "../../../../ui/toast";
import { fmtDate } from "../../../../ui/lib/format";

type Entry = Json<"/api/audit", "get">["entries"][number];

const columns: Column<Entry>[] = [
  { label: "When", class: "nowrap", cell: (e) => fmtDate(e.ts) },
  { label: "Action", cell: (e) => e.action },
  { label: "Entity", cell: (e) => (e.entity ? `${e.entity} ${(e.entity_id ?? "").slice(0, 8)}` : "") },
  { label: "Detail", cell: (e) => <span class="mono small audit-detail">{e.detail ?? ""}</span> },
];

export function AuditTab() {
  const [entityInput, setEntityInput] = createSignal("");
  const [entity, setEntity] = createSignal("");
  const [verifyText, setVerifyText] = createSignal("");
  const data = createMemo(() => call(http.GET("/api/audit", { params: { query: { entity: entity() || undefined, limit: "100" } } })));

  const verify = async () => {
    const v = await attempt(() => call(http.GET("/api/audit/verify")));
    if (!v || v === true) return;
    setVerifyText(v.ok ? `Chain intact (${v.checked} entries)` : `BROKEN at entry ${v.brokenAt ?? "unknown"}`);
    toast(v.ok ? "Audit chain verified" : "Audit chain is broken", v.ok ? "ok" : "bad");
  };

  return (
    <>
      <form class="filters" onSubmit={(e) => { e.preventDefault(); setEntity(entityInput().trim()); }}>
        <input type="search" placeholder="Filter by entity (order, user…)" value={entityInput()} onInput={(e) => setEntityInput(e.currentTarget.value)} />
        <button type="submit">Search</button>
        <button type="button" onClick={() => void verify()}>Verify chain</button>
        <Show when={verifyText()}><span class="muted small verify-status">{verifyText()}</span></Show>
      </form>
      <Loading fallback={<div class="muted">Loading audit log…</div>}>
        <div class={{ stale: isPending(() => data()) }}>
          <DataTable columns={columns} rows={data().entries} empty="No audit entries" />
        </div>
      </Loading>
    </>
  );
}

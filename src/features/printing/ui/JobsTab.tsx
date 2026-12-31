import { createMemo, isPending, Loading } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { call, http } from "../../../ui/api/client";
import { Badge, DataTable } from "../../../ui/components";
import type { Column } from "../../../ui/components";
import { fmtDate } from "../../../ui/lib/format";
import type { components } from "../../../ui/api/types";
import { kindLabel } from "./kinds";

type PrintJob = components["schemas"]["PrintJob"];

export default function JobsTab() {
  const navigate = useNavigate();
  const jobs = createMemo(() => call(http.GET("/api/print/jobs")));
  // Printer names are decoration: a failure here must not hide the jobs.
  const printers = createMemo(() => call(http.GET("/api/print/printers")).catch(() => ({ printers: [] })));

  const printerName = (id: string | null) => printers().printers.find((p) => p.id === id)?.name ?? "—";
  const columns: Column<PrintJob>[] = [
    { label: "When", class: "nowrap", cell: (j) => fmtDate(j.createdAt) },
    { label: "Kind", cell: (j) => kindLabel(j.kind) },
    { label: "For", cell: (j) => <span class="mono small">{j.entityId.slice(0, 8)}</span> },
    { label: "Printer", cell: (j) => printerName(j.printerId) },
    { label: "Status", cell: (j) => <Badge text={j.status} /> },
    { label: "Error", cell: (j) => j.error ?? "" },
  ];

  return (
    <Loading fallback={<div class="muted">Loading print jobs…</div>}>
      <div class={{ stale: isPending(() => jobs()) }}>
        <DataTable columns={columns} rows={jobs().jobs} onRow={(j) => navigate(`/printing/jobs/${j.id}`)} empty="No print jobs yet" />
      </div>
    </Loading>
  );
}

import { createMemo, isPending, Loading, Show } from "solid-js";
import { useParams } from "@solidjs/router";
import { call, http } from "../../../ui/api/client";
import { useSession } from "../../../ui/session";
import { Badge, DataTable, PageHead } from "../../../ui/components";
import type { Column } from "../../../ui/components";
import { fmtDate } from "../../../ui/lib/format";
import type { Json } from "../../../ui/api/types";
import "./production.css";

type TraceOrder = Json<"/api/traceability/batch/{batchNumber}", "get">["orders"][number];

const columns: Column<TraceOrder>[] = [
  { label: "Customer", cell: (o) => o.customer?.name || "—" },
  { label: "Email", cell: (o) => o.customer?.email || "—" },
  { label: "Phone", cell: (o) => o.customer?.phone || "—" },
  { label: "Order", cell: (o) => <a href={`/orders/${o.orderId}`}>{o.orderLabel}</a> },
  { label: "Status", cell: (o) => <Badge text={o.orderStatus} /> },
  { label: "Qty", class: "right", cell: (o) => String(o.qty) },
];

/** The fetch lives in a child so it only happens for users who may see customer data (and is audited server-side). */
function TraceBody() {
  const params = useParams<{ batchNumber: string }>();
  const data = createMemo(() => call(http.GET("/api/traceability/batch/{batchNumber}", { params: { path: { batchNumber: params.batchNumber } } })));
  return (
    <Loading fallback={<div class="muted">Loading trace…</div>}>
      <div class={{ stale: isPending(() => data()) }}>
        <PageHead
          title={`Trace ${data().batch.batchNumber}`}
          subtitle={`${data().batch.productName} · made ${fmtDate(data().batch.madeOn, false)} · best before ${fmtDate(data().batch.bestBefore, false)}`}
        >
          <a class="btn" href={`/production/batches/${data().batch.id}`}>Batch detail</a>
        </PageHead>
        <div class="card">
          <strong>This view is audited. </strong>
          Viewing customer details for a batch trace is recorded against your account. Use it only for recalls and food-safety checks.
        </div>
        <DataTable columns={columns} rows={data().orders} empty="No orders have received this batch" />
      </div>
    </Loading>
  );
}

export default function BatchTrace() {
  const session = useSession();
  return (
    <>
      <div class="small backlink"><a href="/production">← All batches</a></div>
      <Show when={session.can("production:write")} fallback={<div class="err" role="alert">You do not have permission to trace batches.</div>}>
        <TraceBody />
      </Show>
    </>
  );
}

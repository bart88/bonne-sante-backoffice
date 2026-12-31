import { createMemo, createSignal, For, isPending, Loading, refresh, Show } from "solid-js";
import { useNavigate, useParams } from "@solidjs/router";
import { call, http } from "../../../ui/api/client";
import { useSession } from "../../../ui/session";
import { Badge, DataTable, PageHead } from "../../../ui/components";
import type { Column } from "../../../ui/components";
import { confirmDialog } from "../../../ui/Modal";
import { attempt } from "../../../ui/toast";
import { fmtDate } from "../../../ui/lib/format";
import type { components } from "../../../ui/api/types";
import { LabelModal } from "./LabelModal";
import "./production.css";

type Allocation = components["schemas"]["Allocation"];

export default function BatchDetail() {
  const session = useSession();
  const navigate = useNavigate();
  const params = useParams<{ id: string }>();
  const [labelOpen, setLabelOpen] = createSignal(false);
  const data = createMemo(() => call(http.GET("/api/batches/{id}", { params: { path: { id: params.id } } })));

  const columns: Column<Allocation>[] = [
    { label: "Order", cell: (a) => <a href={`/orders/${a.orderId}`}>{a.orderLabel}</a> },
    { label: "Line", cell: (a) => <span class="mono small">{a.lineId.slice(0, 8)}</span> },
    { label: "Qty", class: "right", cell: (a) => String(a.qty) },
    { label: "Packed at", class: "nowrap", cell: (a) => fmtDate(a.packedAt) },
  ];

  const voidBatch = async () => {
    const b = data().batch;
    if (!(await confirmDialog("Void batch", `Void batch ${b.batchNumber}? It can no longer be packed.`, "Void batch", true))) return;
    const ok = await attempt(() => call(http.POST("/api/batches/{id}/void", { params: { path: { id: b.id } } })), "Batch voided");
    if (ok) refresh(data);
  };

  return (
    <>
      <div class="small backlink"><a href="/production">← All batches</a></div>
      <Loading fallback={<div class="muted">Loading batch…</div>}>
        <div class={{ stale: isPending(() => data()) }}>
          <PageHead title={data().batch.batchNumber} subtitle={data().batch.productName}>
            <Show when={session.can("printing:use")}>
              <button type="button" onClick={() => setLabelOpen(true)}>Print label</button>
            </Show>
            <Show when={session.can("production:write")}>
              <button type="button" onClick={() => navigate(`/production/trace/${encodeURIComponent(data().batch.batchNumber)}`)}>Trace</button>
              <Show when={!data().batch.voided && data().allocations.length === 0}>
                <button type="button" class="danger" onClick={() => void voidBatch()}>Void batch</button>
              </Show>
            </Show>
          </PageHead>
          <div class="card">
            <dl class="kv">
              <dt>Status</dt>
              <dd>{data().batch.voided ? <Badge text="void" /> : <Badge text="active" kind="ok" />}</dd>
              <dt>Made on</dt><dd>{fmtDate(data().batch.madeOn, false)}</dd>
              <dt>Best before</dt><dd>{fmtDate(data().batch.bestBefore, false)}</dd>
              <dt>Quantity</dt><dd>{data().batch.quantity}</dd>
              <dt>Allocated</dt><dd>{data().batch.allocated}</dd>
              <dt>Remaining</dt><dd>{data().batch.remaining}</dd>
              <dt>Notes</dt><dd>{data().batch.notes || "—"}</dd>
            </dl>
          </div>
          <h3>Allocations</h3>
          <DataTable columns={columns} rows={data().allocations} empty="Not packed into any order yet" />
          <Show when={labelOpen()}>
            <LabelModal batch={data().batch} onClose={() => setLabelOpen(false)} />
          </Show>
        </div>
      </Loading>
    </>
  );
}

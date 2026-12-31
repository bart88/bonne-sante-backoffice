import { createMemo, createSignal, For, isPending, Loading, refresh, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { call, http } from "../../../ui/api/client";
import { useSession } from "../../../ui/session";
import { Badge, DataTable, Field, PageHead } from "../../../ui/components";
import type { Column } from "../../../ui/components";
import { confirmDialog } from "../../../ui/Modal";
import { attempt, toast } from "../../../ui/toast";
import { debounce, fmtDate } from "../../../ui/lib/format";
import { BatchStatus } from "./batch-status";
import type { Batch } from "./batch-status";
import { NewBatchModal } from "./NewBatchModal";
import "./production.css";

export default function ProductionList() {
  const session = useSession();
  const navigate = useNavigate();
  const [product, setProduct] = createSignal("");
  const [q, setQ] = createSignal("");
  const [newOpen, setNewOpen] = createSignal(false);
  const [traceNo, setTraceNo] = createSignal("");

  const summary = createMemo(() => call(http.GET("/api/production/summary")));
  const catalog = createMemo(() => call(http.GET("/api/catalog")));
  const batches = createMemo(() =>
    call(http.GET("/api/batches", { params: { query: { product: product() || undefined, q: q() || undefined } } })),
  );
  const onSearch = debounce((v: string) => setQ(v.trim()), 300);

  const reloadAll = () => { refresh(batches); refresh(summary); };

  const voidBatch = async (b: Batch) => {
    if (!(await confirmDialog("Void batch", `Void batch ${b.batchNumber}? It can no longer be packed.`, "Void batch", true))) return;
    const ok = await attempt(() => call(http.POST("/api/batches/{id}/void", { params: { path: { id: b.id } } })), "Batch voided");
    if (ok) reloadAll();
  };

  const goTrace = () => {
    const v = traceNo().trim();
    if (!v) { toast("Enter a batch number", "bad"); return; }
    navigate(`/production/trace/${encodeURIComponent(v)}`);
  };

  const columns: Column<Batch>[] = [
    { label: "Batch", cell: (b) => <a class="mono" href={`/production/batches/${b.id}`}><strong>{b.batchNumber}</strong></a> },
    { label: "Product", cell: (b) => b.productName },
    { label: "Made", class: "nowrap", cell: (b) => fmtDate(b.madeOn, false) },
    { label: "Best before", class: "nowrap", cell: (b) => fmtDate(b.bestBefore, false) },
    { label: "Qty", class: "right", cell: (b) => String(b.quantity) },
    { label: "Allocated", class: "right", cell: (b) => String(b.allocated) },
    { label: "Remaining", class: "right", cell: (b) => String(b.remaining) },
    { label: "Status", cell: (b) => <BatchStatus batch={b} /> },
    {
      label: "",
      cell: (b) => (
        <span class="batch-actions">
          <a class="btn small" href={`/production/batches/${b.id}`}>View</a>
          <Show when={session.can("production:write") && !b.voided && b.allocated === 0}>
            <button type="button" class="small danger" onClick={() => void voidBatch(b)}>Void</button>
          </Show>
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHead title="Production" subtitle="Batches, stock and traceability">
        <Show when={session.can("production:write")}>
          <button type="button" class="primary" onClick={() => setNewOpen(true)}>New batch</button>
        </Show>
      </PageHead>

      <Show when={session.can("production:write")}>
        <div class="filters tracebox">
          <input type="text" placeholder="Batch number e.g. 260101-ORG-01" value={traceNo()}
            onInput={(e) => setTraceNo(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter") goTrace(); }} />
          <button type="button" onClick={goTrace}>Trace a batch</button>
        </div>
      </Show>

      <h3>Summary</h3>
      <Loading fallback={<div class="muted">Loading summary…</div>}>
        <div class={["grid2", { stale: isPending(() => summary()) }]}>
          <For each={summary().products} fallback={<div class="empty">No production activity yet</div>}>
            {(p) => (
              <div class="card">
                <strong>{p.name}</strong>
                <dl class="kv">
                  <dt>Made (30d)</dt><dd>{p.made30d}</dd>
                  <dt>Open demand</dt><dd>{p.openDemand}</dd>
                  <dt>To pack</dt><dd>{p.toPack}</dd>
                  <dt>In stock</dt><dd>{p.unallocatedStock}</dd>
                  <dt>Shortfall</dt>
                  <dd>{p.shortfall > 0 ? <Badge text={`short ${p.shortfall}`} kind="bad" /> : <Badge text="ok" kind="ok" />}</dd>
                </dl>
              </div>
            )}
          </For>
        </div>
      </Loading>

      <h3>Batches</h3>
      <div class="filters">
        <Loading fallback={<select disabled><option>Loading products…</option></select>}>
          <select value={product()} onChange={(e) => setProduct(e.currentTarget.value)}>
            <option value="">All products</option>
            <For each={catalog().products}>{(p) => <option value={p.slug}>{p.name}</option>}</For>
          </select>
        </Loading>
        <input type="search" placeholder="Batch number" onInput={(e) => onSearch(e.currentTarget.value)} />
      </div>
      <Loading fallback={<div class="muted">Loading batches…</div>}>
        <div class={{ stale: isPending(() => batches()) }}>
          <DataTable columns={columns} rows={batches().batches} empty="No batches found" />
        </div>
      </Loading>

      <Show when={newOpen()}>
        <Loading>
          <NewBatchModal products={catalog().products} onClose={() => setNewOpen(false)} onCreated={reloadAll} />
        </Loading>
      </Show>
    </>
  );
}

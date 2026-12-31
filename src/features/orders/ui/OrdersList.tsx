import { createMemo, createSignal, For, isPending, Loading, refresh, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { call, http } from "../../../ui/api/client";
import { useSession } from "../../../ui/session";
import { Badge, DataTable, PageHead } from "../../../ui/components";
import type { Column } from "../../../ui/components";
import { attempt } from "../../../ui/toast";
import { debounce, fmtDate, money } from "../../../ui/lib/format";
import type { components } from "../../../ui/api/types";

type OrderSummary = components["schemas"]["OrderSummary"];

const STATUSES = ["new", "packing", "ready", "completed", "cancelled"];
const PAGE = 50;

/**
 * REFERENCE PAGE for the Solid 2 data pattern used across the app:
 *  - filters are signals;
 *  - the data is an async createMemo that reads those signals, so changing a filter refetches;
 *  - <Loading> shows the fallback on first load only; isPending() marks "refetching" without flicker;
 *  - after a mutation, refresh(data) re-asks the same question.
 */
export default function OrdersList() {
  const session = useSession();
  const navigate = useNavigate();
  const [status, setStatus] = createSignal("");
  const [payment, setPayment] = createSignal("");
  const [fulfilment, setFulfilment] = createSignal("");
  const [q, setQ] = createSignal("");
  const [offset, setOffset] = createSignal(0);

  const data = createMemo(() =>
    call(http.GET("/api/orders", {
      params: { query: { status: status() || undefined, payment: payment() || undefined, fulfilment: fulfilment() || undefined, q: q() || undefined, limit: String(PAGE), offset: String(offset()) } },
    })),
  );

  const filter = (set: (v: string) => void) => (v: string) => { set(v); setOffset(0); };
  const onSearch = debounce(filter(setQ), 300);

  const sync = async () => {
    const res = await attempt(() => call(http.POST("/api/orders/sync")));
    if (res) refresh(data);
  };

  const columns: Column<OrderSummary>[] = [
    { label: "Order", cell: (o) => <strong>{o.label}</strong> },
    { label: "Customer", cell: (o) => o.customerName ?? "—" },
    { label: "Fulfilment", cell: (o) => <Badge text={o.fulfilment} /> },
    { label: "Payment", cell: (o) => <Badge text={o.paymentStatus} /> },
    { label: "Status", cell: (o) => <Badge text={o.status} /> },
    { label: "Total", class: "num", cell: (o) => money(o.totalCents) },
    { label: "Created", cell: (o) => fmtDate(o.createdAt) },
  ];

  return (
    <>
      <PageHead title="Orders" subtitle="Customer orders from the shop and manual invoices">
        <Show when={session.can("orders:write")}>
          <button type="button" onClick={() => void sync()}>Sync from Stripe</button>
          <a class="btn primary" href="/orders/new">New order</a>
        </Show>
      </PageHead>

      <div class="filters">
        <button type="button" class={{ primary: status() === "" }} onClick={() => filter(setStatus)("")}>All</button>
        <For each={STATUSES}>{(s) => <button type="button" class={{ primary: status() === s }} onClick={() => filter(setStatus)(s)}>{s[0]!.toUpperCase() + s.slice(1)}</button>}</For>
      </div>
      <div class="filters">
        <select value={payment()} onChange={(e) => filter(setPayment)(e.currentTarget.value)}>
          <option value="">Any payment</option>
          <For each={["paid", "unpaid", "draft", "void"]}>{(p) => <option value={p}>{p}</option>}</For>
        </select>
        <select value={fulfilment()} onChange={(e) => filter(setFulfilment)(e.currentTarget.value)}>
          <option value="">Any fulfilment</option>
          <option value="pickup">pickup</option>
          <option value="delivery">delivery</option>
        </select>
        <input type="search" placeholder="Order no. or customer" onInput={(e) => onSearch(e.currentTarget.value)} />
      </div>

      <Loading fallback={<div class="muted">Loading orders…</div>}>
        <div class={{ stale: isPending(() => data()) }}>
          <DataTable columns={columns} rows={data().orders} onRow={(o) => navigate(`/orders/${o.id}`)} empty="No orders match" />
          <div class="pager">
            <span class="small muted">{data().total === 0 ? "0 orders" : `${data().offset + 1}–${data().offset + data().orders.length} of ${data().total}`}</span>
            <button type="button" disabled={offset() === 0} onClick={() => setOffset(Math.max(0, offset() - PAGE))}>Previous</button>
            <button type="button" disabled={offset() + PAGE >= data().total} onClick={() => setOffset(offset() + PAGE)}>Next</button>
          </div>
        </div>
      </Loading>
    </>
  );
}

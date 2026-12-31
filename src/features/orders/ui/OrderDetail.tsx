import { createMemo, createSignal, For, isPending, Loading, refresh, Show } from "solid-js";
import { useNavigate, useParams } from "@solidjs/router";
import { call, http } from "../../../ui/api/client";
import type { components } from "../../../ui/api/types";
import { useSession } from "../../../ui/session";
import { Badge, Field, PageHead } from "../../../ui/components";
import { confirmDialog, Modal } from "../../../ui/Modal";
import { attempt, toast } from "../../../ui/toast";
import { fmtDate, money } from "../../../ui/lib/format";
import { EditOrderModal } from "./EditOrderModal";
import "./orders.css";

type OrderDetailT = components["schemas"]["OrderDetail"];
type OrderLine = components["schemas"]["OrderLine"];
type Batch = components["schemas"]["Batch"];
type Template = components["schemas"]["PrintTemplate"];
type Printer = components["schemas"]["Printer"];
type TicketKind = "order" | "delivery" | "pickup";

const TICKETS: { id: TicketKind; label: string }[] = [
  { id: "order", label: "Order ticket" },
  { id: "delivery", label: "Delivery ticket" },
  { id: "pickup", label: "Pickup ticket" },
];
const asTicket = (v: string): TicketKind => TICKETS.find((t) => t.id === v)?.id ?? "order";

export default function OrderDetail() {
  const params = useParams<{ id: string }>();
  const data = createMemo(() => call(http.GET("/api/orders/{id}", { params: { path: { id: params.id } } })));
  return (
    <>
      <div class="small backlink"><a href="/orders">← All orders</a></div>
      <Loading fallback={<div class="muted">Loading order…</div>}>
        <div class={{ stale: isPending(() => data()) }}>
          <OrderBody order={data().order} unpacked={data().unpackedLines.length} onChange={() => refresh(data)} />
        </div>
      </Loading>
    </>
  );
}

function OrderBody(props: { order: OrderDetailT; unpacked: number; onChange: () => void }) {
  const session = useSession();
  const navigate = useNavigate();
  const [editing, setEditing] = createSignal(false);
  const [packTarget, setPackTarget] = createSignal<{ line: OrderLine; batches: Batch[] } | null>(null);
  const [printData, setPrintData] = createSignal<{ templates: Template[]; printers: Printer[] } | null>(null);

  const isOpen = () => props.order.status !== "completed" && props.order.status !== "cancelled";
  const canPack = () => session.can("orders:pack");
  const canAdvance = () => session.can("orders:write") || canPack();
  const subtotal = () => props.order.lines.reduce((s, l) => s + l.qty * l.unitCents, 0);
  const packedLines = () => props.order.lines.filter((l) => l.packed >= l.qty).length;

  const mutate = async <T,>(fn: () => Promise<T>, okMessage: string) => {
    const r = await attempt(fn, okMessage);
    if (r) props.onChange();
    return r;
  };

  const finalize = () => mutate(() => call(http.POST("/api/orders/{id}/finalize", { params: { path: { id: props.order.id } } })), "Invoice finalized");

  const markPaid = async () => {
    if (!(await confirmDialog("Mark as paid", `Mark ${props.order.label} as paid outside Stripe? This is recorded in the audit log.`, "Mark paid"))) return;
    await mutate(() => call(http.POST("/api/orders/{id}/mark-paid", { params: { path: { id: props.order.id } } })), "Marked as paid");
  };

  const setStatus = async (status: "packing" | "ready" | "completed" | "cancelled") => {
    const r = await mutate(
      () => call(http.POST("/api/orders/{id}/status", { params: { path: { id: props.order.id } }, body: { status } })),
      `Order ${status}`,
    );
    if (r && r !== true && r.unpackedLines.length) toast(`${r.unpackedLines.length} line(s) are not fully packed`, "bad");
  };

  const cancel = async () => {
    if (!(await confirmDialog("Cancel order", `Cancel ${props.order.label}? This cannot be undone.`, "Cancel order", true))) return;
    await setStatus("cancelled");
  };

  const undo = (line: OrderLine, allocationId: string) =>
    mutate(
      () => call(http.DELETE("/api/orders/{orderId}/lines/{lineId}/pack/{allocationId}", { params: { path: { orderId: props.order.id, lineId: line.id, allocationId } } })),
      "Packing undone",
    );

  const openPack = async (line: OrderLine) => {
    const r = await attempt(() => call(http.GET("/api/batches", { params: { query: { product: line.productSlug } } })));
    if (!r || r === true) return;
    const batches = r.batches.filter((b) => !b.voided && b.remaining > 0);
    if (!batches.length) {
      toast(`No batches with stock for ${line.name}. Record a batch in Production first.`, "bad");
      return;
    }
    setPackTarget({ line, batches });
  };

  const openPrint = async () => {
    const r = await attempt(async () => ({
      templates: (await call(http.GET("/api/print/templates"))).templates,
      printers: (await call(http.GET("/api/print/printers"))).printers.filter((p) => p.active),
    }));
    if (!r || r === true) return;
    if (!r.printers.length) {
      toast("No active printers configured", "bad");
      return;
    }
    setPrintData(r);
  };

  const done = (close: () => void) => () => { close(); props.onChange(); };

  return (
    <>
      <PageHead title={props.order.label}>
        <Show when={session.can("orders:write") && props.order.paymentStatus === "draft"}>
          <button type="button" class="primary" onClick={() => void finalize()}>Finalize invoice</button>
        </Show>
        <Show when={session.can("orders:pay") && props.order.paymentStatus === "unpaid"}>
          <button type="button" onClick={() => void markPaid()}>Mark as paid</button>
        </Show>
        <Show when={canAdvance() && props.order.status === "new"}>
          <button type="button" class="primary" onClick={() => void setStatus("packing")}>Start packing</button>
        </Show>
        <Show when={canAdvance() && props.order.status === "packing"}>
          <button type="button" class="primary" onClick={() => void setStatus("ready")}>Mark ready</button>
        </Show>
        <Show when={session.can("orders:complete") && props.order.status === "ready"}>
          <button type="button" class="primary" onClick={() => void setStatus("completed")}>Complete</button>
        </Show>
        <Show when={session.can("orders:write") && isOpen()}>
          <button type="button" onClick={() => setEditing(true)}>Edit details</button>
          <button type="button" class="danger" onClick={() => void cancel()}>Cancel order</button>
        </Show>
        <Show when={session.can("printing:use")}>
          <button type="button" onClick={() => void openPrint()}>Print</button>
        </Show>
      </PageHead>

      <div class="filters badges">
        <Badge text={props.order.status} />
        <Badge text={props.order.paymentStatus} />
        <Badge text={props.order.fulfilment} />
      </div>

      <div class="grid2">
        <div class="card">
          <h3>Customer &amp; delivery</h3>
          <dl class="kv">
            <dt>Customer</dt><dd>{props.order.customer?.name || "—"}</dd>
            <dt>Email</dt><dd>{props.order.customer?.email || "—"}</dd>
            <dt>Phone</dt><dd>{props.order.customer?.phone || "—"}</dd>
            <dt>Fulfilment</dt><dd><Badge text={props.order.fulfilment} /></dd>
            <Show when={props.order.fulfilment === "delivery"}>
              <dt>Address</dt><dd class="pre">{props.order.address || "—"}</dd>
            </Show>
            <dt>Notes</dt><dd class="pre">{props.order.notes || "—"}</dd>
            <dt>Created</dt><dd>{fmtDate(props.order.createdAt)}</dd>
            <dt>Source</dt><dd>{props.order.source || "—"}</dd>
            <Show when={props.order.completedAt}>
              {(at) => <><dt>Completed</dt><dd>{fmtDate(at())}</dd></>}
            </Show>
          </dl>
        </div>
        <div class="card">
          <h3>Totals</h3>
          <dl class="kv">
            <dt>Items</dt><dd>{money(subtotal())}</dd>
            <dt>Delivery</dt><dd>{money(props.order.deliveryFeeCents)}</dd>
            <dt>Total</dt><dd><strong>{money(props.order.totalCents)}</strong></dd>
            <Show when={props.order.hostedUrl && /^https:/i.test(props.order.hostedUrl) ? props.order.hostedUrl : null}>
              {(url) => <><dt>Payment link</dt><dd><a href={url()} target="_blank" rel="noopener noreferrer">Open invoice / receipt</a></dd></>}
            </Show>
          </dl>
        </div>
      </div>

      <h3>Lines</h3>
      <div class="muted small">{packedLines()} of {props.order.lines.length} lines packed</div>
      <Show when={props.unpacked > 0 && props.order.status !== "new"}>
        <div class="muted small">{props.unpacked} line(s) are not fully packed.</div>
      </Show>
      <div class="tablewrap">
        <table>
          <thead>
            <tr>
              <th class="right">Qty</th><th>Item</th><th>Options</th><th class="right">Unit price</th><th>Packed batches</th><th></th>
            </tr>
          </thead>
          <tbody>
            <For each={props.order.lines} fallback={<tr><td colspan="6" class="empty">No lines</td></tr>}>
              {(l) => (
                <tr>
                  <td class="right">{l.qty}</td>
                  <td><strong>{l.name}</strong></td>
                  <td>{optionText(l) || "—"}</td>
                  <td class="right nowrap">{money(l.unitCents)}</td>
                  <td>
                    <For each={l.batches}>
                      {(b) => (
                        <div class="batchline">
                          <a class="mono" href={`/production/trace/${encodeURIComponent(b.batchNumber)}`}>{b.batchNumber}</a>
                          {` × ${b.qty} `}
                          <Show when={canPack() && props.order.status !== "completed"}>
                            <button type="button" class="small" onClick={() => void undo(l, b.id)}>undo</button>
                          </Show>
                        </div>
                      )}
                    </For>
                    <div class="small muted">{l.packed} of {l.qty} packed</div>
                  </td>
                  <td>
                    <Show when={canPack() && isOpen() && l.qty - l.packed > 0}>
                      <button type="button" class="small primary" onClick={() => void openPack(l)}>Pack</button>
                    </Show>
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>

      <Show when={editing()}>
        <EditOrderModal order={props.order} onClose={() => setEditing(false)} onDone={done(() => setEditing(false))} />
      </Show>
      <Show when={packTarget()}>
        {(t) => (
          <PackModal orderId={props.order.id} line={t().line} batches={t().batches} onClose={() => setPackTarget(null)} onDone={done(() => setPackTarget(null))} />
        )}
      </Show>
      <Show when={printData()}>
        {(d) => (
          <PrintModal
            order={props.order}
            templates={d().templates}
            printers={d().printers}
            onClose={() => setPrintData(null)}
            onPrinted={(jobId) => { setPrintData(null); navigate(`/printing/jobs/${jobId}`); }}
          />
        )}
      </Show>
    </>
  );
}

function optionText(l: OrderLine): string {
  return [l.variantName, ...Object.entries(l.options ?? {}).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join(" · ");
}

function PackModal(props: { orderId: string; line: OrderLine; batches: Batch[]; onClose: () => void; onDone: () => void }) {
  const [batchId, setBatchId] = createSignal(() => props.batches[0]?.id ?? "");
  const [qtyText, setQtyText] = createSignal<string | undefined>(undefined);
  const [busy, setBusy] = createSignal(false);

  const left = () => props.line.qty - props.line.packed;
  const selected = () => props.batches.find((b) => b.id === batchId());
  const qty = () => qtyText() ?? String(Math.min(left(), selected()?.remaining ?? left()));

  const submit = async () => {
    const n = Number(qty());
    if (!Number.isInteger(n) || n < 1) {
      toast("Enter a whole quantity", "bad");
      return;
    }
    setBusy(true);
    const r = await attempt(
      () => call(http.POST("/api/orders/{orderId}/lines/{lineId}/pack", {
        params: { path: { orderId: props.orderId, lineId: props.line.id } },
        body: { batchId: batchId(), qty: n },
      })),
      "Packed",
    );
    setBusy(false);
    if (r) props.onDone();
  };

  return (
    <Modal
      title={`Pack ${props.line.name}`}
      onClose={() => props.onClose()}
      footer={<button type="button" class="primary" disabled={busy()} onClick={() => void submit()}>Pack</button>}
    >
      <p class="muted">{left()} still to pack on this line.</p>
      <Field label="Batch">
        <select value={batchId()} onChange={(e) => { setBatchId(e.currentTarget.value); setQtyText(undefined); }}>
          <For each={props.batches}>
            {(b) => <option value={b.id}>{`${b.batchNumber} · best before ${fmtDate(b.bestBefore, false)} · ${b.remaining} left`}</option>}
          </For>
        </select>
      </Field>
      <Field label="Quantity">
        <input type="number" min="1" value={qty()} onInput={(e) => setQtyText(e.currentTarget.value)} />
      </Field>
    </Modal>
  );
}

function PrintModal(props: { order: OrderDetailT; templates: Template[]; printers: Printer[]; onClose: () => void; onPrinted: (jobId: string) => void }) {
  const [kind, setKind] = createSignal<TicketKind>(props.order.fulfilment === "delivery" ? "delivery" : "pickup");
  const [templateId, setTemplateId] = createSignal("");
  const [printerId, setPrinterId] = createSignal(() => (props.printers.find((p) => p.isDefault) ?? props.printers[0])?.id ?? "");
  const [busy, setBusy] = createSignal(false);

  const templates = () => props.templates.filter((t) => t.kind === kind());

  const submit = async () => {
    setBusy(true);
    const r = await attempt(() => call(http.POST("/api/print/jobs", {
      body: { kind: kind(), entityId: props.order.id, printerId: printerId(), ...(templateId() ? { templateId: templateId() } : {}) },
    })));
    setBusy(false);
    if (!r || r === true) return;
    toast(`Print job ${r.status}${r.error ? ": " + r.error : ""}`, r.status === "failed" ? "bad" : "ok");
    props.onPrinted(r.id);
  };

  return (
    <Modal
      title="Print"
      onClose={() => props.onClose()}
      footer={<button type="button" class="primary" disabled={busy() || !printerId()} onClick={() => void submit()}>Print</button>}
    >
      <Field label="Ticket">
        <select value={kind()} onChange={(e) => { setKind(asTicket(e.currentTarget.value)); setTemplateId(""); }}>
          <For each={TICKETS}>{(t) => <option value={t.id}>{t.label}</option>}</For>
        </select>
      </Field>
      <Field label="Template">
        <select value={templateId()} onChange={(e) => setTemplateId(e.currentTarget.value)}>
          <option value="">Default template</option>
          <For each={templates()}>{(t) => <option value={t.id}>{t.name}</option>}</For>
        </select>
      </Field>
      <Field label="Printer">
        <select value={printerId()} onChange={(e) => setPrinterId(e.currentTarget.value)}>
          <For each={props.printers}>{(p) => <option value={p.id}>{`${p.name} (${p.kind})`}</option>}</For>
        </select>
      </Field>
    </Modal>
  );
}

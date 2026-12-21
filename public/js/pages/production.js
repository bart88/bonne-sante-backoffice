import { get, post, qs } from "../api.js";
import { h, clear, field, select, table, modal, pageHead, attempt, badge, fmtDate, toast, confirmDialog, errorMessage, debounce } from "../ui.js";
import { can, navigate } from "../app.js";

export const meta = { id: "production", title: "Production", icon: "🍲", perm: "production:read", module: "production", order: 20 };

const listState = { product: "", q: "" };

export async function render(container, args) {
  clear(container);
  try {
    if (args && args[0] === "trace" && args[1]) await renderTrace(container, decodeURIComponent(args[1]));
    else if (args && args[0]) await renderBatch(container, args[0]);
    else await renderList(container);
  } catch (e) {
    clear(container);
    container.append(h("div", { class: "err" }, errorMessage(e)), h("a", { class: "btn", href: "#/production" }, "Back to production"));
  }
}

const isoDay = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
};

// ---- list ---------------------------------------------------------------------------------
async function renderList(container) {
  const [{ products }, summary] = await Promise.all([get("/catalog"), get("/production/summary")]);

  const cards = h("div", { class: "grid2" }, (summary.products || []).map((p) => h("div", { class: "card" },
    h("strong", null, p.name),
    h("dl", { class: "kv" },
      h("dt", null, "Made (30d)"), h("dd", null, String(p.made30d)),
      h("dt", null, "Open demand"), h("dd", null, String(p.openDemand)),
      h("dt", null, "To pack"), h("dd", null, String(p.toPack)),
      h("dt", null, "In stock"), h("dd", null, String(p.unallocatedStock)),
      h("dt", null, "Shortfall"), h("dd", null, p.shortfall > 0 ? badge(`short ${p.shortfall}`, "bad") : badge("ok", "ok"))))));
  if (!(summary.products || []).length) cards.append(h("div", { class: "empty" }, "No production activity yet"));

  const results = h("div");
  async function load() {
    try {
      const { batches } = await get("/batches" + qs({ product: listState.product, q: listState.q }));
      clear(results);
      results.append(table([
        { label: "Batch", render: (b) => h("strong", { class: "mono" }, b.batchNumber) },
        { label: "Product", render: (b) => b.productName },
        { label: "Made", class: "nowrap", render: (b) => fmtDate(b.madeOn, false) },
        { label: "Best before", class: "nowrap", render: (b) => fmtDate(b.bestBefore, false) },
        { label: "Qty", class: "right", render: (b) => String(b.quantity) },
        { label: "Allocated", class: "right", render: (b) => String(b.allocated) },
        { label: "Remaining", class: "right", render: (b) => String(b.remaining) },
        { label: "Status", render: (b) => (b.voided ? badge("void") : b.remaining <= 0 ? badge("sold out", "info") : badge("active", "ok")) },
      ], batches || [], { onRow: (b) => navigate("production/" + b.id), empty: "No batches found" }));
    } catch (e) {
      clear(results);
      results.append(h("div", { class: "err" }, errorMessage(e)));
    }
  }

  const productSel = select([["", "All products"], ...products.map((p) => [p.slug, p.name])], listState.product,
    { onchange: () => { listState.product = productSel.value; load(); } });
  const search = h("input", { type: "search", placeholder: "Batch number", value: listState.q,
    oninput: debounce(() => { listState.q = search.value.trim(); load(); }, 300) });

  const traceInput = h("input", { type: "text", placeholder: "Batch number e.g. 260101-ORG-01" });
  const goTrace = () => {
    const v = traceInput.value.trim();
    if (!v) { toast("Enter a batch number", "bad"); return; }
    navigate("production/trace/" + encodeURIComponent(v));
  };
  traceInput.addEventListener("keydown", (e) => { if (e.key === "Enter") goTrace(); });
  const traceBox = can("production:write")
    ? h("div", { class: "filters" }, traceInput, h("button", { type: "button", onclick: goTrace }, "Trace a batch")) : null;
  const newBtn = can("production:write")
    ? h("button", { type: "button", class: "primary", onclick: async () => { if (await batchDialog(products)) renderList2(container); } }, "New batch") : null;

  container.append(
    pageHead("Production", "Batches, stock and traceability", newBtn),
    traceBox,
    h("h3", null, "Summary"), cards,
    h("h3", null, "Batches"),
    h("div", { class: "filters" }, productSel, search),
    results);
  await load();
}
function renderList2(container) { return render(container, []); }

async function batchDialog(products) {
  const product = select(products.map((p) => [p.slug, p.name]), products[0]?.slug);
  const qty = h("input", { type: "number", min: 1, value: "20" });
  const madeOn = h("input", { type: "date", value: isoDay(0) });
  const bestBefore = h("input", { type: "date" });
  const notes = h("textarea", { rows: 2 });
  let touched = false;
  const suggest = () => {
    if (touched) return;
    const p = products.find((x) => x.slug === product.value);
    const days = p && p.category === "fresh-meals" ? 7 : 30;
    const base = madeOn.value ? new Date(madeOn.value + "T00:00:00Z") : new Date();
    bestBefore.value = new Date(base.getTime() + days * 86400000).toISOString().slice(0, 10);
  };
  bestBefore.addEventListener("input", () => { touched = true; });
  product.addEventListener("change", suggest);
  madeOn.addEventListener("change", suggest);
  suggest();
  const err = h("div", { class: "err" });
  return modal("New batch", h("div", null,
    field("Product", product), field("Quantity made", qty),
    h("div", { class: "row" }, field("Made on", madeOn), field("Best before", bestBefore)),
    field("Notes", notes), err), [{
    label: "Create batch", primary: true, onClick: async () => {
      err.textContent = "";
      const n = Number(qty.value);
      if (!Number.isInteger(n) || n < 1) { err.textContent = "Quantity must be a whole number of 1 or more"; return false; }
      if (!madeOn.value || !bestBefore.value) { err.textContent = "Dates are required"; return false; }
      if (bestBefore.value < madeOn.value) { err.textContent = "Best before cannot be earlier than the made-on date"; return false; }
      try {
        const b = await post("/batches", { productSlug: product.value, quantity: n, madeOn: madeOn.value, bestBefore: bestBefore.value, notes: notes.value.trim() || null });
        toast(`Created batch ${b.batchNumber}`, "ok");
        return true;
      } catch (e) {
        err.textContent = errorMessage(e);
        return false;
      }
    },
  }]);
}

// ---- batch detail ---------------------------------------------------------------------------
async function renderBatch(container, id) {
  const { batch: b, allocations } = await get("/batches/" + encodeURIComponent(id));
  const reload = () => render(container, [id]);

  const buttons = [];
  if (can("printing:use")) buttons.push(h("button", { type: "button", onclick: () => labelDialog(b) }, "Print label"));
  if (can("production:write")) {
    buttons.push(h("button", { type: "button", onclick: () => navigate("production/trace/" + encodeURIComponent(b.batchNumber)) }, "Trace"));
    if (!b.voided && !(allocations || []).length) {
      buttons.push(h("button", { type: "button", class: "danger", onclick: async () => {
        if (!(await confirmDialog("Void batch", `Void batch ${b.batchNumber}? It can no longer be packed.`, "Void batch", true))) return;
        if (await attempt(() => post(`/batches/${b.id}/void`), "Batch voided")) reload();
      } }, "Void batch"));
    }
  }

  container.append(
    h("div", { class: "small" }, h("a", { href: "#/production" }, "← All batches")),
    pageHead(b.batchNumber, b.productName, ...buttons),
    h("div", { class: "card" }, h("dl", { class: "kv" },
      h("dt", null, "Status"), h("dd", null, b.voided ? badge("void") : badge("active", "ok")),
      h("dt", null, "Made on"), h("dd", null, fmtDate(b.madeOn, false)),
      h("dt", null, "Best before"), h("dd", null, fmtDate(b.bestBefore, false)),
      h("dt", null, "Quantity"), h("dd", null, String(b.quantity)),
      h("dt", null, "Allocated"), h("dd", null, String(b.allocated)),
      h("dt", null, "Remaining"), h("dd", null, String(b.remaining)),
      h("dt", null, "Notes"), h("dd", null, b.notes || "—"))),
    h("h3", null, "Allocations"),
    table([
      { label: "Order", render: (a) => h("a", { href: "#/orders/" + a.orderId }, a.orderLabel) },
      { label: "Line", render: (a) => h("span", { class: "mono small" }, String(a.lineId).slice(0, 8)) },
      { label: "Qty", class: "right", render: (a) => String(a.qty) },
      { label: "Packed at", class: "nowrap", render: (a) => fmtDate(a.packedAt) },
    ], allocations || [], { empty: "Not packed into any order yet" }));
}

async function labelDialog(b) {
  let printers;
  try {
    printers = ((await get("/print/printers")).printers || []).filter((p) => p.active);
  } catch (e) { toast(errorMessage(e), "bad"); return false; }
  if (!printers.length) { toast("No active printers configured", "bad"); return false; }
  const def = printers.find((p) => p.isDefault) || printers[0];
  const printer = select(printers.map((p) => [p.id, `${p.name} (${p.kind})`]), def.id);
  return modal("Print label", h("div", null, h("p", { class: "muted" }, `Batch ${b.batchNumber}`), field("Printer", printer)), [{
    label: "Print", primary: true, onClick: async () => {
      const r = await attempt(() => post("/print/jobs", { kind: "batch", entityId: b.id, printerId: printer.value }));
      if (!r || r === true) return false;
      toast(`Print job ${r.status}${r.error ? ": " + r.error : ""}`, r.status === "failed" ? "bad" : "ok");
      return true;
    },
  }]);
}

// ---- trace ----------------------------------------------------------------------------------
async function renderTrace(container, batchNumber) {
  const { batch: b, orders } = await get("/traceability/batch/" + encodeURIComponent(batchNumber));
  container.append(
    h("div", { class: "small" }, h("a", { href: "#/production" }, "← All batches")),
    pageHead("Trace " + b.batchNumber, `${b.productName} · made ${fmtDate(b.madeOn, false)} · best before ${fmtDate(b.bestBefore, false)}`,
      h("a", { class: "btn", href: "#/production/" + b.id }, "Batch detail")),
    h("div", { class: "card" }, h("strong", null, "This view is audited. "),
      "Viewing customer details for a batch trace is recorded against your account. Use it only for recalls and food-safety checks."),
    table([
      { label: "Customer", render: (o) => o.customer?.name || "—" },
      { label: "Email", render: (o) => o.customer?.email || "—" },
      { label: "Phone", render: (o) => o.customer?.phone || "—" },
      { label: "Order", render: (o) => h("a", { href: "#/orders/" + o.orderId }, o.orderLabel) },
      { label: "Status", render: (o) => badge(o.orderStatus) },
      { label: "Qty", class: "right", render: (o) => String(o.qty) },
    ], orders || [], { empty: "No orders have received this batch" }));
}

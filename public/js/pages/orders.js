import { get, post, patch, del, qs } from "../api.js";
import { h, clear, field, select, table, modal, pageHead, attempt, badge, fmtDate, toast, confirmDialog, money, errorMessage, debounce } from "../ui.js";
import { can, navigate } from "../app.js";

export const meta = { id: "orders", title: "Orders", icon: "📦", perm: "orders:read", module: "orders", order: 10 };

const PAGE_SIZE = 25;
const STATUSES = [["", "All"], ["new", "New"], ["packing", "Packing"], ["ready", "Ready"], ["completed", "Completed"], ["cancelled", "Cancelled"]];
// Filters persist while the user stays on the orders page in this session.
const listState = { status: "", payment: "", fulfilment: "", q: "", offset: 0 };

export async function render(container, args) {
  clear(container);
  try {
    if (args && args[0]) await renderDetail(container, args[0]);
    else await renderList(container);
  } catch (e) {
    clear(container);
    container.append(h("div", { class: "err" }, errorMessage(e)), h("a", { class: "btn", href: "#/orders" }, "Back to orders"));
  }
}

// ---- list ---------------------------------------------------------------------------------
async function renderList(container) {
  const results = h("div");
  const pager = h("div", { class: "actions" });

  async function load() {
    try {
      const data = await get("/orders" + qs({
        status: listState.status, payment: listState.payment, fulfilment: listState.fulfilment,
        q: listState.q, limit: PAGE_SIZE, offset: listState.offset,
      }));
      clear(results);
      results.append(table([
        { label: "Order", render: (o) => h("strong", null, o.label) },
        { label: "Customer", render: (o) => o.customerName || "—" },
        { label: "Fulfilment", render: (o) => badge(o.fulfilment) },
        { label: "Payment", render: (o) => badge(o.paymentStatus) },
        { label: "Status", render: (o) => badge(o.status) },
        { label: "Items", class: "right", render: (o) => String(o.lineCount) },
        { label: "Total", class: "right nowrap", render: (o) => money(o.totalCents) },
        { label: "Created", class: "nowrap", render: (o) => fmtDate(o.createdAt) },
      ], data.orders || [], { onRow: (o) => navigate("orders/" + o.id), empty: "No orders match" }));
      clear(pager);
      const from = data.total ? data.offset + 1 : 0;
      const to = Math.min(data.offset + (data.orders || []).length, data.total);
      pager.append(
        h("span", { class: "muted small" }, `${from}–${to} of ${data.total}`),
        h("button", { type: "button", disabled: data.offset <= 0, onclick: () => { listState.offset = Math.max(0, listState.offset - PAGE_SIZE); load(); } }, "Previous"),
        h("button", { type: "button", disabled: data.offset + PAGE_SIZE >= data.total, onclick: () => { listState.offset += PAGE_SIZE; load(); } }, "Next"));
    } catch (e) {
      clear(results);
      results.append(h("div", { class: "err" }, errorMessage(e)));
    }
  }

  const chips = h("div", { class: "filters" });
  function drawChips() {
    clear(chips);
    for (const [v, label] of STATUSES) {
      chips.append(h("button", {
        type: "button", class: "small" + (listState.status === v ? " primary" : ""),
        onclick: () => { listState.status = v; listState.offset = 0; drawChips(); load(); },
      }, label));
    }
  }
  drawChips();

  const payment = select([["", "Any payment"], ["paid", "Paid"], ["unpaid", "Unpaid"], ["draft", "Draft"]], listState.payment,
    { onchange: () => { listState.payment = payment.value; listState.offset = 0; load(); } });
  const fulfilment = select([["", "Any fulfilment"], ["pickup", "Pickup"], ["delivery", "Delivery"]], listState.fulfilment,
    { onchange: () => { listState.fulfilment = fulfilment.value; listState.offset = 0; load(); } });
  const search = h("input", { type: "search", placeholder: "Order no., email, phone or name", value: listState.q,
    oninput: debounce(() => { listState.q = search.value.trim(); listState.offset = 0; load(); }, 300) });

  const syncBtn = h("button", { type: "button", onclick: async () => {
    syncBtn.disabled = true;
    const r = await attempt(() => post("/orders/sync"));
    syncBtn.disabled = false;
    if (r && r !== true) toast(`Sync complete: ${r.created} imported, ${r.updated} updated`, "ok");
    if (r) load();
  } }, "Sync from Stripe");
  const newBtn = can("orders:write")
    ? h("button", { type: "button", class: "primary", onclick: () => createOrderDialog() }, "New order") : null;
  const syncBtnShown = can("orders:write") ? syncBtn : null;

  container.append(
    pageHead("Orders", "Customer orders from the shop and manual invoices", syncBtnShown, newBtn),
    chips,
    h("div", { class: "filters" }, payment, fulfilment, search),
    results, h("div", { class: "filters" }, pager));
  await load();
}

// ---- detail -------------------------------------------------------------------------------
async function renderDetail(container, orderId) {
  const { order: o } = await get("/orders/" + encodeURIComponent(orderId));
  const reload = () => render(container, [orderId]);
  const canPack = can("orders:pack");
  const open = o.status !== "completed" && o.status !== "cancelled";

  const act = (label, fn, opts = {}) => h("button", {
    type: "button", class: opts.primary ? "primary" : opts.danger ? "danger" : "",
    onclick: async () => { if (await fn()) reload(); },
  }, label);

  async function setStatus(status) {
    const r = await attempt(() => post(`/orders/${o.id}/status`, { status }), `Order ${status}`);
    if (r && r !== true && r.unpackedLines && r.unpackedLines.length) {
      toast(`${r.unpackedLines.length} line(s) are not fully packed`, "bad");
    }
    return !!r;
  }

  const buttons = [];
  if (can("orders:write") && o.paymentStatus === "draft") {
    buttons.push(act("Finalize invoice", async () => !!(await attempt(() => post(`/orders/${o.id}/finalize`), "Invoice finalized")), { primary: true }));
  }
  if (can("orders:pay") && o.paymentStatus === "unpaid") {
    buttons.push(act("Mark as paid", async () => {
      if (!(await confirmDialog("Mark as paid", `Mark ${o.label} as paid outside Stripe? This is recorded in the audit log.`, "Mark paid"))) return false;
      return !!(await attempt(() => post(`/orders/${o.id}/mark-paid`), "Marked as paid"));
    }));
  }
  const canAdvance = can("orders:write") || canPack;
  if (canAdvance && o.status === "new") buttons.push(act("Start packing", () => setStatus("packing"), { primary: true }));
  if (canAdvance && o.status === "packing") buttons.push(act("Mark ready", () => setStatus("ready"), { primary: true }));
  if (can("orders:complete") && o.status === "ready") buttons.push(act("Complete", () => setStatus("completed"), { primary: true }));
  if (can("orders:write") && open) {
    buttons.push(act("Edit details", () => editDialog(o)));
    buttons.push(act("Cancel order", async () => {
      if (!(await confirmDialog("Cancel order", `Cancel ${o.label}? This cannot be undone.`, "Cancel order", true))) return false;
      return setStatus("cancelled");
    }, { danger: true }));
  }
  if (can("printing:use")) buttons.push(h("button", { type: "button", onclick: () => printDialog(o) }, "Print"));

  const packedLines = o.lines.filter((l) => l.packed >= l.qty).length;

  const facts = h("dl", { class: "kv" },
    h("dt", null, "Customer"), h("dd", null, o.customer?.name || "—"),
    h("dt", null, "Email"), h("dd", null, o.customer?.email || "—"),
    h("dt", null, "Phone"), h("dd", null, o.customer?.phone || "—"),
    h("dt", null, "Fulfilment"), h("dd", null, badge(o.fulfilment)),
    o.fulfilment === "delivery" ? [h("dt", null, "Address"), h("dd", { class: "msgtext" }, o.address || "—")] : null,
    h("dt", null, "Notes"), h("dd", null, o.notes || "—"),
    h("dt", null, "Created"), h("dd", null, fmtDate(o.createdAt)),
    h("dt", null, "Source"), h("dd", null, o.source || "—"),
    o.completedAt ? [h("dt", null, "Completed"), h("dd", null, fmtDate(o.completedAt))] : null);

  const subtotal = o.lines.reduce((s, l) => s + l.qty * l.unitCents, 0);
  const totals = h("dl", { class: "kv" },
    h("dt", null, "Items"), h("dd", null, money(subtotal)),
    h("dt", null, "Delivery"), h("dd", null, money(o.deliveryFeeCents || 0)),
    h("dt", null, "Total"), h("dd", null, h("strong", null, money(o.totalCents))),
    o.hostedUrl && /^https:/i.test(o.hostedUrl)
      ? [h("dt", null, "Payment link"), h("dd", null, h("a", { href: o.hostedUrl, target: "_blank", rel: "noopener noreferrer" }, "Open invoice / receipt"))]
      : null);

  const lineRows = o.lines.map((l) => {
    const optText = [l.variantName, ...Object.entries(l.options || {}).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join(" · ");
    const left = l.qty - l.packed;
    return h("tr", null,
      h("td", { class: "right" }, String(l.qty)),
      h("td", null, h("strong", null, l.name)),
      h("td", null, optText || "—"),
      h("td", { class: "right nowrap" }, money(l.unitCents)),
      h("td", null,
        (l.batches || []).map((b) => h("div", null,
          h("a", { href: "#/production/trace/" + encodeURIComponent(b.batchNumber), class: "mono" }, b.batchNumber),
          ` × ${b.qty} `,
          canPack && o.status !== "completed"
            ? h("button", { type: "button", class: "small", onclick: async () => {
              if (await attempt(() => del(`/orders/${o.id}/lines/${l.id}/pack/${b.id}`), "Packing undone")) reload();
            } }, "undo") : null)),
        h("div", { class: "small muted" }, `${l.packed} of ${l.qty} packed`)),
      h("td", null, canPack && open && left > 0 ? h("button", { type: "button", class: "small primary", onclick: async () => { if (await packDialog(o, l)) reload(); } }, "Pack") : null));
  });
  const linesTable = h("div", { class: "tablewrap" }, h("table", null,
    h("thead", null, h("tr", null, ["Qty", "Item", "Options", "Unit price", "Packed batches", ""].map((t, i) => h("th", { class: i === 0 || i === 3 ? "right" : "" }, t)))),
    h("tbody", null, lineRows.length ? lineRows : h("tr", null, h("td", { colSpan: 6, class: "empty" }, "No lines")))));

  container.append(
    h("div", { class: "small" }, h("a", { href: "#/orders" }, "← All orders")),
    pageHead(o.label, null, ...buttons),
    h("div", { class: "filters" }, badge(o.status), badge(o.paymentStatus), badge(o.fulfilment)),
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h3", null, "Customer & delivery"), facts),
      h("div", { class: "card" }, h("h3", null, "Totals"), totals)),
    h("h3", null, "Lines"),
    h("div", { class: "muted small" }, `${packedLines} of ${o.lines.length} lines packed`),
    linesTable);
}

async function editDialog(o) {
  const fulfilment = select([["pickup", "Pickup"], ["delivery", "Delivery"]], o.fulfilment);
  const address = h("textarea", { rows: 3 }, o.address || "");
  address.value = o.address || "";
  const notes = h("textarea", { rows: 3 });
  notes.value = o.notes || "";
  const addrField = field("Address", address);
  const sync = () => addrField.classList.toggle("hidden", fulfilment.value !== "delivery");
  fulfilment.addEventListener("change", sync);
  sync();
  return modal("Edit order", h("div", null, field("Fulfilment", fulfilment), addrField, field("Notes", notes)), [{
    label: "Save", primary: true, onClick: async () => {
      if (fulfilment.value === "delivery" && !address.value.trim()) { toast("A delivery address is required", "bad"); return false; }
      const body = { fulfilment: fulfilment.value, notes: notes.value.trim() || null };
      body.address = fulfilment.value === "delivery" ? address.value.trim() : null;
      return (await attempt(() => patch("/orders/" + o.id, body), "Order updated")) ? true : false;
    },
  }]);
}

async function packDialog(o, line) {
  let batches;
  try {
    const r = await get("/batches" + qs({ product: line.productSlug }));
    batches = (r.batches || []).filter((b) => !b.voided && b.remaining > 0);
  } catch (e) { toast(errorMessage(e), "bad"); return false; }
  const left = line.qty - line.packed;
  if (!batches.length) {
    toast(`No batches with stock for ${line.name}. Record a batch in Production first.`, "bad");
    return false;
  }
  const sel = select(batches.map((b) => [b.id, `${b.batchNumber} · best before ${fmtDate(b.bestBefore, false)} · ${b.remaining} left`]), batches[0].id);
  const qty = h("input", { type: "number", min: 1, value: String(Math.min(left, batches[0].remaining)) });
  sel.addEventListener("change", () => {
    const b = batches.find((x) => x.id === sel.value);
    if (b) qty.value = String(Math.min(left, b.remaining));
  });
  return modal(`Pack ${line.name}`, h("div", null,
    h("p", { class: "muted" }, `${left} still to pack on this line.`),
    field("Batch", sel), field("Quantity", qty)), [{
    label: "Pack", primary: true, onClick: async () => {
      const n = Number(qty.value);
      if (!Number.isInteger(n) || n < 1) { toast("Enter a whole quantity", "bad"); return false; }
      const r = await attempt(() => post(`/orders/${o.id}/lines/${line.id}/pack`, { batchId: sel.value, qty: n }), "Packed");
      return r ? true : false;
    },
  }]);
}

async function printDialog(o) {
  let printers;
  try {
    printers = ((await get("/print/printers")).printers || []).filter((p) => p.active);
  } catch (e) { toast(errorMessage(e), "bad"); return false; }
  if (!printers.length) { toast("No active printers configured", "bad"); return false; }
  const def = printers.find((p) => p.isDefault) || printers[0];
  const printer = select(printers.map((p) => [p.id, `${p.name} (${p.kind})`]), def.id);
  const kinds = [["order", "Order ticket"], ["delivery", "Delivery ticket"], ["pickup", "Pickup ticket"]];
  const kind = select(kinds, o.fulfilment === "delivery" ? "delivery" : "pickup");
  return modal("Print", h("div", null, field("Ticket", kind), field("Printer", printer)), [{
    label: "Print", primary: true, onClick: async () => {
      const r = await attempt(() => post("/print/jobs", { kind: kind.value, entityId: o.id, printerId: printer.value }));
      if (!r || r === true) return false;
      const p = printers.find((x) => x.id === printer.value);
      toast(`Print job ${r.status}${r.error ? ": " + r.error : ""}`, r.status === "failed" ? "bad" : "ok");
      if (p && p.kind === "virtual" && r.id) location.hash = "#/printing/jobs/" + r.id;
      return true;
    },
  }]);
}

// ---- create -------------------------------------------------------------------------------
async function createOrderDialog() {
  let products;
  try { products = (await get("/catalog")).products || []; } catch (e) { toast(errorMessage(e), "bad"); return; }
  const bySlug = new Map(products.map((p) => [p.slug, p]));

  const name = h("input", { autocomplete: "off" });
  const email = h("input", { type: "email", autocomplete: "off" });
  const phone = h("input", { type: "tel", autocomplete: "off" });
  const fulfilment = select([["pickup", "Pickup"], ["delivery", "Delivery"]], "pickup");
  const address = h("textarea", { rows: 2 });
  const addrField = field("Delivery address", address);
  addrField.classList.add("hidden");
  const notes = h("textarea", { rows: 2 });
  const err = h("div", { class: "err" });
  fulfilment.addEventListener("change", () => addrField.classList.toggle("hidden", fulfilment.value !== "delivery"));

  const rows = [];
  const linesBox = h("div");
  const totalEl = h("strong", null, money(0));

  const priceOf = (r) => {
    const p = bySlug.get(r.product.value);
    if (!p) return 0;
    const v = p.variants && p.variants.find((x) => x.id === r.variant.value);
    return v ? v.priceCents : p.priceCents;
  };
  const recompute = () => {
    const sum = rows.reduce((s, r) => s + priceOf(r) * (parseInt(r.qty.value, 10) || 0), 0);
    totalEl.textContent = money(sum);
  };
  function fillVariants(r) {
    const p = bySlug.get(r.product.value);
    clear(r.variant);
    if (p && p.variants && p.variants.length) {
      for (const v of p.variants) r.variant.append(h("option", { value: v.id }, `${v.name} (${money(v.priceCents)})`));
      r.variant.classList.remove("hidden");
    } else {
      r.variant.classList.add("hidden");
    }
  }
  function addRow() {
    const product = select(products.map((p) => [p.slug, `${p.name} (${money(p.priceCents)})`]), products[0]?.slug);
    const variant = h("select");
    const qty = h("input", { type: "number", min: 1, max: 1000, value: "1" });
    const r = { product, variant, qty };
    const removeBtn = h("button", { type: "button", class: "small danger", onclick: () => {
      rows.splice(rows.indexOf(r), 1); r.el.remove(); recompute();
    } }, "Remove");
    r.el = h("div", { class: "row" }, product, variant, qty, removeBtn);
    product.addEventListener("change", () => { fillVariants(r); recompute(); });
    variant.addEventListener("change", recompute);
    qty.addEventListener("input", recompute);
    rows.push(r);
    fillVariants(r);
    linesBox.append(r.el);
    recompute();
  }
  addRow();

  const content = h("div", null,
    h("div", { class: "row" }, field("Customer name", name), field("Email", email), field("Phone", phone)),
    h("div", { class: "row" }, field("Fulfilment", fulfilment), addrField),
    field("Notes", notes),
    h("h3", null, "Items"), linesBox,
    h("div", { class: "filters" }, h("button", { type: "button", class: "small", onclick: addRow }, "Add item")),
    h("p", { class: "muted small" }, "Estimated total (before delivery fee): ", totalEl, ". The server calculates final prices."),
    err);

  const result = await modal("New order", content, [{
    label: "Create order", primary: true, onClick: async () => {
      err.textContent = "";
      const problems = [];
      if (!name.value.trim()) problems.push("Customer name is required");
      if (!/^\S+@\S+\.\S+$/.test(email.value.trim())) problems.push("A valid email is required");
      if (phone.value.trim().length < 3) problems.push("Phone is required");
      if (fulfilment.value === "delivery" && !address.value.trim()) problems.push("Delivery address is required");
      const lines = rows.map((r) => {
        const p = bySlug.get(r.product.value);
        const line = { productSlug: r.product.value, qty: parseInt(r.qty.value, 10) };
        if (p && p.variants && p.variants.length) line.variantId = r.variant.value;
        return line;
      });
      if (!lines.length) problems.push("Add at least one item");
      if (lines.some((l) => !Number.isInteger(l.qty) || l.qty < 1)) problems.push("Quantities must be whole numbers of 1 or more");
      if (problems.length) { err.textContent = problems.join(". "); return false; }
      try {
        const r = await post("/orders", {
          customer: { name: name.value.trim(), email: email.value.trim(), phone: phone.value.trim() },
          fulfilment: fulfilment.value,
          address: fulfilment.value === "delivery" ? address.value.trim() : null,
          notes: notes.value.trim() || null,
          lines,
        });
        toast(`Created ${r.label}`, "ok");
        return r;
      } catch (e) {
        err.textContent = errorMessage(e);
        return false;
      }
    },
  }], { wide: true });
  if (result && result.orderId) navigate("orders/" + result.orderId);
}

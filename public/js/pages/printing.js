import { get, post, put, del, qs } from "../api.js";
import { h, clear, field, select, table, modal, pageHead, attempt, badge, fmtDate, toast, confirmDialog, errorMessage, download } from "../ui.js";
import { can } from "/js/app.js";
import { bleSupported, printBytes } from "../ble-printer.js";

export const meta = { id: "printing", title: "Printing", icon: "🖨", perm: "printing:use", module: "printing", order: 30 };

const KINDS = [["order", "Order ticket"], ["delivery", "Delivery ticket"], ["pickup", "Pickup ticket"], ["batch", "Batch label"]];
const kindLabel = (k) => (KINDS.find((x) => x[0] === k) || [k, k])[1];
const PRINTER_BADGE = { virtual: "info", network: "ok", ble: "warn" };

const SAMPLE_TEMPLATE = {
  widthChars: 42,
  blocks: [
    { type: "text", text: "BONNE SANTE", align: "center", bold: true, size: "double" },
    { type: "text", text: "{{number}}", align: "center", bold: true },
    { type: "line" },
    { type: "kv", left: "Customer", right: "{{customerName}}" },
    { type: "each", over: "lines", block: [{ type: "text", text: "{{label}}" }] },
    { type: "feed", lines: 3 },
    { type: "cut" },
  ],
};

const BLOCK_REFERENCE = [
  ["text", "Prints text. Optional: align (left|center|right), bold, size (normal|wide|tall|double), invert.", '{ "type": "text", "text": "Hello {{customerName}}", "align": "center", "bold": true }'],
  ["line", "A full-width rule. Optional char (one character).", '{ "type": "line", "char": "=" }'],
  ["kv", "Left text and right-aligned value on one line.", '{ "type": "kv", "left": "Total", "right": "{{total}}" }'],
  ["each", "Repeats nested blocks for every item of a list (over = variable name).", '{ "type": "each", "over": "lines", "block": [{ "type": "text", "text": "{{label}}" }] }'],
  ["qr", "A QR code.", '{ "type": "qr", "data": "{{number}}" }'],
  ["barcode", "A barcode.", '{ "type": "barcode", "data": "{{number}}" }'],
  ["feed", "Blank lines (0 to 20).", '{ "type": "feed", "lines": 3 }'],
  ["cut", "Cut the paper.", '{ "type": "cut" }'],
];

export async function render(container, args) {
  clear(container);
  try {
    if (args && args[0] === "jobs" && args[1]) await renderJob(container, args[1]);
    else await renderMain(container, args && args[0]);
  } catch (e) {
    clear(container);
    container.append(h("div", { class: "err" }, errorMessage(e)), h("a", { class: "btn", href: "#/printing" }, "Back to printing"));
  }
}

async function loadPrinters() {
  return ((await get("/print/printers")).printers) || [];
}

// ---- main (tabs) ------------------------------------------------------------------------
async function renderMain(container, initial) {
  const body = h("div");
  const tabs = [["jobs", "Jobs", jobsTab], ["templates", "Templates", templatesTab], ["printers", "Printers", printersTab]];
  const buttons = new Map();
  const bar = h("div", { class: "filters" });
  async function show(id) {
    for (const [k, b] of buttons) b.classList.toggle("primary", k === id);
    clear(body);
    const t = tabs.find((x) => x[0] === id) || tabs[0];
    try { await t[2](body); } catch (e) { clear(body); body.append(h("div", { class: "err" }, errorMessage(e))); }
  }
  for (const [id, label] of tabs) {
    const b = h("button", { type: "button", onclick: () => show(id) }, label);
    buttons.set(id, b);
    bar.append(b);
  }
  container.append(pageHead("Printing", "Print jobs, ticket templates and printers"), bar, body);
  await show(tabs.some((t) => t[0] === initial) ? initial : "jobs");
}

// ---- jobs -------------------------------------------------------------------------------
async function jobsTab(box) {
  const [{ jobs }, printers] = await Promise.all([get("/print/jobs"), loadPrinters().catch(() => [])]);
  const pname = new Map(printers.map((p) => [p.id, p.name]));
  box.append(table([
    { label: "When", class: "nowrap", render: (j) => fmtDate(j.createdAt) },
    { label: "Kind", render: (j) => kindLabel(j.kind) },
    { label: "For", render: (j) => h("span", { class: "mono small" }, (j.entityLabel || String(j.entityId || "")).slice(0, 8)) },
    { label: "Printer", render: (j) => pname.get(j.printerId) || "—" },
    { label: "Status", render: (j) => badge(j.status) },
    { label: "Error", render: (j) => j.error || "" },
  ], jobs || [], { onRow: (j) => { location.hash = "#/printing/jobs/" + j.id; }, empty: "No print jobs yet" }));
}

async function readBytes(id) {
  let res;
  try { res = await fetch(`/api/print/jobs/${encodeURIComponent(id)}/bytes`, { credentials: "same-origin" }); }
  catch { throw new Error("Cannot reach the server"); }
  if (!res.ok) throw new Error(`Could not download the job (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

async function renderJob(container, id) {
  const [job, printers] = await Promise.all([get("/print/jobs/" + encodeURIComponent(id)), loadPrinters().catch(() => [])]);
  const printer = printers.find((p) => p.id === job.printerId);
  const reload = () => render(container, ["jobs", id]);

  const buttons = [
    h("button", { type: "button", onclick: async () => {
      const r = await attempt(() => post(`/print/jobs/${job.id}/reprint`, {}));
      if (r && r !== true && r.id) { toast(`Reprint ${r.status}`, r.status === "failed" ? "bad" : "ok"); location.hash = "#/printing/jobs/" + r.id; }
    } }, "Reprint"),
    h("button", { type: "button", onclick: async () => {
      try { download(`print-${job.id.slice(0, 8)}.bin`, await readBytes(job.id)); }
      catch (e) { toast(errorMessage(e), "bad"); }
    } }, "Download ESC/POS"),
  ];
  if (printer && printer.kind === "ble" && job.status === "queued") {
    buttons.push(h("button", { type: "button", class: "primary", disabled: !bleSupported(), title: bleSupported() ? "" : "Bluetooth is not available in this browser", onclick: async () => {
      let ok = false;
      try {
        await printBytes(await readBytes(job.id));
        ok = true;
        toast("Sent to the printer", "ok");
      } catch (e) { toast(errorMessage(e), "bad"); }
      await attempt(() => post(`/print/jobs/${job.id}/ack`, { ok }));
      reload();
    } }, "Print via Bluetooth"));
  }

  container.append(
    h("div", { class: "small" }, h("a", { href: "#/printing" }, "← All print jobs")),
    pageHead(`${kindLabel(job.kind)} job`, fmtDate(job.createdAt), ...buttons),
    h("div", { class: "filters" }, badge(job.status), printer ? badge(printer.kind, PRINTER_BADGE[printer.kind]) : null,
      h("span", { class: "muted" }, printer ? printer.name : "Printer removed"),
      job.copies > 1 ? h("span", { class: "muted" }, `${job.copies} copies`) : null),
    job.error ? h("div", { class: "err" }, job.error) : null,
    printer && printer.kind === "virtual" ? h("p", { class: "muted small" }, "Virtual printer: the ticket is shown below as printed.") : null,
    h("div", { class: "ticket" }, job.text || ""));
}

// ---- templates --------------------------------------------------------------------------
async function templatesTab(box) {
  const { templates } = await get("/print/templates");
  const admin = can("printing:admin");
  const reload = () => { clear(box); return templatesTab(box); };
  if (admin) box.append(h("div", { class: "filters" }, h("button", { type: "button", class: "primary", onclick: async () => { if (await templateDialog(null)) reload(); } }, "New template")));
  box.append(table([
    { label: "Name", render: (t) => h("strong", null, t.name) },
    { label: "Kind", render: (t) => kindLabel(t.kind) },
    { label: "Default", render: (t) => (t.isDefault ? badge("default", "ok") : "") },
    { label: "Updated", class: "nowrap", render: (t) => fmtDate(t.updatedAt) },
    { label: "", render: (t) => h("span", { class: "actions" },
      h("button", { class: "small", type: "button", onclick: async () => { if (await templateDialog(t, !admin)) reload(); } }, admin ? "Edit" : "View"),
      admin ? h("button", { class: "small danger", type: "button", onclick: async () => {
        if (await confirmDialog("Delete template", `Delete "${t.name}"?`, "Delete", true)) {
          if (await attempt(() => del("/print/templates/" + t.id), "Template deleted")) reload();
        }
      } }, "Delete") : null) },
  ], templates || [], { empty: "No templates" }));
}

async function sampleOptions(kind) {
  if (kind === "batch") {
    const { batches } = await get("/batches");
    return (batches || []).slice(0, 20).map((b) => [b.id, `${b.batchNumber}${b.productName ? " · " + b.productName : ""}`]);
  }
  const { orders } = await get("/orders" + qs({ limit: 10 }));
  return (orders || []).map((o) => [o.id, `${o.label}${o.customerName ? " · " + o.customerName : ""}`]);
}

async function templateDialog(existing, readOnly = false) {
  const name = h("input", { value: existing?.name || "" });
  const kind = select(KINDS, existing?.kind || "order");
  const isDefault = h("input", { type: "checkbox", checked: !!existing?.isDefault });
  const json = h("textarea", { rows: 16, class: "mono" });
  json.value = JSON.stringify(existing?.body || SAMPLE_TEMPLATE, null, 2);
  if (readOnly) { name.disabled = true; kind.disabled = true; isDefault.disabled = true; json.readOnly = true; }
  const sample = h("select");
  const out = h("div", { class: "ticket" }, "Press Preview to render the template.");
  const err = h("div", { class: "err" });

  async function loadSamples() {
    clear(sample);
    try {
      const opts = await sampleOptions(kind.value);
      if (!opts.length) sample.append(h("option", { value: "" }, "No sample data available"));
      for (const [v, l] of opts) sample.append(h("option", { value: v }, l));
    } catch (e) { sample.append(h("option", { value: "" }, "Could not load samples")); }
  }
  kind.addEventListener("change", loadSamples);
  loadSamples();

  function parse() {
    try { return JSON.parse(json.value); }
    catch (e) { err.textContent = "Template JSON is invalid: " + e.message; return null; }
  }
  const previewBtn = h("button", { type: "button", onclick: async () => {
    err.textContent = "";
    const body = parse();
    if (!body) return;
    if (!sample.value) { err.textContent = "Choose a sample to preview with"; return; }
    try {
      const r = await post("/print/preview", { template: body, kind: kind.value, entityId: sample.value });
      out.textContent = r.text || "";
    } catch (e) { err.textContent = errorMessage(e); }
  } }, "Preview");

  const ref = h("details", null, h("summary", null, "Block reference"),
    h("p", { class: "small muted" }, "A template is { widthChars (20–64), blocks: [...] }. Use {{variable}} placeholders; unknown ones print as empty."),
    ...BLOCK_REFERENCE.map(([t, d, ex]) => h("div", null, h("strong", null, t), " – ", d, h("div", { class: "mono small" }, ex))));

  const content = h("div", null,
    h("div", { class: "row" }, field("Name", name), field("Kind", kind)),
    h("label", { class: "field" }, h("span", null, "Use as default for this kind"), isDefault),
    field("Template (JSON)", json),
    ref,
    h("div", { class: "filters" }, field("Preview with", sample), previewBtn),
    out, err);

  return modal(existing ? (readOnly ? "Template" : "Edit template") : "New template", content, readOnly ? [] : [{
    label: "Save", primary: true, onClick: async () => {
      err.textContent = "";
      if (!name.value.trim()) { err.textContent = "Name is required"; return false; }
      const body = parse();
      if (!body) return false;
      const payload = { name: name.value.trim(), kind: kind.value, body, isDefault: isDefault.checked };
      try {
        if (existing) await put("/print/templates/" + existing.id, payload);
        else await post("/print/templates", payload);
        toast("Template saved", "ok");
        return true;
      } catch (e) { err.textContent = errorMessage(e); return false; }
    },
  }], { wide: true, cancelLabel: readOnly ? "Close" : "Cancel" });
}

// ---- printers ---------------------------------------------------------------------------
async function printersTab(box) {
  const printers = await loadPrinters();
  const admin = can("printing:admin");
  const reload = () => { clear(box); return printersTab(box); };
  if (admin) box.append(h("div", { class: "filters" }, h("button", { type: "button", class: "primary", onclick: async () => { if (await printerDialog(null)) reload(); } }, "Add printer")));
  box.append(table([
    { label: "Name", render: (p) => h("strong", null, p.name) },
    { label: "Kind", render: (p) => badge(p.kind, PRINTER_BADGE[p.kind]) },
    { label: "Address", render: (p) => (p.kind === "network" ? `${p.host}:${p.port ?? 9100}` : "—") },
    { label: "Default", render: (p) => (p.isDefault ? badge("default", "ok") : "") },
    { label: "Active", render: (p) => badge(p.active ? "active" : "inactive", p.active ? "ok" : "bad") },
    { label: "", render: (p) => admin ? h("span", { class: "actions" },
      h("button", { class: "small", type: "button", onclick: async () => { if (await printerDialog(p)) reload(); } }, "Edit"),
      h("button", { class: "small danger", type: "button", onclick: async () => {
        if (await confirmDialog("Delete printer", `Delete "${p.name}"?`, "Delete", true)) {
          if (await attempt(() => del("/print/printers/" + p.id), "Printer deleted")) reload();
        }
      } }, "Delete")) : null },
  ], printers, { empty: "No printers configured" }));
  box.append(h("p", { class: "muted small" },
    "Bluetooth printing needs a Bluetooth-capable browser (Chrome or Edge on Android or desktop) and does not work in iOS Safari; for iPhones use a Wi-Fi printer or the native app shell. ",
    bleSupported() ? "This browser supports Bluetooth." : "This browser does not support Bluetooth."));
}

async function printerDialog(existing) {
  const name = h("input", { value: existing?.name || "" });
  const kind = select([["virtual", "Virtual (on-screen)"], ["network", "Network (Wi-Fi/LAN)"], ["ble", "Bluetooth (BLE)"]], existing?.kind || "virtual");
  const host = h("input", { value: existing?.host || "", placeholder: "192.168.1.50", autocomplete: "off" });
  const port = h("input", { type: "number", min: 1, max: 65535, value: String(existing?.port ?? 9100) });
  const active = h("input", { type: "checkbox", checked: existing ? !!existing.active : true });
  const isDefault = h("input", { type: "checkbox", checked: !!existing?.isDefault });
  const net = h("div", { class: "row" }, field("Host", host), field("Port", port));
  const err = h("div", { class: "err" });
  const sync = () => net.classList.toggle("hidden", kind.value !== "network");
  kind.addEventListener("change", sync);
  sync();
  return modal(existing ? "Edit printer" : "Add printer", h("div", null,
    field("Name", name), field("Kind", kind), net,
    h("label", { class: "field" }, h("span", null, "Active"), active),
    h("label", { class: "field" }, h("span", null, "Default printer"), isDefault), err), [{
    label: "Save", primary: true, onClick: async () => {
      err.textContent = "";
      if (!name.value.trim()) { err.textContent = "Name is required"; return false; }
      const body = { name: name.value.trim(), kind: kind.value, active: active.checked, isDefault: isDefault.checked };
      if (kind.value === "network") {
        if (!host.value.trim()) { err.textContent = "Host is required for network printers"; return false; }
        body.host = host.value.trim();
        body.port = parseInt(port.value, 10) || 9100;
      }
      try {
        if (existing) await put("/print/printers/" + existing.id, body);
        else await post("/print/printers", body);
        toast("Printer saved", "ok");
        return true;
      } catch (e) { err.textContent = errorMessage(e); return false; }
    },
  }]);
}

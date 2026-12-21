// Tiny DOM helpers. All text goes in via text nodes, so nothing here can inject HTML.

// Node.append() turns a literal null/undefined/false child into the text "null"/"undefined"/"false".
// Pages freely write `cond ? node : null`, so make append() skip those, as h() already does.
const nativeAppend = Element.prototype.append;
Element.prototype.append = function (...nodes) {
  return nativeAppend.apply(this, nodes.filter((n) => n !== null && n !== undefined && n !== false));
};
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "disabled" || k === "selected" || k === "href" || k === "type" || k === "placeholder" || k === "title" || k === "id" || k === "name" || k === "min" || k === "max" || k === "rows" || k === "colSpan" || k === "download") el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

export function money(cents) {
  return (cents < 0 ? "-" : "") + "$" + (Math.abs(cents) / 100).toFixed(2);
}

export function fmtDate(iso, withTime = true) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return withTime
    ? d.toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}

const BADGE = {
  new: "info", packing: "warn", ready: "ok", completed: "ok", cancelled: "bad",
  paid: "ok", unpaid: "warn", draft: "info", void: "bad",
  pickup: "info", delivery: "warn",
  queued: "warn", sent: "ok", printed: "ok", failed: "bad",
};
export function badge(text, kind) {
  return h("span", { class: "badge " + (kind || BADGE[text] || "") }, text);
}

export function toast(message, kind) {
  const box = document.getElementById("toasts");
  const t = h("div", { class: "toast " + (kind || "") }, message);
  box.append(t);
  setTimeout(() => t.remove(), kind === "bad" ? 6000 : 3500);
}

export function errorMessage(e) {
  if (e && e.issues && e.issues.length) return e.issues.map((i) => (i.path ? i.path + ": " : "") + i.message).join("; ");
  return (e && e.message) || "Something went wrong";
}

/** Runs fn, shows a toast on failure. Returns undefined on failure. */
export async function attempt(fn, okMessage) {
  try {
    const r = await fn();
    if (okMessage) toast(okMessage, "ok");
    return r === undefined ? true : r;
  } catch (e) {
    toast(errorMessage(e), "bad");
    return undefined;
  }
}

export function field(label, input, hint) {
  return h("label", { class: "field" }, h("span", null, label), input, hint ? h("span", { class: "small muted" }, hint) : null);
}

export function select(options, value, attrs) {
  const s = h("select", attrs);
  for (const o of options) {
    const [v, label] = Array.isArray(o) ? o : [o, o];
    s.append(h("option", { value: v, selected: v === value }, label));
  }
  s.value = value ?? (options[0] && (Array.isArray(options[0]) ? options[0][0] : options[0]));
  return s;
}

export function table(columns, rows, opts = {}) {
  const head = h("tr", null, columns.map((c) => h("th", { class: c.class }, c.label)));
  const body = rows.map((r) => {
    const tr = h("tr", { class: opts.onRow ? "clickable" : "", onclick: opts.onRow ? () => opts.onRow(r) : null },
      columns.map((c) => h("td", { class: c.class }, c.render ? c.render(r) : r[c.key])));
    return tr;
  });
  if (!rows.length) body.push(h("tr", null, h("td", { colSpan: columns.length, class: "empty" }, opts.empty || "Nothing here yet")));
  return h("div", { class: "tablewrap" }, h("table", null, h("thead", null, head), h("tbody", null, body)));
}

/** Modal dialog. content: Node. actions: [{label, primary, danger, onClick(close) -> may return false to stay open}] */
export function modal(title, content, actions = [], opts = {}) {
  return new Promise((resolve) => {
    const close = (v) => { overlay.remove(); document.removeEventListener("keydown", onKey); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") close(undefined); };
    const foot = h("div", { class: "foot" }, [
      h("button", { type: "button", onclick: () => close(undefined) }, opts.cancelLabel || "Cancel"),
      ...actions.map((a) => h("button", {
        type: "button", class: a.primary ? "primary" : a.danger ? "danger" : "",
        onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            const r = await a.onClick(close);
            if (r !== false) close(r === undefined ? true : r);
          } finally { ev.target.disabled = false; }
        },
      }, a.label)),
    ]);
    const box = h("div", { class: "modal" + (opts.wide ? " wide" : ""), role: "dialog", "aria-modal": "true" }, h("h2", null, title), content, foot);
    const overlay = h("div", { class: "overlay", onclick: (e) => { if (e.target === overlay) close(undefined); } }, box);
    document.addEventListener("keydown", onKey);
    document.body.append(overlay);
    const first = box.querySelector("input,select,textarea");
    if (first) first.focus();
  });
}

export async function confirmDialog(title, message, confirmLabel = "Confirm", danger = false) {
  const r = await modal(title, h("p", null, message), [{ label: confirmLabel, primary: !danger, danger, onClick: () => true }]);
  return r === true;
}

export function pageHead(title, subtitle, ...actions) {
  return h("div", { class: "pagehead" },
    h("div", null, h("h1", null, title), subtitle ? h("div", { class: "muted" }, subtitle) : null),
    h("div", { class: "actions" }, actions));
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Downloads text or bytes without inline handlers (works under CSP). */
export function download(filename, data, type = "application/octet-stream") {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

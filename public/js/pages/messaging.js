import { get, post, del, qs } from "../api.js";
import { h, clear, field, select, modal, pageHead, attempt, badge, fmtDate, toast, errorMessage, money, debounce } from "../ui.js";
import { can } from "/js/app.js";

export const meta = { id: "messaging", title: "Messages", icon: "💬", perm: "messaging:use", module: "messaging", order: 40 };

const POLL_MS = 15000;
let generation = 0; // bumped on every render so older pollers stop
let devHidden = false;

export async function render(container, args) {
  clear(container);
  const gen = ++generation;
  const activeId = args && args[0] ? args[0] : null;

  const list = h("div", { class: "convlist" });
  const threadBox = h("div", { class: "thread" });
  const devBtn = devHidden ? null : h("button", { type: "button", class: "small", title: "Dev only", onclick: () => simulateInbound(devBtn) }, "Simulate inbound message (dev)");
  container.append(
    pageHead("Messages", "Messenger conversations", devBtn),
    h("div", { class: "chat" }, list, threadBox));

  const isLive = () => gen === generation && container.isConnected;

  async function loadList() {
    try {
      const { conversations } = await get("/conversations");
      if (!isLive()) return;
      clear(list);
      if (!conversations || !conversations.length) {
        list.append(h("div", { class: "empty" }, "No conversations yet. Messages from Messenger will appear here."));
        return;
      }
      for (const c of conversations) list.append(convItem(c, c.id === activeId));
    } catch (e) {
      if (!isLive()) return;
      clear(list);
      list.append(h("div", { class: "err" }, errorMessage(e)));
    }
  }

  const thread = activeId ? makeThread(threadBox, activeId, loadList, isLive) : null;
  if (!thread) threadBox.append(h("div", { class: "empty" }, "Select a conversation"));
  await Promise.all([loadList(), thread ? thread.load(true) : null]);

  const timer = setInterval(() => {
    if (!isLive() || document.hidden) { if (!isLive()) clearInterval(timer); return; }
    loadList();
    if (thread) thread.load(false);
  }, POLL_MS);
}

function convItem(c, active) {
  const open = c.window && c.window.open;
  const snippet = c.lastMessage ? ((c.lastMessage.direction === "out" ? "You: " : "") + (c.lastMessage.snippet ?? "[attachment]")) : "";
  return h("div", { class: "convitem" + (active ? " active" : ""), onclick: () => { location.hash = "#/messaging/" + c.id; } },
    h("div", { class: "filters" },
      h("strong", null, c.displayName || "Unknown customer"),
      c.unread ? badge(String(c.unread), "info") : null,
      badge(open ? "open" : "closed", open ? "ok" : "")),
    c.customerName ? h("div", { class: "small" }, "👤 " + c.customerName) : null,
    snippet ? h("div", { class: "small muted" }, snippet) : null,
    c.lastMessageAt ? h("div", { class: "small muted" }, fmtDate(c.lastMessageAt)) : null);
}

// ---- thread ---------------------------------------------------------------------------------
function makeThread(box, id, reloadList, isLive) {
  let conv = null;
  let lastKey = "";
  const header = h("div", { class: "pagehead" });
  const banner = h("div", { class: "small" });
  const messages = h("div", { class: "messages" });
  const input = h("input", { type: "text", maxlength: 2000, placeholder: "Type a message", autocomplete: "off" });
  const sendBtn = h("button", { type: "submit", class: "primary" }, "Send");
  const composer = h("form", { class: "composer", onsubmit: async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || !conv || !conv.window.open) return;
    sendBtn.disabled = true;
    const r = await attempt(() => post(`/conversations/${id}/messages`, { text }));
    sendBtn.disabled = !conv.window.open;
    if (r) { input.value = ""; await load(true); reloadList(); }
    else await load(false); // window may have closed (409)
  } }, input, sendBtn);
  box.append(header, banner, messages, composer);

  function drawHeader() {
    clear(header);
    const left = h("div", null, h("h2", null, conv.displayName || "Unknown customer"),
      conv.customerId
        ? h("div", { class: "muted small" }, "Customer: ", h("strong", null, conv.customerName || "(unnamed)"), " ")
        : h("div", { class: "muted small" }, "Not linked to a customer"));
    const acts = h("div", { class: "actions" },
      h("button", { type: "button", class: "small", onclick: async () => { if (await linkDialog(conv)) { await load(true); reloadList(); } } }, conv.customerId ? "Change customer" : "Link customer"));
    if (conv.customerId) {
      acts.append(h("button", { type: "button", class: "small", onclick: async () => {
        if (await attempt(() => del(`/conversations/${id}/link-customer`), "Customer unlinked")) { await load(true); reloadList(); }
      } }, "Unlink"));
    }
    if (can("orders:write")) {
      acts.append(
        h("button", { type: "button", class: "small primary", onclick: async () => { if (await createOrderDialog(conv)) { await load(true); reloadList(); } } }, "Create order from chat"),
        h("button", { type: "button", class: "small", onclick: async () => { await sendInvoiceDialog(conv); await load(false); } }, "Send invoice"));
    }
    header.append(left, acts);
  }

  function drawBanner() {
    const w = conv.window || {};
    banner.className = "small " + (w.open ? "muted" : "err");
    banner.textContent = w.open
      ? `Reply window open until ${fmtDate(w.closesAt)}`
      : "Reply window closed: you can no longer send free-form messages; the customer must message first";
    input.disabled = !w.open;
    sendBtn.disabled = !w.open;
  }

  function drawMessages(list) {
    clear(messages);
    if (!list.length) messages.append(h("div", { class: "empty" }, "No messages yet"));
    for (const m of list) {
      messages.append(h("div", { class: "msg" + (m.direction === "out" ? " out" : "") },
        m.text ?? "[attachment]",
        (m.buttons || []).map((b) => h("div", { class: "small" }, `[${b.title}]`)),
        h("div", { class: "small" }, fmtDate(m.createdAt))));
    }
    messages.scrollTop = messages.scrollHeight;
  }

  async function load(force) {
    try {
      const data = await get("/conversations/" + encodeURIComponent(id));
      if (!isLive()) return;
      conv = data.conversation;
      drawHeader();
      drawBanner();
      const key = (data.messages || []).length + ":" + ((data.messages || []).at(-1)?.id || "");
      if (force || key !== lastKey) { lastKey = key; drawMessages(data.messages || []); }
    } catch (e) {
      if (!isLive()) return;
      if (!conv) { clear(box); box.append(h("div", { class: "err" }, errorMessage(e))); }
      else toast(errorMessage(e), "bad");
    }
  }
  return { load };
}

// ---- link customer ---------------------------------------------------------------------------
async function linkDialog(conv) {
  const state = { linked: false };
  // The modal helper only exposes close() to action buttons, so a successful link closes it with a synthetic Escape.
  const closeModal = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  const choose = async (c) => {
    if (await attempt(() => post(`/conversations/${conv.id}/link-customer`, { customerId: c.id }), "Customer linked")) {
      state.linked = true;
      closeModal();
    }
  };
  const item = (c) => h("div", { class: "convitem", onclick: () => choose(c) },
    h("strong", null, c.name || "(unnamed)"),
    c.email ? h("div", { class: "small muted" }, c.email) : null,
    c.phone ? h("div", { class: "small muted" }, c.phone) : null);

  const suggested = h("div");
  const results = h("div");
  const search = h("input", { type: "search", placeholder: "Search customers by name, email or phone" });
  search.addEventListener("input", debounce(async () => {
    const q = search.value.trim();
    clear(results);
    if (!q) return;
    try {
      const { customers } = await get("/customers" + qs({ q, limit: 10 }));
      if (!customers || !customers.length) results.append(h("div", { class: "muted small" }, "No customers match"));
      else for (const c of customers) results.append(item(c));
    } catch (e) { results.append(h("div", { class: "err" }, errorMessage(e))); }
  }, 300));

  get(`/conversations/${conv.id}/suggest-customers`).then(({ customers }) => {
    if (!customers || !customers.length) suggested.append(h("div", { class: "muted small" }, "No suggestions"));
    else for (const c of customers) suggested.append(item(c));
  }).catch((e) => suggested.append(h("div", { class: "err" }, errorMessage(e))));

  await modal("Link customer", h("div", null, h("h3", null, "Suggested"), suggested, h("h3", null, "Search"), search, results), []);
  return state.linked;
}

// ---- create order ----------------------------------------------------------------------------
async function createOrderDialog(conv) {
  let products;
  let known = null;
  try {
    products = (await get("/catalog")).products || [];
    if (conv.customerId) known = (await get("/customers/" + encodeURIComponent(conv.customerId))).customer;
  } catch (e) { toast(errorMessage(e), "bad"); return false; }
  const bySlug = new Map(products.map((p) => [p.slug, p]));

  const name = h("input", { autocomplete: "off", value: known?.name || "" });
  const email = h("input", { type: "email", autocomplete: "off", value: known?.email || "" });
  const phone = h("input", { type: "tel", autocomplete: "off", value: known?.phone || "" });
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
  const recompute = () => { totalEl.textContent = money(rows.reduce((s, r) => s + priceOf(r) * (parseInt(r.qty.value, 10) || 0), 0)); };
  function fillVariants(r) {
    const p = bySlug.get(r.product.value);
    clear(r.variant);
    if (p && p.variants && p.variants.length) {
      for (const v of p.variants) r.variant.append(h("option", { value: v.id }, `${v.name} (${money(v.priceCents)})`));
      r.variant.classList.remove("hidden");
    } else r.variant.classList.add("hidden");
  }
  function addRow() {
    if (!products.length) return;
    const product = select(products.map((p) => [p.slug, `${p.name} (${money(p.priceCents)})`]), products[0].slug);
    const variant = h("select");
    const qty = h("input", { type: "number", min: 1, max: 500, value: "1" });
    const r = { product, variant, qty };
    r.el = h("div", { class: "row" }, product, variant, qty, h("button", { type: "button", class: "small danger", onclick: () => { rows.splice(rows.indexOf(r), 1); r.el.remove(); recompute(); } }, "Remove"));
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

  const result = await modal("Create order from chat", content, [{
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
        return await post(`/conversations/${conv.id}/create-order`, {
          customer: { name: name.value.trim(), email: email.value.trim(), phone: phone.value.trim() },
          fulfilment: fulfilment.value,
          address: fulfilment.value === "delivery" ? address.value.trim() : null,
          notes: notes.value.trim() || null,
          lines,
        });
      } catch (e) { err.textContent = errorMessage(e); return false; }
    },
  }], { wide: true });
  if (!result || result === true || !result.orderId) return false;
  await orderCreatedDialog(conv, result);
  return true;
}

async function orderCreatedDialog(conv, created) {
  const label = created.number ? `BS-${created.number}` : "the new order";
  await modal("Order created", h("div", null,
    h("p", null, `Created ${label}. `, h("a", { href: "#/orders/" + created.orderId }, "Open order")),
    h("p", { class: "muted small" }, conv.window && conv.window.open
      ? "Send the customer an invoice link in this chat now?"
      : "The reply window is closed, so an invoice cannot be sent in this chat yet.")),
  [{ label: "Send invoice link", primary: true, onClick: async () => {
    const r = await attempt(() => post(`/conversations/${conv.id}/send-invoice`, { orderId: created.orderId }), "Invoice sent");
    return r ? true : false;
  } }], { cancelLabel: "Not now" });
}

// ---- send invoice for an existing order -------------------------------------------------------
async function sendInvoiceDialog(conv) {
  if (!conv.customerId) { toast("Link a customer first", "bad"); return false; }
  let orders;
  try { orders = ((await get("/customers/" + encodeURIComponent(conv.customerId))).orders || []).filter((o) => o.paymentStatus === "draft" || o.paymentStatus === "unpaid"); }
  catch (e) { toast(errorMessage(e), "bad"); return false; }
  if (!orders.length) { toast("This customer has no orders awaiting payment", "bad"); return false; }
  const sel = select(orders.map((o) => [o.id, `${o.label} · ${money(o.totalCents)} · ${o.paymentStatus} · ${fmtDate(o.createdAt)}`]), orders[0].id);
  return modal("Send invoice", h("div", null,
    field("Order", sel),
    conv.window && conv.window.open ? null : h("div", { class: "err" }, "The reply window is closed; the server will refuse to send.")),
  [{ label: "Send invoice link", primary: true, onClick: async () => ((await attempt(() => post(`/conversations/${conv.id}/send-invoice`, { orderId: sel.value }), "Invoice sent")) ? true : false) }]);
}

// ---- dev helper -------------------------------------------------------------------------------
async function simulateInbound(btn) {
  const psid = h("input", { value: "dev-psid-1" });
  const text = h("input", { value: "Hi, can I order some meals?" });
  const ok = await modal("Simulate inbound message (dev)", h("div", null, field("Sender PSID", psid), field("Message", text)), [{
    label: "Send", primary: true, onClick: async () => {
      try {
        await post("/dev/messenger/inbound", { psid: psid.value.trim(), text: text.value });
        toast("Inbound message simulated", "ok");
        return true;
      } catch (e) {
        if (e.status === 404) {
          devHidden = true;
          if (btn) btn.classList.add("hidden");
          toast("Not available in this environment", "bad");
          return true;
        }
        toast(errorMessage(e), "bad");
        return false;
      }
    },
  }]);
  if (ok && !devHidden) window.dispatchEvent(new HashChangeEvent("hashchange"));
}

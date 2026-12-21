import { get, post, onUnauthorized } from "./api.js";
import { h, clear, toast, errorMessage, field } from "./ui.js";

// Pages register themselves: export const meta = { id, title, icon, perm, module, order }; export async function render(container, args)
const PAGE_IDS = ["orders", "production", "printing", "messaging", "admin"];
const pages = new Map();
const state = { me: null };
const root = document.getElementById("app");

async function loadPages() {
  for (const id of PAGE_IDS) {
    try {
      const mod = await import(`/js/pages/${id}.js`);
      pages.set(id, mod);
    } catch (e) {
      console.warn(`page ${id} unavailable`);
    }
  }
}

export function currentUser() { return state.me; }
export function can(perm) {
  const pats = state.me?.permissions || [];
  return pats.some((p) => p === "*" || p === perm || (p.endsWith(":*") && perm.startsWith(p.slice(0, -1))));
}
export function navigate(path) { location.hash = "#/" + path.replace(/^\/+/, ""); }

// ---- login --------------------------------------------------------------------------
function renderLogin(message) {
  clear(root);
  const email = h("input", { type: "email", name: "email", autocomplete: "username", required: true });
  const password = h("input", { type: "password", name: "password", autocomplete: "current-password", required: true });
  const totp = h("input", { type: "text", name: "totp", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "123456", maxlength: "6" });
  const totpField = h("div", { class: "hidden" }, field("Authentication code", totp));
  const err = h("div", { class: "err" }, message || "");
  const form = h("form", {
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = "";
      try {
        await post("/auth/login", { email: email.value, password: password.value, totp: totp.value || undefined });
        password.value = "";
        await start();
      } catch (ex) {
        if (ex.code === "totp_required") {
          totpField.classList.remove("hidden");
          totp.focus();
          err.textContent = "Enter the 6-digit code from your authenticator app.";
        } else {
          err.textContent = errorMessage(ex);
        }
      }
    },
  },
    field("Email", email), field("Password", password), totpField, err,
    h("button", { class: "primary", type: "submit" }, "Log in"));
  root.append(h("div", { class: "login" }, h("h1", null, "Bonne Santé"), h("p", { class: "muted" }, "Back office"), h("div", { class: "card" }, form)));
  email.focus();
}

// ---- shell ----------------------------------------------------------------------------
function visiblePages() {
  const mods = new Set(state.me.modules);
  return [...pages.values()]
    .filter((p) => p.meta && (p.meta.module === "core" || mods.has(p.meta.module)) && can(p.meta.perm))
    .sort((a, b) => (a.meta.order ?? 50) - (b.meta.order ?? 50));
}

function renderShell() {
  clear(root);
  const nav = h("nav", { class: "nav", id: "nav" }, h("div", { class: "brand" }, "Bonne Santé"));
  const main = h("main", { class: "main", id: "main" });
  const menu = h("button", { type: "button", onclick: () => nav.classList.toggle("open"), "aria-label": "Menu" }, "☰");
  root.append(h("div", { class: "shell" }, nav, h("div", null, h("div", { class: "topbar" }, menu, h("strong", null, "Bonne Santé")), main)));
  const links = new Map();
  for (const p of visiblePages()) {
    const a = h("a", { class: "navlink", href: "#/" + p.meta.id, onclick: () => nav.classList.remove("open") }, h("span", null, p.meta.icon || "•"), p.meta.title);
    links.set(p.meta.id, a);
    nav.append(a);
  }
  nav.append(h("div", { class: "spacer" }));
  nav.append(h("div", { class: "who" }, state.me.user.name, h("br"), h("span", { class: "small" }, state.me.user.role)));
  nav.append(h("a", { class: "navlink", href: "#/account" }, h("span", null, "⚙"), "My account"));
  nav.append(h("a", { class: "navlink", href: "#/logout", onclick: async (e) => { e.preventDefault(); try { await post("/auth/logout"); } catch { /* already out */ } renderLogin(); } }, h("span", null, "⏻"), "Log out"));

  async function route() {
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    const id = parts[0] || visiblePages()[0]?.meta.id || "account";
    for (const [k, a] of links) a.classList.toggle("active", k === id);
    clear(main);
    try {
      if (id === "account") {
        const acct = await import("/js/pages/account.js");
        await acct.render(main, parts.slice(1));
      } else {
        const p = pages.get(id);
        if (!p || !visiblePages().includes(p)) { main.append(h("div", { class: "empty" }, "Page not found or not allowed.")); return; }
        await p.render(main, parts.slice(1));
      }
    } catch (e) {
      main.append(h("div", { class: "err" }, errorMessage(e)));
    }
  }
  window.onhashchange = route;
  route();
}

function renderTotpEnrolment() {
  import("/js/pages/account.js").then((acct) => {
    clear(root);
    const box = h("div", { class: "login" });
    root.append(box);
    box.append(h("h1", null, "Set up two-factor authentication"), h("p", { class: "muted" }, "Your role requires an authenticator app before you can continue."));
    const holder = h("div");
    box.append(holder);
    acct.renderTotpSetup(holder, async () => { await start(); });
  });
}

async function start() {
  try {
    state.me = await get("/auth/me");
  } catch (e) {
    if (e.status === 401) return renderLogin();
    root.textContent = errorMessage(e);
    return;
  }
  if (state.me.restricted) return renderTotpEnrolment();
  if (!pages.size) await loadPages();
  renderShell();
}

onUnauthorized(() => { if (state.me) { state.me = null; toast("Your session ended. Please log in again.", "bad"); renderLogin(); } });
start();

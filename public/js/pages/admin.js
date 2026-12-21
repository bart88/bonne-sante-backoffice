import { get, post, patch, qs } from "../api.js";
import { h, clear, field, select, table, modal, pageHead, attempt, badge, fmtDate, toast, confirmDialog } from "../ui.js";
import { can } from "../app.js";

export const meta = { id: "admin", title: "Admin", icon: "🛡", perm: "users:read", module: "core", order: 90 };

const ROLES = ["owner", "manager", "staff", "packer"];

async function userDialog(existing) {
  const name = h("input", { value: existing?.name || "" });
  const email = h("input", { type: "email", value: existing?.email || "", disabled: !!existing });
  const role = select(ROLES, existing?.role || "staff");
  const pw = h("input", { type: "password", autocomplete: "new-password" });
  return modal(existing ? "Edit user" : "New user",
    h("div", null, field("Name", name), field("Email", email), field("Role", role),
      field(existing ? "Reset password (optional)" : "Password", pw, "At least 12 characters")),
    [{ label: "Save", primary: true, onClick: async () => {
      let ok;
      if (existing) {
        const patchBody = { name: name.value, role: role.value };
        if (pw.value) patchBody.password = pw.value;
        ok = await attempt(() => patch(`/users/${existing.id}`, patchBody), "User updated");
      } else {
        ok = await attempt(() => post("/users", { email: email.value, name: name.value, role: role.value, password: pw.value }), "User created");
      }
      return ok ? true : false;
    } }]);
}

async function usersTab(box) {
  clear(box);
  const { users } = await get("/users");
  const admin = can("users:admin");
  box.append(
    admin ? h("div", { class: "filters" }, h("button", { class: "primary", type: "button", onclick: async () => { if (await userDialog()) usersTab(box); } }, "Add user")) : null,
    table([
      { label: "Name", key: "name" }, { label: "Email", key: "email" },
      { label: "Role", render: (u) => badge(u.role, "info") },
      { label: "2FA", render: (u) => badge(u.totpEnabled ? "on" : "off", u.totpEnabled ? "ok" : "warn") },
      { label: "Status", render: (u) => badge(u.active ? "active" : "disabled", u.active ? "ok" : "bad") },
      { label: "Last login", render: (u) => fmtDate(u.lastLoginAt) },
      { label: "", render: (u) => admin ? h("span", { class: "actions" },
        h("button", { class: "small", type: "button", onclick: async () => { if (await userDialog(u)) usersTab(box); } }, "Edit"),
        h("button", { class: "small", type: "button", onclick: async () => {
          if (await attempt(() => patch(`/users/${u.id}`, { active: !u.active }), u.active ? "User disabled" : "User enabled")) usersTab(box);
        } }, u.active ? "Disable" : "Enable"),
        u.totpEnabled ? h("button", { class: "small", type: "button", onclick: async () => {
          if (await confirmDialog("Reset two-factor", `Remove two-factor for ${u.name}? They will be signed out.`, "Reset", true)) {
            if (await attempt(() => post(`/users/${u.id}/reset-totp`), "Two-factor reset")) usersTab(box);
          }
        } }, "Reset 2FA") : null) : null },
    ], users));
}

async function auditTab(box) {
  clear(box);
  const entity = h("input", { type: "search", placeholder: "Filter by entity (order, user…)" });
  const list = h("div");
  const status = h("span", { class: "muted small" });
  async function load() {
    clear(list);
    const { entries } = await get("/audit" + qs({ entity: entity.value.trim(), limit: 100 }));
    list.append(table([
      { label: "When", render: (e) => fmtDate(e.ts), class: "nowrap" },
      { label: "Action", key: "action" },
      { label: "Entity", render: (e) => (e.entity ? `${e.entity} ${String(e.entity_id || "").slice(0, 8)}` : "") },
      { label: "Detail", render: (e) => h("span", { class: "mono small" }, e.detail || "") },
    ], entries, { empty: "No audit entries" }));
  }
  box.append(
    h("div", { class: "filters" }, entity,
      h("button", { type: "button", onclick: load }, "Search"),
      h("button", { type: "button", onclick: async () => {
        const v = await get("/audit/verify");
        status.textContent = v.ok ? `Chain intact (${v.checked} entries)` : `BROKEN at entry ${v.brokenAt}`;
        toast(v.ok ? "Audit chain verified" : "Audit chain is broken", v.ok ? "ok" : "bad");
      } }, "Verify chain"), status),
    list);
  await load();
}

export async function render(container) {
  clear(container);
  container.append(pageHead("Admin", "Staff and audit log"));
  const tabs = [["users", "Users", usersTab]];
  if (can("audit:read")) tabs.push(["audit", "Audit log", auditTab]);
  const body = h("div");
  const bar = h("div", { class: "filters" });
  const buttons = tabs.map(([id, label, fn]) => h("button", { type: "button", onclick: () => { buttons.forEach((b) => b.classList.remove("primary")); btn(id).classList.add("primary"); fn(body); } }, label));
  const btn = (id) => buttons[tabs.findIndex((t) => t[0] === id)];
  buttons.forEach((b) => bar.append(b));
  container.append(bar, body);
  btn("users").classList.add("primary");
  await usersTab(body);
}

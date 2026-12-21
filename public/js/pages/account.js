import { get, post } from "../api.js";
import { h, clear, field, pageHead, attempt, toast, errorMessage } from "../ui.js";
import { currentUser } from "../app.js";

export async function renderTotpSetup(container, onDone) {
  clear(container);
  let setup;
  try { setup = await post("/auth/totp/setup"); } catch (e) { container.append(h("div", { class: "err" }, errorMessage(e))); return; }
  const code = h("input", { type: "text", inputmode: "numeric", maxlength: "6", placeholder: "123456", autocomplete: "one-time-code" });
  const err = h("div", { class: "err" });
  container.append(
    h("div", { class: "card" },
      h("p", null, "Add this account to your authenticator app (Google Authenticator, 1Password, Authy…) by entering this key:"),
      h("p", null, h("code", { id: "totp-secret" }, setup.secret)),
      h("p", { class: "small muted" }, "Or open this link on the device with the app: ", h("a", { href: setup.uri }, "otpauth link")),
      field("Code from the app", code), err,
      h("button", { class: "primary", type: "button", onclick: async () => {
        err.textContent = "";
        try { await post("/auth/totp/enable", { code: code.value }); toast("Two-factor authentication enabled", "ok"); await onDone(); }
        catch (e) { err.textContent = errorMessage(e); }
      } }, "Confirm and enable")));
}

export async function render(container) {
  const me = await get("/auth/me");
  clear(container);
  container.append(pageHead("My account", `${me.user.name} · ${me.user.role}`));

  const cur = h("input", { type: "password", autocomplete: "current-password" });
  const next = h("input", { type: "password", autocomplete: "new-password" });
  container.append(h("div", { class: "card" }, h("h2", null, "Change password"),
    field("Current password", cur), field("New password", next, "At least 12 characters. Your other sessions are signed out."),
    h("button", { class: "primary", type: "button", onclick: async () => {
      const ok = await attempt(() => post("/auth/change-password", { current: cur.value, next: next.value }), "Password changed");
      if (ok) { cur.value = ""; next.value = ""; }
    } }, "Change password")));

  const twofa = h("div", { class: "card" }, h("h2", null, "Two-factor authentication"));
  container.append(twofa);
  if (me.totpEnabled) {
    twofa.append(h("p", null, "Enabled. You'll be asked for a code when you log in."));
  } else {
    twofa.append(h("p", { class: "muted" }, "Not enabled."), h("button", { type: "button", onclick: () => renderTotpSetup(twofa, () => render(container)) }, "Set up"));
  }
  void currentUser;
}

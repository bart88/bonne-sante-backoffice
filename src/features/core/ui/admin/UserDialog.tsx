import { createSignal, For } from "solid-js";
import { call, http } from "../../../../ui/api/client";
import type { Json } from "../../../../ui/api/types";
import { Modal } from "../../../../ui/Modal";
import { Field } from "../../../../ui/components";
import { attempt, toast } from "../../../../ui/toast";

export type User = Json<"/api/users", "get">["users"][number];
type Role = User["role"];

const ROLES: readonly Role[] = ["owner", "manager", "staff", "packer"];
const toRole = (v: string, fallback: Role): Role => ROLES.find((r) => r === v) ?? fallback;

/** Create (no `existing`) or edit (name, role, optional password reset) a staff user. */
export function UserDialog(props: { existing?: User; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = createSignal(() => props.existing?.name ?? "");
  const [email, setEmail] = createSignal("");
  const [role, setRole] = createSignal<Role>(() => props.existing?.role ?? "staff");
  const [password, setPassword] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const save = async () => {
    const pw = password();
    if (pw && pw.length < 12) { toast("Password must be at least 12 characters", "bad"); return; }
    setBusy(true);
    const existing = props.existing;
    const ok = existing
      ? await attempt(() => call(http.PATCH("/api/users/{id}", { params: { path: { id: existing.id } }, body: { name: name(), role: role(), ...(pw ? { password: pw } : {}) } })), "User updated")
      : await attempt(() => call(http.POST("/api/users", { body: { email: email(), name: name(), role: role(), password: pw } })), "User created");
    setBusy(false);
    if (ok) {
      props.onClose();
      props.onSaved();
    }
  };

  return (
    <Modal title={props.existing ? "Edit user" : "New user"} onClose={props.onClose} footer={<button type="button" class="primary" disabled={busy()} onClick={() => void save()}>Save</button>}>
      <Field label="Name"><input value={name()} onInput={(e) => setName(e.currentTarget.value)} /></Field>
      <Field label="Email">
        <input type="email" disabled={!!props.existing} value={props.existing ? props.existing.email : email()} onInput={(e) => setEmail(e.currentTarget.value)} />
      </Field>
      <Field label="Role">
        <select value={role()} onChange={(e) => setRole(toRole(e.currentTarget.value, role()))}>
          <For each={ROLES}>{(r) => <option value={r}>{r}</option>}</For>
        </select>
      </Field>
      <Field label={props.existing ? "Reset password (optional)" : "Password"} hint="At least 12 characters">
        <input type="password" autocomplete="new-password" value={password()} onInput={(e) => setPassword(e.currentTarget.value)} />
      </Field>
    </Modal>
  );
}

import { createMemo, createSignal, isPending, Loading, refresh, Show } from "solid-js";
import { call, http } from "../../../../ui/api/client";
import { useSession } from "../../../../ui/session";
import { Badge, DataTable } from "../../../../ui/components";
import type { Column } from "../../../../ui/components";
import { confirmDialog } from "../../../../ui/Modal";
import { attempt } from "../../../../ui/toast";
import { fmtDate } from "../../../../ui/lib/format";
import { UserDialog } from "./UserDialog";
import type { User } from "./UserDialog";

export function UsersTab() {
  const session = useSession();
  const data = createMemo(() => call(http.GET("/api/users")));
  // undefined = closed, null = new user, User = editing that user
  const [dialog, setDialog] = createSignal<User | null | undefined>(undefined);

  const toggleActive = async (u: User) => {
    if (await attempt(() => call(http.PATCH("/api/users/{id}", { params: { path: { id: u.id } }, body: { active: !u.active } })), u.active ? "User disabled" : "User enabled")) refresh(data);
  };
  const resetTotp = async (u: User) => {
    if (!(await confirmDialog("Reset two-factor", `Remove two-factor for ${u.name}? They will be signed out.`, "Reset", true))) return;
    if (await attempt(() => call(http.POST("/api/users/{id}/reset-totp", { params: { path: { id: u.id } } })), "Two-factor reset")) refresh(data);
  };

  const columns: Column<User>[] = [
    { label: "Name", cell: (u) => u.name },
    { label: "Email", cell: (u) => u.email },
    { label: "Role", cell: (u) => <Badge text={u.role} kind="info" /> },
    { label: "2FA", cell: (u) => <Badge text={u.totpEnabled ? "on" : "off"} kind={u.totpEnabled ? "ok" : "warn"} /> },
    { label: "Status", cell: (u) => <Badge text={u.active ? "active" : "disabled"} kind={u.active ? "ok" : "bad"} /> },
    { label: "Last login", cell: (u) => fmtDate(u.lastLoginAt) },
    {
      label: "",
      cell: (u) => (
        <Show when={session.can("users:admin")}>
          <span class="actions">
            <button type="button" class="small" onClick={() => setDialog(u)}>Edit</button>
            <button type="button" class="small" onClick={() => void toggleActive(u)}>{u.active ? "Disable" : "Enable"}</button>
            <Show when={u.totpEnabled}><button type="button" class="small" onClick={() => void resetTotp(u)}>Reset 2FA</button></Show>
          </span>
        </Show>
      ),
    },
  ];

  return (
    <>
      <Show when={session.can("users:admin")}>
        <div class="filters"><button type="button" class="primary" onClick={() => setDialog(null)}>Add user</button></div>
      </Show>
      <Loading fallback={<div class="muted">Loading users…</div>}>
        <div class={{ stale: isPending(() => data()) }}>
          <DataTable columns={columns} rows={data().users} empty="No users" />
        </div>
      </Loading>
      <Show when={dialog() !== undefined}>
        <UserDialog existing={dialog() ?? undefined} onClose={() => setDialog(undefined)} onSaved={() => refresh(data)} />
      </Show>
    </>
  );
}

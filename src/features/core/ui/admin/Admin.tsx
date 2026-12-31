import { createMemo, createSignal, Match, Switch } from "solid-js";
import { useSession } from "../../../../ui/session";
import { PageHead, Tabs } from "../../../../ui/components";
import { UsersTab } from "./UsersTab";
import { AuditTab } from "./AuditTab";
import "./admin.css";

export default function Admin() {
  const session = useSession();
  const [tab, setTab] = createSignal("users");
  const tabs = createMemo(() => [
    { id: "users", label: "Users" },
    ...(session.can("audit:read") ? [{ id: "audit", label: "Audit log" }] : []),
  ]);
  return (
    <>
      <PageHead title="Admin" subtitle="Staff and audit log" />
      <Tabs tabs={tabs()} active={tab()} onChange={setTab} />
      <Switch fallback={<UsersTab />}>
        <Match when={tab() === "audit" && session.can("audit:read")}><AuditTab /></Match>
      </Switch>
    </>
  );
}

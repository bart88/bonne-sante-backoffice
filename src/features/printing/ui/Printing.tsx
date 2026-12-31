import { createSignal, Match, Switch } from "solid-js";
import { PageHead, Tabs } from "../../../ui/components";
import JobsTab from "./JobsTab";
import PrintersTab from "./PrintersTab";
import TemplatesTab from "./TemplatesTab";
import "./printing.css";

const TABS = [
  { id: "jobs", label: "Jobs" },
  { id: "templates", label: "Templates" },
  { id: "printers", label: "Printers" },
];

export default function Printing() {
  const [tab, setTab] = createSignal("jobs");
  return (
    <>
      <PageHead title="Printing" subtitle="Print jobs, ticket templates and printers" />
      <Tabs tabs={TABS} active={tab()} onChange={setTab} />
      <Switch>
        <Match when={tab() === "jobs"}><JobsTab /></Match>
        <Match when={tab() === "templates"}><TemplatesTab /></Match>
        <Match when={tab() === "printers"}><PrintersTab /></Match>
      </Switch>
    </>
  );
}

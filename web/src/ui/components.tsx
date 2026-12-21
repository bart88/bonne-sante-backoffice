import { For, Show } from "solid-js";
import type { ParentProps } from "solid-js";
import type { JSX } from "@solidjs/web";

const BADGE: Record<string, string> = {
  new: "info", packing: "warn", ready: "ok", completed: "ok", cancelled: "bad",
  paid: "ok", unpaid: "warn", draft: "info", void: "bad",
  pickup: "info", delivery: "warn",
  queued: "warn", sent: "ok", printed: "ok", failed: "bad",
  open: "ok", closed: "",
};

export function Badge(props: { text: string; kind?: "ok" | "warn" | "bad" | "info" | "" }) {
  return <span class={["badge", props.kind ?? BADGE[props.text] ?? ""]}>{props.text}</span>;
}

export function PageHead(props: ParentProps<{ title: string; subtitle?: string }>) {
  return (
    <div class="pagehead">
      <div>
        <h1>{props.title}</h1>
        <Show when={props.subtitle}><div class="muted">{props.subtitle}</div></Show>
      </div>
      <div class="actions">{props.children}</div>
    </div>
  );
}

/** Label + control. Wrap a single input/select/textarea. */
export function Field(props: ParentProps<{ label: string; hint?: string }>) {
  return (
    <label class="field">
      <span>{props.label}</span>
      {props.children}
      <Show when={props.hint}><span class="small muted">{props.hint}</span></Show>
    </label>
  );
}

export function ErrorBox(props: { error: unknown }) {
  return <div class="err" role="alert">{props.error instanceof Error ? props.error.message : String(props.error)}</div>;
}

export function Empty(props: ParentProps) {
  return <div class="empty">{props.children}</div>;
}

export interface Column<T> {
  label: string;
  class?: string;
  cell: (row: T) => JSX.Element;
}

/** Generic table. Pass `onRow` to make rows clickable. */
export function DataTable<T>(props: { columns: Column<T>[]; rows: readonly T[]; onRow?: (row: T) => void; empty?: string; key?: (row: T) => string | number }) {
  return (
    <div class="tablewrap">
      <table>
        <thead>
          <tr><For each={props.columns}>{(c) => <th class={c.class}>{c.label}</th>}</For></tr>
        </thead>
        <tbody>
          <For each={props.rows} fallback={<tr><td colspan={props.columns.length} class="empty">{props.empty ?? "Nothing here yet"}</td></tr>}>
            {(row) => (
              <tr class={{ clickable: !!props.onRow }} onClick={() => props.onRow?.(row)}>
                <For each={props.columns}>{(c) => <td class={c.class}>{c.cell(row)}</td>}</For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

/** Simple tab strip. Controlled: pass the active id and a setter. */
export function Tabs(props: { tabs: { id: string; label: string }[]; active: string; onChange: (id: string) => void }) {
  return (
    <div class="filters" role="tablist">
      <For each={props.tabs}>
        {(t) => (
          <button type="button" role="tab" aria-selected={props.active === t.id ? "true" : "false"} class={{ primary: props.active === t.id }} onClick={() => props.onChange(t.id)}>
            {t.label}
          </button>
        )}
      </For>
    </div>
  );
}

import { createMemo, createSignal, For, Loading, Show } from "solid-js";
import { call, http } from "../../../ui/api/client";
import { Modal } from "../../../ui/Modal";
import { attempt } from "../../../ui/toast";
import { debounce } from "../../../ui/lib/format";
import type { CustomerChoice } from "./types";

function CustomerItem(props: { c: CustomerChoice; onChoose: (c: CustomerChoice) => void }) {
  return (
    <div class="convitem" role="button" tabindex="0" onClick={() => props.onChoose(props.c)} onKeyDown={(e) => { if (e.key === "Enter") props.onChoose(props.c); }}>
      <strong>{props.c.name || "(unnamed)"}</strong>
      <Show when={props.c.email}><div class="small muted">{props.c.email}</div></Show>
      <Show when={props.c.phone}><div class="small muted">{props.c.phone}</div></Show>
    </div>
  );
}

export function LinkDialog(props: { conversationId: string; onClose: () => void; onLinked: () => void }) {
  const [q, setQ] = createSignal("");
  const suggestions = createMemo(async () => (await call(http.GET("/api/conversations/{id}/suggest-customers", { params: { path: { id: props.conversationId } } }))).customers);
  const results = createMemo(async (): Promise<CustomerChoice[]> => {
    const term = q();
    if (!term) return [];
    return (await call(http.GET("/api/customers", { params: { query: { q: term, limit: "10" } } }))).customers;
  });
  const onSearch = debounce((v: string) => setQ(v.trim()), 300);

  const choose = async (c: CustomerChoice) => {
    const ok = await attempt(() => call(http.POST("/api/conversations/{id}/link-customer", { params: { path: { id: props.conversationId } }, body: { customerId: c.id } })), "Customer linked");
    if (ok) {
      props.onClose();
      props.onLinked();
    }
  };

  return (
    <Modal title="Link customer" onClose={props.onClose} cancelLabel="Close">
      <h3>Suggested</h3>
      <Loading fallback={<div class="muted small">Loading…</div>}>
        <For each={suggestions()} fallback={<div class="muted small">No suggestions</div>}>
          {(c) => <CustomerItem c={c} onChoose={(x) => void choose(x)} />}
        </For>
      </Loading>
      <h3>Search</h3>
      <input type="search" placeholder="Search customers by name, email or phone" onInput={(e) => onSearch(e.currentTarget.value)} />
      <Loading fallback={<div class="muted small">Searching…</div>}>
        <Show when={q() !== ""}>
          <For each={results()} fallback={<div class="muted small">No customers match</div>}>
            {(c) => <CustomerItem c={c} onChoose={(x) => void choose(x)} />}
          </For>
        </Show>
      </Loading>
    </Modal>
  );
}


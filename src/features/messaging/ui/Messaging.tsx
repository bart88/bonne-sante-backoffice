import { createMemo, createSignal, For, Loading, onSettled, refresh, Show } from "solid-js";
import { useNavigate, useParams } from "@solidjs/router";
import { ApiError, call, errorMessage, http } from "../../../ui/api/client";
import { Modal } from "../../../ui/Modal";
import { Badge, Field, PageHead } from "../../../ui/components";
import { toast } from "../../../ui/toast";
import { fmtDate } from "../../../ui/lib/format";
import { POLL_MS, Thread } from "./Thread";
import type { ConversationItem } from "./types";
import "./messaging.css";

// Module-level on purpose: once the server says the dev endpoint is absent, stay hidden across remounts.
const [devHidden, setDevHidden] = createSignal(false);

function ConvItem(props: { c: ConversationItem; active: boolean; onOpen: () => void }) {
  const snippet = () => {
    const m = props.c.lastMessage;
    return m ? (m.direction === "out" ? "You: " : "") + (m.snippet ?? "[attachment]") : "";
  };
  return (
    <div class={["convitem", { active: props.active }]} role="link" tabindex="0" onClick={() => props.onOpen()} onKeyDown={(e) => { if (e.key === "Enter") props.onOpen(); }}>
      <div class="filters">
        <strong>{props.c.displayName || "Unknown customer"}</strong>
        <Show when={props.c.unread > 0}><Badge text={String(props.c.unread)} kind="info" /></Show>
        <Badge text={props.c.window.open ? "open" : "closed"} kind={props.c.window.open ? "ok" : ""} />
      </div>
      <Show when={props.c.customerName}><div class="small">👤 {props.c.customerName}</div></Show>
      <Show when={snippet()}><div class="small muted">{snippet()}</div></Show>
      <Show when={props.c.lastMessageAt}><div class="small muted">{fmtDate(props.c.lastMessageAt)}</div></Show>
    </div>
  );
}

function SimulateInbound(props: { onClose: () => void; onSent: () => void }) {
  const [psid, setPsid] = createSignal("dev-psid-1");
  const [text, setText] = createSignal("Hi, can I order some meals?");
  const [busy, setBusy] = createSignal(false);
  const send = async () => {
    setBusy(true);
    try {
      await call(http.POST("/api/dev/messenger/inbound", { body: { psid: psid().trim(), text: text() } }));
      toast("Inbound message simulated", "ok");
      props.onClose();
      props.onSent();
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        setDevHidden(true);
        toast("Not available in this environment", "bad");
        props.onClose();
      } else {
        toast(errorMessage(e), "bad");
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Simulate inbound message (dev)" onClose={props.onClose} footer={<button type="button" class="primary" disabled={busy()} onClick={() => void send()}>Send</button>}>
      <Field label="Sender PSID"><input value={psid()} onInput={(e) => setPsid(e.currentTarget.value)} /></Field>
      <Field label="Message"><input value={text()} onInput={(e) => setText(e.currentTarget.value)} /></Field>
    </Modal>
  );
}

export default function Messaging() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [simOpen, setSimOpen] = createSignal(false);

  const list = createMemo(() => call(http.GET("/api/conversations")));
  onSettled(() => {
    const t = setInterval(() => { if (!document.hidden) refresh(list); }, POLL_MS);
    return () => clearInterval(t);
  });

  return (
    <>
      <PageHead title="Messages" subtitle="Messenger conversations">
        <Show when={!devHidden()}>
          <button type="button" class="small" title="Dev only" onClick={() => setSimOpen(true)}>Simulate inbound message (dev)</button>
        </Show>
      </PageHead>
      <div class="chat">
        <div class="convlist">
          <Loading fallback={<div class="empty">Loading…</div>}>
            <For each={list().conversations} keyed={(c) => c.id} fallback={<div class="empty">No conversations yet. Messages from Messenger will appear here.</div>}>
              {(c) => <ConvItem c={c()} active={c().id === params.id} onOpen={() => navigate(`/messaging/${c().id}`)} />}
            </For>
          </Loading>
        </div>
        <Show when={params.id} keyed fallback={<div class="thread"><div class="empty">Select a conversation</div></div>}>
          {(id) => <Thread id={id} onListChanged={() => refresh(list)} />}
        </Show>
      </div>
      <Show when={simOpen()}>
        <SimulateInbound onClose={() => setSimOpen(false)} onSent={() => refresh(list)} />
      </Show>
    </>
  );
}

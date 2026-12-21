import { createSignal, For } from "solid-js";
import { errorMessage } from "../api/client";

export type ToastKind = "ok" | "bad" | "";
interface ToastItem { id: number; message: string; kind: ToastKind }

// Client-only app: a module-level signal is fine for this (no per-request state to leak).
const [items, setItems] = createSignal<ToastItem[]>([]);
let nextId = 1;

export function toast(message: string, kind: ToastKind = ""): void {
  const id = nextId++;
  setItems((l) => [...l, { id, message, kind }]);
  setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), kind === "bad" ? 6000 : 3500);
}

/**
 * Runs `fn`; shows an error toast and returns undefined on failure, or `okMessage` toast and the result on success.
 * Returns `true` when fn resolves to undefined so callers can test truthiness.
 */
export async function attempt<T>(fn: () => Promise<T>, okMessage?: string): Promise<T | true | undefined> {
  try {
    const r = await fn();
    if (okMessage) toast(okMessage, "ok");
    return r === undefined ? true : r;
  } catch (e) {
    toast(errorMessage(e), "bad");
    return undefined;
  }
}

export function Toasts() {
  return (
    <div id="toasts" role="status" aria-live="polite">
      <For each={items()} keyed={(t) => t.id}>{(t) => <div class={["toast", t().kind]}>{t().message}</div>}</For>
    </div>
  );
}

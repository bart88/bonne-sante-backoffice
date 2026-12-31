import { onSettled, createSignal, Show } from "solid-js";
import type { ParentProps } from "solid-js";
import type { JSX } from "@solidjs/web";

/**
 * Accessible modal built on the native <dialog> element: focus trapping, Escape handling and the
 * backdrop come from the browser. Render it conditionally: <Show when={open()}><Modal ...>...</Modal></Show>.
 *
 * `footer` holds the action buttons; Cancel is added automatically unless `hideCancel`.
 */
export function Modal(props: ParentProps<{ title: string; onClose: () => void; wide?: boolean; footer?: JSX.Element; hideCancel?: boolean; cancelLabel?: string }>) {
  let dialog!: HTMLDialogElement;
  onSettled(() => {
    if (!dialog.open) dialog.showModal();
    const first = dialog.querySelector<HTMLElement>("input:not([type=hidden]),select,textarea");
    first?.focus();
  });
  return (
    <dialog
      class={["modal", { wide: props.wide }]}
      ref={(el) => (dialog = el)}
      aria-labelledby="modal-title"
      onCancel={(e) => { e.preventDefault(); props.onClose(); }}
      onClick={(e) => { if (e.target === dialog) props.onClose(); }}
    >
      <h2 id="modal-title">{props.title}</h2>
      {props.children}
      <div class="foot">
        <Show when={!props.hideCancel}>
          <button type="button" onClick={() => props.onClose()}>{props.cancelLabel ?? "Cancel"}</button>
        </Show>
        {props.footer}
      </div>
    </dialog>
  );
}

// ---- imperative confirm ---------------------------------------------------------------------
interface ConfirmRequest { title: string; message: string; confirmLabel: string; danger: boolean; resolve: (ok: boolean) => void }
const [pending, setPending] = createSignal<ConfirmRequest | null>(null);

/** `if (await confirmDialog("Cancel order", "This cannot be undone.", "Cancel order", true)) ...` */
export function confirmDialog(title: string, message: string, confirmLabel = "Confirm", danger = false): Promise<boolean> {
  return new Promise((resolve) => setPending({ title, message, confirmLabel, danger, resolve }));
}

/** Mount once in the shell. */
export function ConfirmHost() {
  const done = (ok: boolean) => {
    pending()?.resolve(ok);
    setPending(null);
  };
  return (
    <Show when={pending()}>
      {(req) => (
        <Modal
          title={req().title}
          onClose={() => done(false)}
          footer={<button type="button" class={req().danger ? "danger" : "primary"} onClick={() => done(true)}>{req().confirmLabel}</button>}
        >
          <p>{req().message}</p>
        </Modal>
      )}
    </Show>
  );
}

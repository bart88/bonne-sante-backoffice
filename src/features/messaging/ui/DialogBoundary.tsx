import { Errored, Loading } from "solid-js";
import type { ParentProps } from "solid-js";
import { Modal } from "../../../ui/Modal";
import { ErrorBox } from "../../../ui/components";

/** Dialogs load their own data: show a loading/error modal instead of letting a failure blank the page. */
export function DialogBoundary(props: ParentProps<{ title: string; onClose: () => void }>) {
  return (
    <Errored fallback={(err) => <Modal title={props.title} onClose={props.onClose}><ErrorBox error={err()} /></Modal>}>
      <Loading fallback={<Modal title={props.title} onClose={props.onClose}><div class="muted">Loading…</div></Modal>}>
        {props.children}
      </Loading>
    </Errored>
  );
}

import { createMemo, createSignal, Errored, Loading } from "solid-js";
import { call, errorMessage, http } from "../../../../ui/api/client";
import { Field, ErrorBox } from "../../../../ui/components";
import { toast } from "../../../../ui/toast";
import "./account.css";

function CopyRow(props: { label: string; value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.value);
      toast("Copied", "ok");
    } catch {
      toast("Copy failed: select the text and copy it manually", "bad");
    }
  };
  return (
    <div>
      <div class="small muted">{props.label}</div>
      <div class="copyrow">
        <code>{props.value}</code>
        <button type="button" class="small" onClick={() => void copy()}>Copy</button>
      </div>
    </div>
  );
}

function SetupForm(props: { secret: string; uri: string; onDone: () => void }) {
  const [code, setCode] = createSignal("");
  const [err, setErr] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const enable = async (e: SubmitEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await call(http.POST("/api/auth/totp/enable", { body: { code: code().trim() } }));
      toast("Two-factor authentication enabled", "ok");
      props.onDone();
    } catch (ex) {
      setErr(errorMessage(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void enable(e)}>
      <p>Add this account to your authenticator app (Google Authenticator, 1Password, Authy…) by entering this key:</p>
      <CopyRow label="Secret key" value={props.secret} />
      <p class="small muted">Or paste this otpauth link into an app that accepts one:</p>
      <CopyRow label="otpauth URI" value={props.uri} />
      <Field label="Code from the app">
        <input type="text" inputmode="numeric" maxlength="6" placeholder="123456" autocomplete="one-time-code" value={code()} onInput={(e) => setCode(e.currentTarget.value)} />
      </Field>
      <div class="err">{err()}</div>
      <button type="submit" class="primary" disabled={busy() || code().trim().length !== 6}>Confirm and enable</button>
    </form>
  );
}

/**
 * Two-factor enrolment. Requests a fresh secret when mounted (the memo has no dependencies, so it runs once),
 * then asks for a code from the authenticator app. `onDone` is called after 2FA has been enabled.
 */
export function TotpSetup(props: { onDone: () => void }) {
  const setup = createMemo(() => call(http.POST("/api/auth/totp/setup")));
  return (
    <div class="card">
      <h2>Set up two-factor authentication</h2>
      <Errored fallback={(err) => <ErrorBox error={err()} />}>
        <Loading fallback={<div class="muted">Preparing…</div>}>
          <SetupForm secret={setup().secret} uri={setup().uri} onDone={props.onDone} />
        </Loading>
      </Errored>
    </div>
  );
}

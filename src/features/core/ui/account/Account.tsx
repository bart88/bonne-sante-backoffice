import { createSignal, Show } from "solid-js";
import { call, http } from "../../../../ui/api/client";
import { useSession } from "../../../../ui/session";
import { Field, PageHead } from "../../../../ui/components";
import { attempt } from "../../../../ui/toast";
import { TotpSetup } from "./TotpSetup";
import "./account.css";

export default function Account() {
  const session = useSession();
  const [current, setCurrent] = createSignal("");
  const [next, setNext] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [enrolling, setEnrolling] = createSignal(false);

  const changePassword = async (e: SubmitEvent) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt(() => call(http.POST("/api/auth/change-password", { body: { current: current(), next: next() } })), "Password changed");
    setBusy(false);
    if (ok) { setCurrent(""); setNext(""); }
  };

  const enrolled = async () => {
    await session.refresh();
    setEnrolling(false);
  };

  return (
    <div class="account">
      <PageHead title="My account" subtitle={`${session.me()?.user.name ?? ""} · ${session.me()?.user.role ?? ""}`} />

      <form class="card" onSubmit={(e) => void changePassword(e)}>
        <h2>Change password</h2>
        <Field label="Current password">
          <input type="password" autocomplete="current-password" required value={current()} onInput={(e) => setCurrent(e.currentTarget.value)} />
        </Field>
        <Field label="New password" hint="At least 12 characters. Your other sessions are signed out.">
          <input type="password" autocomplete="new-password" required minlength="12" value={next()} onInput={(e) => setNext(e.currentTarget.value)} />
        </Field>
        <button type="submit" class="primary" disabled={busy()}>Change password</button>
      </form>

      <Show
        when={session.me()?.totpEnabled}
        fallback={
          <Show when={enrolling()} fallback={
            <div class="card">
              <h2>Two-factor authentication</h2>
              <p class="muted">Not enabled.</p>
              <button type="button" onClick={() => setEnrolling(true)}>Set up</button>
            </div>
          }>
            <TotpSetup onDone={() => void enrolled()} />
          </Show>
        }
      >
        <div class="card">
          <h2>Two-factor authentication</h2>
          <p>Enabled. You'll be asked for a code when you log in.</p>
          <p class="small muted">To turn it off, ask an owner to reset it from the Admin page.</p>
        </div>
      </Show>
    </div>
  );
}

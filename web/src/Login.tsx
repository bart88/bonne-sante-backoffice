import { createSignal, Show } from "solid-js";
import { call, errorMessage, ApiError, http } from "./api/client";
import { Field } from "./ui/components";
import { useSession } from "./session";

export function Login() {
  const session = useSession();
  const [email, setEmail] = createSignal("");
  const [password, setPassword] = createSignal("");
  const [totp, setTotp] = createSignal("");
  const [needTotp, setNeedTotp] = createSignal(false);
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await call(http.POST("/api/auth/login", { body: { email: email(), password: password(), totp: totp() || undefined } }));
      setPassword("");
      await session.loggedIn();
    } catch (ex) {
      if (ex instanceof ApiError && ex.code === "totp_required") {
        setNeedTotp(true);
        setError("Enter the 6-digit code from your authenticator app.");
      } else {
        setError(errorMessage(ex));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="login">
      <h1>Bonne Santé</h1>
      <p class="muted">Back office</p>
      <div class="card">
        <form onSubmit={submit}>
          <Field label="Email">
            <input type="email" name="email" autocomplete="username" required value={email()} onInput={(e) => setEmail(e.currentTarget.value)} />
          </Field>
          <Field label="Password">
            <input type="password" name="password" autocomplete="current-password" required value={password()} onInput={(e) => setPassword(e.currentTarget.value)} />
          </Field>
          <Show when={needTotp()}>
            <Field label="Authentication code">
              <input type="text" name="totp" inputmode="numeric" autocomplete="one-time-code" placeholder="123456" maxlength="6" value={totp()} onInput={(e) => setTotp(e.currentTarget.value)} />
            </Field>
          </Show>
          <div class="err">{error()}</div>
          <button class="primary" type="submit" disabled={busy()}>Log in</button>
        </form>
      </div>
    </div>
  );
}

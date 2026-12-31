import { createMemo, For, lazy, Loading, Errored, Show } from "solid-js";
import type { ParentProps } from "solid-js";
import { createRouter, hashHistory, useLocation } from "@solidjs/router";
import type { RouteDefinition } from "@solidjs/router";
import { SessionProvider, useSession } from "./session";
import { Login } from "./Login";
import { Toasts } from "./toast";
import { ConfirmHost } from "./Modal";
import { ErrorBox } from "./components";
import type { NavItem, PageModule } from "./page-types";

// Pages register themselves: every src/features/<name>/ui/index.ts exports `nav` and `routes`.
const modules = Object.values(import.meta.glob<PageModule>(["../features/*/ui/index.ts", "../features/core/ui/*/index.ts"], { eager: true }));
const navItems: NavItem[] = modules.flatMap((m) => (m.nav ? [m.nav] : [])).sort((a, b) => a.order - b.order);
const routes: RouteDefinition[] = [
  ...modules.flatMap((m) => m.routes),
  { path: "/", component: lazy(() => import("./Home")) },
  { path: "*404", component: lazy(() => import("./NotFound")) },
];

const Router = createRouter({ routes, history: hashHistory() });

const TotpSetup = lazy(() => import("../features/core/ui/account/TotpSetup").then((m) => ({ default: m.TotpSetup })));

function Shell(props: ParentProps) {
  const session = useSession();
  const location = useLocation();
  const visible = createMemo(() => {
    const installed = new Set(session.me()?.modules ?? []);
    return navItems.filter((n) => (n.module === "core" || installed.has(n.module)) && session.can(n.perm));
  });
  const active = (n: NavItem) => location.pathname === n.href || location.pathname.startsWith(n.href + "/");
  let nav!: HTMLElement;
  const closeMenu = () => nav.classList.remove("open");

  return (
    <div class="shell">
      <nav class="nav" id="nav" ref={(el) => (nav = el)}>
        <div class="brand">Bonne Santé</div>
        <For each={visible()}>
          {(n) => (
            <a class={["navlink", { active: active(n) }]} href={n.href} onClick={closeMenu}>
              <span>{n.icon}</span>{n.title}
            </a>
          )}
        </For>
        <div class="spacer" />
        <div class="who">{session.me()?.user.name}<br /><span class="small">{session.me()?.user.role}</span></div>
        <a class={["navlink", { active: location.pathname.startsWith("/account") }]} href="/account" onClick={closeMenu}><span>⚙</span>My account</a>
        <button type="button" class="navlink" onClick={() => void session.logout()}><span>⏻</span>Log out</button>
      </nav>
      <div>
        <div class="topbar">
          <button type="button" aria-label="Menu" onClick={() => nav.classList.toggle("open")}>☰</button>
          <strong>Bonne Santé</strong>
        </div>
        <main class="main" id="main">
          <Errored fallback={(err) => <ErrorBox error={err()} />}>
            <Loading fallback={<div class="muted">Loading…</div>}>{props.children}</Loading>
          </Errored>
        </main>
      </div>
    </div>
  );
}

export function App() {
  return (
    <SessionProvider>
      <Gate />
      <Toasts />
      <ConfirmHost />
    </SessionProvider>
  );
}

function Gate() {
  const session = useSession();
  return (
    <Show when={session.status() !== "loading"} fallback={<div class="muted">Loading…</div>}>
      <Show when={session.status() === "ready"} fallback={<Login />}>
        <Show
          when={!session.me()?.restricted}
          fallback={
            <div class="login">
              <h1>Set up two-factor authentication</h1>
              <p class="muted">Your role requires an authenticator app before you can continue.</p>
              <Loading><TotpSetup onDone={() => void session.refresh()} /></Loading>
            </div>
          }
        >
          <Router>{(props) => <Shell>{props.children}</Shell>}</Router>
        </Show>
      </Show>
    </Show>
  );
}

export { navItems };

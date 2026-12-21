import { createContext, createSignal, onSettled, useContext } from "solid-js";
import type { ParentProps } from "solid-js";
import { call, http, onUnauthorized } from "./api/client";
import type { Json } from "./api/types";
import { toast } from "./ui/toast";

export type Me = Json<"/api/auth/me", "get">;

export interface Session {
  /** "loading" until the first /auth/me answers; then "anonymous" (login page) or "ready". */
  status: () => "loading" | "anonymous" | "ready";
  me: () => Me | null;
  /** True when the user's role grants `permission` (same pattern rules as the server). */
  can: (permission: string) => boolean;
  /** Reload /auth/me. */
  refresh: () => Promise<void>;
  /** Called by the login page after a successful login. */
  loggedIn: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<Session>();

export function SessionProvider(props: ParentProps) {
  const [status, setStatus] = createSignal<"loading" | "anonymous" | "ready">("loading");
  const [me, setMe] = createSignal<Me | null>(null);

  const refresh = async () => {
    try {
      setMe(await call(http.GET("/api/auth/me")));
      setStatus("ready");
    } catch {
      setMe(null);
      setStatus("anonymous");
    }
  };

  const can = (permission: string) =>
    (me()?.permissions ?? []).some((p) => p === "*" || p === permission || (p.endsWith(":*") && permission.startsWith(p.slice(0, -1))));

  const session: Session = {
    status, me, can, refresh,
    loggedIn: refresh,
    logout: async () => {
      try { await call(http.POST("/api/auth/logout")); } catch { /* already logged out */ }
      setMe(null);
      setStatus("anonymous");
    },
  };

  onUnauthorized(() => {
    if (status() === "ready") {
      setMe(null);
      setStatus("anonymous");
      toast("Your session ended. Please log in again.", "bad");
    }
  });
  onSettled(() => { void refresh(); });

  return <SessionContext value={session}>{props.children}</SessionContext>;
}

export function useSession(): Session {
  return useContext(SessionContext);
}

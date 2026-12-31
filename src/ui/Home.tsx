import { useNavigate } from "@solidjs/router";
import { onSettled } from "solid-js";
import { useSession } from "./session";
import { navItems } from "./App";

/** "/" sends you to the first page your role can see. */
export default function Home() {
  const session = useSession();
  const navigate = useNavigate();
  onSettled(() => {
    const installed = new Set(session.me()?.modules ?? []);
    const first = navItems.find((n) => (n.module === "core" || installed.has(n.module)) && session.can(n.perm));
    navigate(first?.href ?? "/account", { replace: true });
  });
  return null;
}

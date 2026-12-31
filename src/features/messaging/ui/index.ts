import { lazy } from "solid-js";
import type { NavItem } from "../../../ui/page-types";

export const nav: NavItem = { id: "messaging", title: "Messages", icon: "💬", perm: "messaging:use", module: "messaging", order: 40, href: "/messaging" };

// One component serves both routes: the conversation list stays visible beside the open thread.
const Messaging = lazy(() => import("./Messaging"));
export const routes = [
  { path: "/messaging", component: Messaging },
  { path: "/messaging/:id", component: Messaging },
];

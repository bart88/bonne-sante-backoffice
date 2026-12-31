import { lazy } from "solid-js";
import type { NavItem } from "../../../../ui/page-types";

export const nav: NavItem = { id: "admin", title: "Admin", icon: "🛡", perm: "users:read", module: "core", order: 90, href: "/admin" };
export const routes = [{ path: "/admin", component: lazy(() => import("./Admin")) }];

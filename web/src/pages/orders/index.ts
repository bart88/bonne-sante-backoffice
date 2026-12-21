import { lazy } from "solid-js";
import type { NavItem } from "../types";

export const nav: NavItem = { id: "orders", title: "Orders", icon: "📦", perm: "orders:read", module: "orders", order: 10, href: "/orders" };
export const routes = [{ path: "/orders", component: lazy(() => import("./Placeholder")) }];

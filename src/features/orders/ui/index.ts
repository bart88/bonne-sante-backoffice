import { lazy } from "solid-js";
import type { NavItem } from "../../../ui/page-types";

export const nav: NavItem = { id: "orders", title: "Orders", icon: "📦", perm: "orders:read", module: "orders", order: 10, href: "/orders" };
// Order matters: "/orders/new" must be listed before "/orders/:id".
export const routes = [
  { path: "/orders", component: lazy(() => import("./OrdersList")) },
  { path: "/orders/new", component: lazy(() => import("./OrderForm")) },
  { path: "/orders/:id", component: lazy(() => import("./OrderDetail")) },
];

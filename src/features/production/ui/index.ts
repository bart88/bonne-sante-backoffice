import { lazy } from "solid-js";
import type { NavItem } from "../../../ui/page-types";

export const nav: NavItem = { id: "production", title: "Production", icon: "🥘", perm: "production:read", module: "production", order: 20, href: "/production" };
export const routes = [
  { path: "/production", component: lazy(() => import("./ProductionList")) },
  { path: "/production/batches/:id", component: lazy(() => import("./BatchDetail")) },
  { path: "/production/trace/:batchNumber", component: lazy(() => import("./BatchTrace")) },
];

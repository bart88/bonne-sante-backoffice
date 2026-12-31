import { lazy } from "solid-js";
import type { NavItem } from "../../../ui/page-types";

export const nav: NavItem = { id: "printing", title: "Printing", icon: "🖨", perm: "printing:use", module: "printing", order: 30, href: "/printing" };
export const routes = [
  { path: "/printing", component: lazy(() => import("./Printing")) },
  { path: "/printing/jobs/:id", component: lazy(() => import("./JobDetail")) },
];

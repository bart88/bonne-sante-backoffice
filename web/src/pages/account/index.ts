import { lazy } from "solid-js";
import type { NavItem } from "../types";

export const nav: NavItem | null = null;
export const routes = [{ path: "/account", component: lazy(() => import("./Account")) }];

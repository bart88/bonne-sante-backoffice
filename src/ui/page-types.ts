import type { RouteDefinition } from "@solidjs/router";

/**
 * Every src/features/<name>/ui/ (and core/ui/<page>/) has an index.ts exporting:
 *   export const nav: NavItem | null   // sidebar entry (null = no entry, e.g. the account page)
 *   export const routes: RouteDefinition[]   // absolute paths, e.g. "/orders" and "/orders/:id"
 * The shell discovers them with import.meta.glob, so adding a module is adding a folder.
 */
export interface NavItem {
  id: string;
  title: string;
  icon: string;
  /** Permission required to see the page, e.g. "orders:read". */
  perm: string;
  /** Server module that must be installed (from /auth/me `modules`), or "core". */
  module: string;
  order: number;
  /** Path the nav link points at. */
  href: string;
}

export interface PageModule {
  nav: NavItem | null;
  routes: RouteDefinition[];
}

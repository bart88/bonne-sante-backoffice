import type { Module } from "../types.ts";
import { ordersModule } from "./orders/index.ts";
import { productionModule } from "./production/index.ts";
import { printingModule } from "./printing/index.ts";
import { messagingModule } from "./messaging/index.ts";
import type { coreRoutes } from "./core/routes.ts";
import type { ordersDevRoutes, ordersRoutes } from "./orders/routes.ts";
import type { productionRoutes } from "./production/routes.ts";
import type { printingRoutes } from "./printing/routes.ts";
import type { messagingDevRoutes, messagingRoutes } from "./messaging/routes.ts";

/**
 * The module registry. Adding a feature = create a folder that exports a Module and add one line here.
 * Order matters for migrations: a module may only reference tables from modules listed before it.
 */
export const featureModules: Module[] = [
  ordersModule,
  productionModule,
  printingModule,
  messagingModule,
];

/** Every JSON route by key. The browser imports this type (never the code) to check its API calls. */
export type Api = ReturnType<typeof coreRoutes>
  & ReturnType<typeof ordersRoutes> & ReturnType<typeof ordersDevRoutes>
  & ReturnType<typeof productionRoutes>
  & ReturnType<typeof printingRoutes>
  & ReturnType<typeof messagingRoutes> & ReturnType<typeof messagingDevRoutes>;

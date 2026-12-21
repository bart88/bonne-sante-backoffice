import type { Module } from "../types.ts";
import { ordersModule } from "./orders/index.ts";
import { productionModule } from "./production/index.ts";
import { printingModule } from "./printing/index.ts";
import { messagingModule } from "./messaging/index.ts";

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

import type { Module } from "../../types.ts";
import { messagingMigrations } from "./migrations.ts";
import { messagingDevRoutes, messagingRoutes, registerHooks } from "./routes.ts";
import { purgeOldMessages } from "./inbound.ts";

export { purgeOldMessages } from "./inbound.ts";
export { windowStatus } from "./window.ts";

export const messagingModule: Module = {
  name: "messaging",
  permissions: ["messaging:use"],
  migrations: messagingMigrations,
  encrypted: [
    { table: "conversations", column: "psid_enc" },
    { table: "conversations", column: "display_name_enc" },
    { table: "messages", column: "body_enc" },
    { table: "messages", column: "buttons_enc" },
  ],
  routes: messagingRoutes,
  devRoutes: messagingDevRoutes,
  hooks: registerHooks,
  init(ctx) {
    const days = Number(process.env.MESSAGE_RETENTION_DAYS) > 0 ? Number(process.env.MESSAGE_RETENTION_DAYS) : 365;
    purgeOldMessages(ctx, days);
    const timer = setInterval(() => {
      try { purgeOldMessages(ctx, days); } catch { /* database closed */ }
    }, 24 * 3600_000);
    timer.unref();
  },
};

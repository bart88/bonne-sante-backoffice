import type { Module } from "../../types.ts";
import { authMigrations } from "../../auth.ts";
import type { Auth } from "../../auth.ts";
import { auditMigrations } from "../../audit.ts";
import { coreRoutes } from "./routes.ts";

export function createCoreModule(auth: Auth, moduleNames: () => string[]): Module {
  return {
    name: "core",
    permissions: ["users:read", "users:admin", "audit:read"],
    migrations: [...authMigrations, ...auditMigrations],
    encrypted: [
      { table: "users", column: "email_enc" },
      { table: "users", column: "name_enc" },
      { table: "users", column: "totp_secret_enc" },
    ],
    routes: (ctx) => coreRoutes(ctx, auth, moduleNames),
  };
}

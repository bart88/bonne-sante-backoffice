import { randomUUID } from "node:crypto";
import type { Module } from "../../types.ts";
import { printingMigrations } from "./migrations.ts";
import { registerRoutes } from "./routes.ts";
import { DEFAULT_TEMPLATES } from "./defaults.ts";

export const printingModule: Module = {
  name: "printing",
  permissions: ["printing:use", "printing:admin"],
  migrations: printingMigrations,
  encrypted: [
    { table: "print_jobs", column: "payload_enc" },
    { table: "print_jobs", column: "preview_enc" },
  ],
  routes: registerRoutes,
  init(ctx) {
    const now = new Date().toISOString();
    ctx.db.tx(() => {
      if (!ctx.db.get("SELECT 1 AS x FROM print_templates LIMIT 1")) {
        for (const t of DEFAULT_TEMPLATES) {
          ctx.db.run("INSERT INTO print_templates (id, name, kind, body_json, is_default, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
            randomUUID(), t.name, t.kind, JSON.stringify(t.body), 1, now, now);
        }
      }
      if (!ctx.db.get("SELECT 1 AS x FROM printers LIMIT 1")) {
        ctx.db.run("INSERT INTO printers (id, name, kind, is_default, active, created_at) VALUES (?,?,?,?,?,?)",
          randomUUID(), "Virtual printer", "virtual", 1, 1, now);
      }
    });
  },
};

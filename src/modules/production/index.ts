import type { Module } from "../../types.ts";
import { registerProductionRoutes } from "./routes.ts";

/** SCHEMA IS A CONTRACT: printing reads these tables. */
export const productionMigrations = [
  {
    id: "001_production",
    sql: `
    CREATE TABLE batches (
      id TEXT PRIMARY KEY,
      batch_number TEXT NOT NULL UNIQUE,       -- YYMMDD-CODE-NN, e.g. 261221-ORG-01
      product_slug TEXT NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,               -- units made
      made_on TEXT NOT NULL,                   -- YYYY-MM-DD
      best_before TEXT NOT NULL,               -- YYYY-MM-DD
      notes TEXT,
      voided INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX batches_product ON batches(product_slug, made_on);

    CREATE TABLE order_line_batches (
      id TEXT PRIMARY KEY,
      order_line_id TEXT NOT NULL REFERENCES order_lines(id) ON DELETE CASCADE,
      batch_id TEXT NOT NULL REFERENCES batches(id),
      qty INTEGER NOT NULL,
      packed_by TEXT,
      packed_at TEXT NOT NULL
    );
    CREATE INDEX olb_line ON order_line_batches(order_line_id);
    CREATE INDEX olb_batch ON order_line_batches(batch_id);`,
  },
];

export const productionModule: Module = {
  name: "production",
  permissions: ["production:read", "production:write"],
  migrations: productionMigrations,
  routes: registerProductionRoutes,
};

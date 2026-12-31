import type { Module } from "../../types.ts";
import { ordersDevRoutes, ordersRoutes, registerOrderHooks } from "./routes.ts";

/**
 * SCHEMA IS A CONTRACT: printing and messaging read these tables. Add columns freely,
 * but do not rename or drop the ones below without updating docs/MODULE_GUIDE.md and dependants.
 */
export const ordersMigrations = [
  {
    id: "001_orders",
    sql: `
    CREATE TABLE customers (
      id TEXT PRIMARY KEY,
      stripe_customer_id TEXT,
      name_enc TEXT NOT NULL,        -- aad: customers.name.<id>
      email_enc TEXT,                -- aad: customers.email.<id>
      email_bi TEXT,                 -- crypto.blindIndex("customers.email", email)
      phone_enc TEXT,                -- aad: customers.phone.<id>
      phone_bi TEXT,                 -- crypto.blindPhone("customers.phone", phone)
      created_at TEXT NOT NULL
    );
    CREATE INDEX customers_email_bi ON customers(email_bi);
    CREATE INDEX customers_phone_bi ON customers(phone_bi);
    CREATE UNIQUE INDEX customers_stripe ON customers(stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;

    CREATE TABLE orders (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,          -- displayed as BS-<number>, starts at 1001
      external_id TEXT UNIQUE,                 -- Stripe checkout session / invoice id
      source TEXT NOT NULL,                    -- checkout | invoice | manual
      customer_id TEXT NOT NULL REFERENCES customers(id),
      payment_status TEXT NOT NULL,            -- paid | unpaid | draft | void
      fulfilment TEXT NOT NULL,                -- pickup | delivery
      status TEXT NOT NULL DEFAULT 'new',      -- new | packing | ready | completed | cancelled
      address_enc TEXT,                        -- aad: orders.address.<id>
      notes_enc TEXT,                          -- aad: orders.notes.<id>
      delivery_fee_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL,
      hosted_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX orders_status ON orders(status);
    CREATE INDEX orders_customer ON orders(customer_id);
    CREATE INDEX orders_created ON orders(created_at);

    CREATE TABLE order_lines (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      product_slug TEXT NOT NULL,
      name TEXT NOT NULL,
      variant_name TEXT,
      options_json TEXT,
      qty INTEGER NOT NULL,
      unit_cents INTEGER NOT NULL
    );
    CREATE INDEX order_lines_order ON order_lines(order_id);`,
  },
];

export const ordersModule: Module = {
  name: "orders",
  permissions: ["orders:read", "orders:write", "orders:pay", "orders:complete", "orders:pack"],
  migrations: ordersMigrations,
  encrypted: [
    { table: "customers", column: "name_enc" },
    { table: "customers", column: "email_enc" },
    { table: "customers", column: "phone_enc" },
    { table: "orders", column: "address_enc" },
    { table: "orders", column: "notes_enc" },
  ],
  routes: ordersRoutes,
  devRoutes: ordersDevRoutes,
  hooks: registerOrderHooks,
};

# Architecture

One codebase, one package, one Node process and one SQLite file. The server runs TypeScript directly; only the UI is built, into static files the same server serves. It is maintained by one person, so prefer fewer layers over flexibility nobody uses yet.

```
browser  ──HTTPS──▶  Hono app
                      ├─ security headers, host split, body limits
                      ├─ session (cookie or Bearer) + CSRF origin check
                      ├─ /api/*   JSON routes (zod-validated, permission-checked)
                      ├─ /hooks/* signature-verified webhooks
                      └─ the UI (dist/, built from src/ui and src/features/*/ui)
                    modules: core · orders · production · printing · messaging
                    providers: payments (Stripe stub) · messenger (Messenger stub)
                    node:sqlite (WAL)  +  field-level encryption (src/crypto.ts)
```

## Layout

```
src/
  app.ts server.ts db.ts auth.ts crypto.ts http.ts ...   server core
  features/<name>/        one folder per feature: core, orders, production, printing, messaging
    routes.ts             the feature's API routes, as a typed map
    schemas.ts            zod response schemas, and the types the UI uses
    service.ts ...        logic
    ui/                   the feature's pages (browser code)
  ui/                     app shell, shared components, API client (browser code)
```

**Browser code** is anything under `src/ui/` or `src/features/<name>/ui/`. It may `import type` from server files, never code: `pnpm build` and `pnpm dev` fail if it does.

## How the UI gets its types

Each feature returns its routes as an object keyed by method and path (`"GET /api/orders/{id}": route({ ... })`). `src/features/index.ts` joins them into one `Api` type, and the client in `src/ui/api/` reads paths, parameters, bodies and responses from it. Nothing is generated: change a route's schema and every page that uses it wrongly fails `pnpm typecheck`.

## Layers

| File | Role |
|---|---|
| `src/config.ts` | environment, keys, feature flags |
| `src/db.ts` | SQLite wrapper, transactions, per-module migrations, online snapshots |
| `src/crypto.ts` | envelope encryption, blind indexes, scrypt passwords, TOTP, backup encryption |
| `src/auth.ts` | users, sessions, lockout, TOTP enrolment |
| `src/audit.ts` | append-only, hash-chained audit log |
| `src/http.ts` | `route` and `mountRoutes`: permissions, validation, response checks |
| `src/roles.ts` | role → permission patterns |
| `src/providers/` | third-party interfaces and stubs |
| `src/features/*` | features |
| `src/dev.ts` | `pnpm dev` only: serves the UI from source through Vite |

## Adding a feature

1. Create `src/features/<name>/index.ts` exporting a `Module` (`name`, `permissions`, `migrations`, `routes`, optional `devRoutes`, `hooks`, `init`, `encrypted`).
2. In `src/features/index.ts`, add it to `featureModules` and its routes to the `Api` type.
3. Grant its permissions to roles in `src/roles.ts`.
4. Add tests. See [MODULE_GUIDE.md](MODULE_GUIDE.md).

Pages go in `src/features/<name>/ui/index.ts` and are discovered automatically. See [UI_GUIDE.md](UI_GUIDE.md).

Removing a feature is the reverse. Tables stay in the file until you drop them deliberately.

## Clients

The UI is the only client. It is a TypeScript single-page app built with SolidJS 2.0 and Vite, with no third-party scripts. The API is private to it, so routes can change freely as long as `pnpm typecheck` passes. Login also returns a token usable as `Authorization: Bearer`, which the tests rely on.

## Data model (core tables)

`customers` (encrypted name/email/phone + blind indexes) · `orders` · `order_lines` · `batches` · `order_line_batches` · `print_templates` · `printers` · `print_jobs` · `conversations` · `messages` · `users` · `sessions` · `audit_log` · `webhook_events`.

Stripe owns **payment**; the back office owns **fulfilment** (status, pickup/delivery, packing, batches).

## Providers (stubs)

`PaymentsProvider` and `MessengerProvider` in `src/providers/types.ts`. The stubs keep state in memory, accept correctly signed webhooks (Stripe `t=,v1=` scheme and Meta `sha256=` scheme) and expose `buildWebhook` / `buildInbound` helpers for tests and the `/api/dev/*` routes. To go live, implement the interface against the real API and select it in `src/providers/index.ts`; `config.ts` currently refuses any `PROVIDERS` value except `stub` so nothing silently half-works.

## Not built yet

Real Stripe and Messenger adapters, Messenger message templates / one-time notifications outside the window, passkeys (WebAuthn), whole-file database encryption (SQLite cipher build), customer-facing storefront hand-off (the storefront still creates Stripe sessions itself; the back office picks them up by sync or webhook).

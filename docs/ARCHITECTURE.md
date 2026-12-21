# Architecture

One Node process (no build step) and one SQLite file, plus a statically built web client.

```
clients (web PWA, iOS/Android shells)  ──HTTPS──▶  Hono app
                                                    ├─ security headers, host split, body limits
                                                    ├─ session (cookie or Bearer) + CSRF origin check
                                                    ├─ /api/*   JSON routes (zod-validated, permission-checked)
                                                    ├─ /hooks/* signature-verified webhooks
                                                    └─ static web client (web/dist, built from web/)
                                                  modules: core · orders · production · printing · messaging
                                                  providers: payments (Stripe stub) · messenger (Messenger stub)
                                                  node:sqlite (WAL)  +  field-level encryption (src/crypto.ts)
```

## Layers

| File | Role |
|---|---|
| `src/config.ts` | environment, keys, feature flags |
| `src/db.ts` | SQLite wrapper, transactions, per-module migrations, online snapshots |
| `src/crypto.ts` | envelope encryption, blind indexes, scrypt passwords, TOTP, backup encryption |
| `src/auth.ts` | users, sessions, lockout, TOTP enrolment |
| `src/audit.ts` | append-only, hash-chained audit log |
| `src/http.ts` | `Router`: validation, permissions, OpenAPI generation |
| `src/roles.ts` | role → permission patterns |
| `src/providers/` | third-party interfaces and stubs |
| `src/modules/*` | features |

## Adding a module

1. Create `src/modules/<name>/index.ts` exporting a `Module` (`name`, `permissions`, `migrations`, `routes`, optional `hooks`, `init`, `encrypted`).
2. Add it to `src/modules/index.ts`.
3. Grant its permissions to roles in `src/roles.ts`.
4. Add tests. See [MODULE_GUIDE.md](MODULE_GUIDE.md).

Removing a module is the reverse. Tables stay in the file until you drop them deliberately.

## Clients

The API is the product. `GET /api/openapi.json` describes every route, so typed clients for iOS, Android or other tools can be generated from it. The web client (`web/`) is a TypeScript single-page app built with SolidJS 2.0 and Vite. Its API types are generated from that OpenAPI document (`npm run api-types`), so a change to a route's zod schema is a compile error in the UI. It ships no third-party scripts and builds to static files that this server serves; see `web/CONVENTIONS.md`. Native apps authenticate with the Bearer token returned by `/api/auth/login`.

## Data model (core tables)

`customers` (encrypted name/email/phone + blind indexes) · `orders` · `order_lines` · `batches` · `order_line_batches` · `print_templates` · `printers` · `print_jobs` · `conversations` · `messages` · `users` · `sessions` · `audit_log` · `webhook_events`.

Stripe owns **payment**; the back office owns **fulfilment** (status, pickup/delivery, packing, batches).

## Providers (stubs)

`PaymentsProvider` and `MessengerProvider` in `src/providers/types.ts`. The stubs keep state in memory, accept correctly signed webhooks (Stripe `t=,v1=` scheme and Meta `sha256=` scheme) and expose `buildWebhook` / `buildInbound` helpers for tests and the `/api/dev/*` routes. To go live, implement the interface against the real API and select it in `src/providers/index.ts`; `config.ts` currently refuses any `PROVIDERS` value except `stub` so nothing silently half-works.

## Not built yet

Real Stripe and Messenger adapters, Messenger message templates / one-time notifications outside the window, passkeys (WebAuthn), whole-file database encryption (SQLite cipher build), customer-facing storefront hand-off (the storefront still creates Stripe sessions itself; the back office picks them up by sync or webhook).

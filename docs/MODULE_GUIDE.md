# Module guide

The back office is a modular monolith: one Node process, one SQLite file. Each feature is a **module**: a folder under `src/features/<name>/` exporting a `Module` (see `src/types.ts`), registered with one line in `src/features/index.ts`.

Stack: Node 26 (type stripping, no server build step), Hono, Zod, `node:sqlite`, `node:test`. Do not add dependencies.

## Rules every module follows

1. **Imports use the `.ts` extension** (`import { x } from "../../http.ts"`) and `import type` for types. No enums, no constructor parameter properties (erasable syntax only). `pnpm exec tsc --noEmit` must stay clean.
2. **Routes** are entries in the object returned by `<name>Routes(ctx)` in `routes.ts`, keyed by method and full path with `{param}` placeholders: `"GET /api/orders/{id}": route({ perm, params?, query?, body?, response, status?, handler })`. `perm` is a permission string (see `src/roles.ts`), `"session"` (any logged-in user) or `null` (public; only for login). Throw `HttpError` helpers (`notFound`, `conflict`, `badRequest`, `forbidden`) for expected errors. Handlers return plain objects (JSON) or a `Response`. Zod validates input; validation errors become 400 automatically. **Always declare `query` and `response`**: the UI's types come from them, and outside production a handler that returns something else fails with `response_contract_violation`.
3. **Personal data is encrypted per field** using `ctx.crypto`:
   - `ctx.crypto.encrypt(value, "table.column.<rowId>")` / `decrypt(envelope, sameAad)`. The AAD must be exactly `table.column.rowId` so ciphertext cannot be moved between rows. Generate the row id (`randomUUID()`) **before** inserting.
   - Exact-match lookup: store `ctx.crypto.blindIndex("table.column", value)` (or `blindPhone`) in a `_bi` column and query on it. No `LIKE` on encrypted data; for name search, decrypt and filter in memory.
   - List every encrypted column in `Module.encrypted` so key rotation finds it. **Convention: the AAD column part is the column name without `_enc`** (`name_enc` in table `customers` for row `X` uses AAD `customers.name.X`); `scripts/rotate-key.ts` relies on it.
   - Personal data means names, emails, phones, addresses, free-text notes, message bodies, PSIDs, rendered print payloads. Never put any of it in logs, audit `detail`, error messages or URLs.
4. **Audit**: call `ctx.audit.record({ userId, action, entity, entityId, detail })` for every state change **and for every read of customer personal data** (e.g. `order.view`). `detail` holds ids/statuses/counts only.
5. **Migrations**: `{ id: "001_x", sql }` entries, never edited once committed (append new ones). A module may only reference tables of modules registered before it (order: orders, production, printing, messaging).
6. **Transactions**: wrap multi-statement writes in `ctx.db.tx(() => { ... })`.
7. **Third parties are stubbed.** Use `ctx.providers.payments` (Stripe stand-in) and `ctx.providers.messenger` (Messenger stand-in); interfaces in `src/providers/types.ts`. Never call the network. Webhook signature checks are real (`src/webhook-signatures.ts`).
8. **Webhooks** go in `Module.hooks(ctx, app)` under `/hooks/...`: read the raw body with `await c.req.text()`, verify the signature **before parsing**, reject with 401 on failure, and be idempotent via the `webhook_events(source, event_id)` table (`INSERT OR IGNORE`, check `changes`).
9. **Dev-only helper routes** (simulate a Stripe/Messenger event) live under `/api/dev/...` in a separate `<name>DevRoutes(ctx)` map, set as `Module.devRoutes`. They are never mounted in production.
10. **Events**: `await ctx.events.emit("order.status_changed", { orderId, from, to })`. Handlers must not be required for correctness.
11. **Tests** use `node:test` and the helpers in `test/helpers.ts` (`testApp()`, `loggedIn(built, role)`; `built.ctx.providers.payments`/`messenger` are the stub instances, cast to `StubPayments`/`StubMessenger` to use `buildWebhook`/`buildInbound`). Put tests in `src/features/<name>/<name>.test.ts`. Cover: happy path, permissions (e.g. a `packer` is denied writes), validation, idempotency, and that personal data is not present in plaintext in the raw table rows.
12. **The UI** lives in the feature's `ui/` folder and follows [UI_GUIDE.md](UI_GUIDE.md). It may only `import type` from the files covered here. Export the types it needs from `schemas.ts`.

## Shared building blocks

- `src/catalog.ts`: product catalogue (`CATALOG`, `findProduct`).
- `src/features/orders/service.ts` (written by the orders module): `createManualOrder`, `getOrderForRender`, etc. A later module may import an earlier module's `service.ts`, never the reverse.
- IDs are `randomUUID()` strings. Timestamps are ISO-8601 strings. Money is integer cents (AUD).

## Table contracts

See `src/features/orders/index.ts` and `src/features/production/index.ts` for the exact SQL of `customers`, `orders`, `order_lines`, `batches`, `order_line_batches`. Other modules read these tables but never write them except through the owning module's service.

## Module specs

### orders (`orders:*`)

- Customers: created from Stripe data or manual orders; deduplicate by `stripe_customer_id`, else email blind index.
- Order numbers: sequential, first is 1001, shown as `BS-1001`.
- `POST /orders/sync`: pull `providers.payments.listRecentOrders()` and upsert by `external_id` (idempotent; updates payment status of existing orders; never overwrites local `status`).
- `POST /hooks/stripe`: verify via `providers.payments.parseWebhook(rawBody, headers)` (401 on failure), idempotent on event id, upsert the order, emit `order.created`/`order.paid`.
- `GET /orders` filters: `status`, `payment` (payment_status), `fulfilment`, `q` (order number like `BS-1001`/`1001`, exact email or phone via blind index, else customer name substring by decrypting), `limit`/`offset`. Returns lines count and customer name.
- `GET /orders/:id`: full order with customer, lines, and packed batches per line. Audit `order.view`.
- `POST /orders` (manual order): customer (name, email, phone), fulfilment, address (required for delivery), lines `{productSlug, variantId?, qty}` priced from the catalogue server-side, optional notes. Creates a draft invoice through the payments provider and a local order (`source: "manual"`, `payment_status: "draft"`). Delivery fee: use a `config/delivery` helper with a fixed table of postcodes -> fee (copy 5115 -> 1000 style fees into `src/features/orders/delivery.ts`; unknown postcode = invoice-only, fee 0).
- `POST /orders/:id/finalize` (draft -> unpaid, stores hosted_url), `POST /orders/:id/mark-paid` (`orders:pay`; must be `unpaid`, else 409; marks paid out-of-band at the provider).
- `PATCH /orders/:id` change `fulfilment`, `address`, `notes` (not after completed).
- `POST /orders/:id/status` `{status}`: allowed transitions new->packing->ready->completed; cancel from new/packing/ready; completed requires `payment_status = "paid"` (409 `unpaid` otherwise) and `orders:complete`; moving to `ready`/`completed` for a packed order is allowed even if some lines have no batch, but responses include `unpackedLines`. Sets `completed_at`. Emit `order.status_changed`.
- `GET /customers?q=` and `GET /customers/:id` (with their orders). Audit views.
- `GET /catalog` returns the catalogue (any logged-in user).
- `src/features/orders/service.ts` exports the functions other modules need (create manual order, load an order with decrypted fields for rendering, find/create customer).
- Dev: `POST /api/dev/orders/simulate-checkout` builds a signed Stripe webhook via the stub and delivers it to the hook handler internally.

### production (`production:*`, `orders:pack`)

- `GET /batches` (filters `product`, `from`, `to`, `q` batch number), `GET /batches/:id` (includes which order lines/orders received it, `quantity`, `allocated`, `remaining`), `POST /batches` `{productSlug, quantity, madeOn?, bestBefore, notes?}`. Batch number is generated server-side: `YYMMDD-<catalog code>-<NN>` where NN counts batches for that product that day (01, 02…); retry on unique violation. `POST /batches/:id/void` (no allocations allowed, else 409).
- Packing: `POST /orders/:orderId/lines/:lineId/pack` `{batchId, qty}` (permission `orders:pack`): batch product must equal the line product (409 `wrong_product`), qty cannot exceed line qty minus already packed (409), cannot exceed batch remaining (409), batch must not be voided. `DELETE /orders/:orderId/lines/:lineId/pack/:allocationId` to undo (not after the order is completed). Setting an order's status to `packing` should happen automatically on the first allocation if it is `new` (use the orders service).
- `GET /traceability/batch/:batchNumber`: every order, customer name and contact (decrypted, **audited** as `batch.trace`) that received the batch, for recalls.
- Production summary `GET /production/summary`: units made per product for the last 30 days and open demand (sum of qty on orders not completed/cancelled) vs unallocated stock.

### printing (`printing:use` to print/preview, `printing:admin` for templates and printers)

Tables: `print_templates`, `printers`, `print_jobs` (create in your migration). Rendered tickets contain customer data, so store `print_jobs.payload_enc` (the ESC/POS bytes, base64, encrypted) and `preview_enc` (plain-text preview, encrypted), aad `print_jobs.payload.<id>` / `print_jobs.preview.<id>`; list them in `encrypted`.

Template format (JSON in `print_templates.body_json`): `{ "widthChars": 42, "blocks": [ ... ] }` where each block is one of:
`{type:"text", text, align?:"left|center|right", bold?, size?:"normal|wide|tall|double", invert?}`, `{type:"line", char?}`, `{type:"kv", left, right}` (left text, right text padded to width), `{type:"each", over:"lines", block:[...]}` (repeat child blocks for each element of a list in the data), `{type:"qr", data}`, `{type:"barcode", data}` (CODE128), `{type:"feed", lines}`, `{type:"cut"}`. Text supports `{{path.to.value}}` substitution (HTML-agnostic; plain text) and `{{money x}}` style helpers are not needed: pre-format money in the data builder (`totalFormatted`, `unitFormatted`).

Data builders (one per `kind`): `order` (order ticket: number, customer name/phone, fulfilment, address, lines with qty/name/variant/options, packed batch numbers, notes, totals, payment status), `delivery` (run-sheet slip: number, customer name, phone, address, items summary, notes, payment status), `pickup` (collection slip: number, customer name, items, payment status, ready time), `batch` (batch label: batch number, product name, made on, best before, quantity, QR/barcode of batch number). Read from the orders/production tables directly and decrypt fields using the AAD rules.

Rendering produces **three outputs from one template**: ESC/POS bytes (init `ESC @`, text with alignment `ESC a n`, bold `ESC E n`, size `GS ! n`, invert `GS B n`, QR via `GS ( k`, barcode `GS k`, feed `ESC d n`, partial cut `GS V 66 3`; CP437/ASCII-safe: replace unsupported characters such as `é` -> `e`, curly quotes, `×`), a plain-text preview, and an HTML preview string (escaped; monospace). Write the encoder yourself (no dependency).

Printers (`printers`): `kind` = `virtual` (stores the job, shown on screen), `network` (raw TCP, default port 9100, short connect/write timeout; job `sent` or `failed` with a non-PII error class), `ble` (browser/native client delivers: job stays `queued` and the client fetches `GET /print/jobs/:id/bytes` (application/octet-stream) then `POST /print/jobs/:id/ack {ok}`). Validate `network` hosts: reject loopback-by-name tricks only if they are not private-LAN addresses is NOT required, but require a valid IPv4/hostname and port 1-65535.

Routes: templates CRUD (`GET/POST /print/templates`, `GET/PUT/DELETE /print/templates/:id`, validate `body_json` with Zod), printers CRUD, `POST /print/preview` `{templateId | template, kind, entityId}` -> `{text, html, escposBase64}`, `POST /print/jobs` `{templateId?, kind, entityId, printerId?, copies?}`, `GET /print/jobs`, `GET /print/jobs/:id` (with preview), `GET /print/jobs/:id/bytes`, `POST /print/jobs/:id/ack`, `POST /print/jobs/:id/reprint`. Audit `print.job` with ids only. `init` seeds four default templates (one per kind, 42 columns) and one virtual printer "Virtual printer" if none exist. Test the network printer path against a local `node:net` server on port 0.

### messaging (`messaging:use`)

Tables: `conversations`, `messages` (your migration). Encrypt PSID (`conversations.psid.<id>` plus blind index `psid_bi`), display name, message bodies (`messages.body.<id>`). Window rule: open for 24 h after `last_inbound_at`, 7 days if the latest inbound came from an ad (`from_ad`); outside the window `POST .../messages` returns 409 `window_closed` with `{closedAt}` unless sending a template (templates are out of scope: return the 409).

Routes: `GET /conversations` (sorted by last activity, `unread` counts, window status, linked customer name), `GET /conversations/:id` (messages oldest first; marks read; audit `conversation.view`), `POST /conversations/:id/messages` `{text, buttons?[{title,url}]}`, `POST /conversations/:id/link-customer` `{customerId}` (also `DELETE`), `GET /conversations/:id/suggest-customers` (match by display name substring among customers), `POST /conversations/:id/create-order` (same body as manual order creation, via the orders service; links customer, returns order) and `POST /conversations/:id/send-invoice` `{orderId}` (finalises the order's invoice if draft, then sends the hosted payment URL as a button message; 409 if the window is closed). Webhooks: `GET /hooks/messenger` (challenge via `providers.messenger.verifyChallenge`) and `POST /hooks/messenger` (verify signature on raw body first, idempotent by message id, upsert conversation, store inbound message, fetch profile name once). Dev: `POST /api/dev/messenger/inbound {psid, text, fromAd?}` runs a signed payload through the real hook handler. Retention: `purgeOldMessages(ctx, days)` deletes messages older than `MESSAGE_RETENTION_DAYS` (default 365), run at init and daily on an unref'd timer; export it for tests.

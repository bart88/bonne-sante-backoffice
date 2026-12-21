# Bonne Santé Back Office

A small, modular, encrypted back office for the Bonne Santé storefront.

| Module | What it does |
|---|---|
| **orders** | Orders from Stripe (checkout and invoices) or created by staff; pickup or delivery; mark draft invoices paid; complete orders |
| **production** | Batches with generated batch numbers, packing (tie batches to order lines), recall traceability |
| **printing** | Ticket templates (order, delivery, pickup, batch label), ESC/POS rendering, printers (virtual, network, Bluetooth via client) |
| **messaging** | Facebook Messenger inbox, 24-hour window handling, create an order from a chat and send the payment link |

**Status:** every third-party integration (Stripe, Messenger) is a *stub* behind an interface in `src/providers/`. Signature verification is real; network calls are not made. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

Requires Node 26 LTS (pinned in `package.json` via Volta).

```bash
npm install
npm --prefix web install && npm run web:build      # the web client (SolidJS + TypeScript + Vite)
node scripts/create-user.ts --email you@example.com --name "You" --role owner   # prints a one-time password
npm run dev            # http://127.0.0.1:8787
```

Or load demo data (a dev owner, sample orders, batches and a Messenger chat; credentials are written to `.dev-credentials`):

```bash
npm run seed
```

In development the keys are generated into `.data/` (git-ignored). In production they must come from the environment: run `npm run keygen`.

## Commands

| Command | Purpose |
|---|---|
| `npm start` / `npm run dev` | run the server |
| `npm test` | all tests (`node:test`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run seed` | demo data (dev only) |
| `npm run backup` / `npm run restore` | encrypted snapshots, see [docs/OPERATIONS.md](docs/OPERATIONS.md) |
| `npm run keygen` | generate the two secret keys |
| `npm run web:build` | build the web client into `web/dist` (served by the server) |
| `npm run web:dev` | web client with hot reload on :5173, proxying the API on :8787 |
| `npm run web:typecheck` | typecheck the web client |
| `npm run api-types` | regenerate `web/src/api/schema.d.ts` from the server's zod schemas |

## Docs

- [Architecture](docs/ARCHITECTURE.md): layers, data model, how a module plugs in
- [Security](docs/SECURITY.md): threat model, encryption, auth, what is and isn't protected
- [Operations](docs/OPERATIONS.md): deploy (Fly, Docker, VPS), backups, key rotation, upgrades
- [Module guide](docs/MODULE_GUIDE.md): rules for writing a module
- [Web client conventions](web/CONVENTIONS.md): SolidJS 2.0 patterns, layout and rules for the UI
- API reference: `GET /api/openapi.json` when logged in

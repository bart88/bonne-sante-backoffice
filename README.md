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

Requires Node 26 LTS and pnpm 10 (both pinned in `package.json` via Volta).

```bash
pnpm install
pnpm --dir web install && pnpm web:build      # the web client (SolidJS + TypeScript + Vite)
node scripts/create-user.ts --email you@example.com --name "You" --role owner   # prints a one-time password
pnpm dev            # http://127.0.0.1:8787
```

Or load demo data (a dev owner, sample orders, batches and a Messenger chat; credentials are written to `.dev-credentials`):

```bash
pnpm seed
```

In development the keys are generated into `.data/` (git-ignored). In production they must come from the environment: run `pnpm keygen`.

## Commands

| Command | Purpose |
|---|---|
| `pnpm start` / `pnpm dev` | run the server |
| `pnpm test` | all tests (`node:test`) |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm seed` | demo data (dev only) |
| `pnpm backup` / `pnpm restore` | encrypted snapshots, see [docs/OPERATIONS.md](docs/OPERATIONS.md) |
| `pnpm keygen` | generate the two secret keys |
| `pnpm web:build` | build the web client into `web/dist` (served by the server) |
| `pnpm web:dev` | web client with hot reload on :5173, proxying the API on :8787 |
| `pnpm web:typecheck` | typecheck the web client |
| `pnpm api-types` | regenerate `web/src/api/schema.d.ts` from the server's zod schemas (install `tools/api-types` first) |

## Docs

- [Architecture](docs/ARCHITECTURE.md): layers, data model, how a module plugs in
- [Security](docs/SECURITY.md): threat model, encryption, auth, what is and isn't protected
- [Operations](docs/OPERATIONS.md): deploy (Fly, Docker, VPS), backups, key rotation, upgrades
- [Module guide](docs/MODULE_GUIDE.md): rules for writing a module
- [Web client conventions](web/CONVENTIONS.md): SolidJS 2.0 patterns, layout and rules for the UI
- API reference: `GET /api/openapi.json` when logged in

# Security

Goal: if someone copies the database file or a backup, they learn nothing readable about customers.

## What is encrypted

Every personal field is encrypted individually with AES-256-GCM using a fresh random data key per value; the data key is wrapped by a key-encryption key derived from `BACKOFFICE_MASTER_KEY`. Ciphertext is bound to `table.column.rowId` (AAD), so a value cannot be moved to another row. Encrypted: customer names, emails, phones; order addresses and notes; user emails, names and TOTP secrets; Messenger PSIDs, display names and message bodies; rendered print payloads.

Searchable lookups use blind indexes (truncated HMAC-SHA256 under a separate key): exact email, phone, PSID. They reveal which rows share a value, nothing else. Name search decrypts in memory.

Not encrypted (not personal): order numbers, statuses, product lines, totals, batch numbers, timestamps.

## Keys

| Key | Purpose | Rotation |
|---|---|---|
| `BACKOFFICE_MASTER_KEY` | wraps data keys | `scripts/rotate-key.ts` re-wraps in place, no data re-encryption |
| `BACKOFFICE_STATIC_KEY` | blind indexes, session-token hashes, audit chain, password pepper, backups | **Do not rotate casually**: it would invalidate passwords, blind indexes and old backups |

Keep both in a secret manager, apart from the database and from backups. Losing the static key loses backups.

## Authentication

scrypt (N=2^15) with a pepper; minimum 12 characters; per-IP+email rate limiting and per-account lockout; constant-ish timing for unknown users; TOTP (RFC 6238) with replay protection, enforced for owner and manager when `REQUIRE_TOTP` is on (a session without 2FA is restricted until enrolment); opaque session tokens stored only as keyed hashes; cookies are `HttpOnly; SameSite=Strict` (`Secure` in production); cookie-authenticated writes also require a same-origin `Origin`. Native apps use `Authorization: Bearer`.

Roles: owner, manager, staff, packer (see `src/roles.ts`).

## Web hardening

CSP `default-src 'self'` with no inline script or style, `frame-ancestors 'none'`, `nosniff`, `no-referrer`, HSTS in production, `Cache-Control: no-store` on API responses, 1 MB body limit, static file serving confined to the built web client (`web/dist`). Optional `ADMIN_HOST` / `HOOKS_HOST` split so webhooks are only reachable on their own hostname.

## Webhooks

Signature verified on the raw body before parsing (Stripe scheme with a 5-minute tolerance; Meta `X-Hub-Signature-256`), constant-time comparison, idempotent on event id.

## Audit

Hash-chained log (`GET /api/audit/verify`). Records state changes and every read of customer personal data. Details never contain personal data.

## Logging

Errors log the error class and a request id only, never messages or payloads.

## Limits (be honest)

- If an attacker controls the running server they can use the keys in memory. Mitigate with a small host, no shell access, and (later) a cloud KMS.
- Whole-file encryption (SQLCipher-style) is not enabled: it needs a native build and protects only against disk theft, which backups already cover (they are encrypted).
- Stripe and Meta hold their own copies of customer data under their own terms.
- Privacy law (Australian Privacy Act, notifiable data breaches) may apply; this document is not legal advice.

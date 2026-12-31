import { z } from "zod";

/** Shared response building blocks. Modules import from here and from their own schemas.ts only. */

/** ISO 8601 timestamp, e.g. 2026-12-21T01:02:03.000Z. */
export const isoDateTime = z.string();
/** Calendar date, YYYY-MM-DD. */
export const isoDay = z.string();
/** Integer cents (AUD). */
export const cents = z.number().int();

/** Response of routes that only acknowledge success. */
export const okResponse = z.object({ ok: z.literal(true) });

/** Offset pagination envelope fields. */
export const pageFields = { total: z.number().int(), limit: z.number().int(), offset: z.number().int() };

/** Error envelope produced by the global error handler. */
export const errorEnvelope = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

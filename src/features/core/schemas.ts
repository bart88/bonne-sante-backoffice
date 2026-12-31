import { z } from "zod";
import { isoDateTime } from "../common-schemas.ts";

export const roleName = z.enum(["owner", "manager", "staff", "packer"]);

/** Staff user as returned by auth.listUsers / createUser / updateUser. */
export const user = z.object({
  id: z.string(), email: z.string(), name: z.string(), role: roleName,
  active: z.boolean(), totpEnabled: z.boolean(), createdAt: isoDateTime, lastLoginAt: isoDateTime.nullable(),
});

/** The brief identity embedded in login and /auth/me. */
export const sessionUser = z.object({ id: z.string(), email: z.string(), name: z.string(), role: roleName });

export const loginResponse = z.object({ token: z.string(), restricted: z.boolean(), user: sessionUser });

export const meResponse = z.object({
  user: sessionUser,
  restricted: z.boolean(),
  totpEnabled: z.boolean(),
  /** Permission patterns of the role, e.g. "orders:*" or "*". */
  permissions: z.array(z.string()),
  /** Names of installed feature modules, e.g. "orders", "printing". */
  modules: z.array(z.string()),
});

export const totpSetupResponse = z.object({ secret: z.string(), uri: z.string() });

export const rolesResponse = z.object({ roles: z.record(z.string(), z.array(z.string())) });

export const usersResponse = z.object({ users: z.array(user) });

/** Row of the audit log as stored (snake_case columns; `detail` is a JSON string). */
export const auditEntry = z.object({
  seq: z.number().int(), ts: isoDateTime, user_id: z.string().nullable(), action: z.string(),
  entity: z.string().nullable(), entity_id: z.string().nullable(), detail: z.string().nullable(),
});

export const auditResponse = z.object({ entries: z.array(auditEntry) });

export const auditVerifyResponse = z.object({ ok: z.boolean(), checked: z.number().int(), brokenAt: z.number().int().optional() });

// ---- types used by the UI ----

export type User = z.output<typeof user>;
export type AuditEntry = z.output<typeof auditEntry>;

import { z } from "zod";
import type { Module } from "../../types.ts";
import { Auth, authMigrations } from "../../auth.ts";
import { auditMigrations } from "../../audit.ts";
import { ROLES, permissionsFor } from "../../roles.ts";
import { buildOpenApi, forbiddenIf } from "./helpers.ts";
import { okResponse } from "../common-schemas.ts";
import * as S from "./schemas.ts";

const roleEnum = S.roleName;

export const COOKIE = "bo_session";

export function createCoreModule(auth: Auth, moduleNames: () => string[]): Module {
  return {
    name: "core",
    permissions: ["users:read", "users:admin", "audit:read"],
    migrations: [...authMigrations, ...auditMigrations],
    encrypted: [
      { table: "users", column: "email_enc" },
      { table: "users", column: "name_enc" },
      { table: "users", column: "totp_secret_enc" },
    ],
    routes(ctx, r) {
      const { audit } = ctx;

      r.add({
        method: "post", path: "/auth/login", perm: null, summary: "Log in with email, password and (if enabled) an authentication code",
        response: S.loginResponse,
        body: z.object({ email: z.string().min(3).max(200), password: z.string().min(1).max(500), totp: z.string().max(10).optional() }),
        handler: async ({ c, body, ip }) => {
          const res = await auth.login(body.email, body.password, body.totp, ip);
          const cookie = [
            `${COOKIE}=${res.token}`, "Path=/", "HttpOnly", "SameSite=Strict",
            `Max-Age=${ctx.config.sessionTtlHours * 3600}`, ...(ctx.config.secureCookies ? ["Secure"] : []),
          ].join("; ");
          c.header("Set-Cookie", cookie);
          // The token is also returned so native clients (iOS/Android) can use a Bearer header instead of cookies.
          return c.json({ token: res.token, restricted: res.restricted, user: { id: res.user.id, email: res.user.email, name: res.user.name, role: res.user.role } });
        },
      });

      r.add({
        method: "post", path: "/auth/logout", perm: "session", summary: "Log out", response: okResponse,
        handler: ({ c, user }) => {
          auth.logout(user.sessionId);
          c.header("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
          audit.record({ userId: user.id, action: "auth.logout", entity: "user", entityId: user.id });
          return { ok: true };
        },
      });

      r.add({
        method: "get", path: "/auth/me", perm: "session", summary: "Current user, permissions and installed modules", response: S.meResponse,
        handler: ({ user }) => ({
          user: { id: user.id, email: user.email, name: user.name, role: user.role },
          restricted: user.restricted,
          totpEnabled: auth.getUser(user.id)!.totpEnabled,
          permissions: permissionsFor(user.role),
          modules: moduleNames(),
        }),
      });

      r.add({
        method: "post", path: "/auth/change-password", perm: "session", summary: "Change your password (ends your other sessions)", response: okResponse,
        body: z.object({ current: z.string(), next: z.string() }),
        handler: async ({ user, body }) => {
          await auth.changePassword(user.id, body.current, body.next, user.sessionId);
          audit.record({ userId: user.id, action: "auth.password_changed", entity: "user", entityId: user.id });
          return { ok: true };
        },
      });

      r.add({
        method: "post", path: "/auth/totp/setup", perm: "session", summary: "Begin two-factor setup; returns the secret and otpauth URI", response: S.totpSetupResponse,
        handler: ({ user }) => auth.startTotp(user.id),
      });

      r.add({
        method: "post", path: "/auth/totp/enable", perm: "session", summary: "Confirm two-factor setup with a code", response: okResponse,
        body: z.object({ code: z.string().length(6) }),
        handler: ({ user, body }) => {
          auth.enableTotp(user.id, body.code);
          audit.record({ userId: user.id, action: "auth.totp_enabled", entity: "user", entityId: user.id });
          return { ok: true };
        },
      });

      r.add({
        method: "get", path: "/roles", perm: "users:read", summary: "Roles and their permission patterns", response: S.rolesResponse,
        handler: () => ({ roles: ROLES }),
      });

      r.add({
        method: "get", path: "/users", perm: "users:read", summary: "List staff users", response: S.usersResponse,
        handler: () => ({ users: auth.listUsers() }),
      });

      r.add({
        method: "post", path: "/users", perm: "users:admin", summary: "Create a staff user", status: 201, response: S.user,
        body: z.object({ email: z.email(), name: z.string().min(1).max(100), role: roleEnum, password: z.string().min(12).max(200) }),
        handler: async ({ user, body }) => {
          const created = await auth.createUser(body);
          audit.record({ userId: user.id, action: "user.create", entity: "user", entityId: created.id, detail: { role: created.role } });
          return created;
        },
      });

      r.add({
        method: "patch", path: "/users/:id", perm: "users:admin", summary: "Update a user (name, role, active, password reset)", response: S.user,
        params: z.object({ id: z.string() }),
        body: z.object({
          name: z.string().min(1).max(100).optional(), role: roleEnum.optional(),
          active: z.boolean().optional(), password: z.string().min(12).max(200).optional(),
        }),
        handler: async ({ user, params, body }) => {
          forbiddenIf(params.id === user.id && (body.role !== undefined || body.active === false), "You cannot change your own role or deactivate yourself");
          const updated = await auth.updateUser(params.id, body);
          audit.record({
            userId: user.id, action: "user.update", entity: "user", entityId: params.id,
            detail: { fields: Object.keys(body) },
          });
          return updated;
        },
      });

      r.add({
        method: "post", path: "/users/:id/reset-totp", perm: "users:admin", summary: "Remove a user's two-factor secret", response: okResponse,
        params: z.object({ id: z.string() }),
        handler: ({ user, params }) => {
          auth.resetTotp(params.id);
          audit.record({ userId: user.id, action: "user.reset_totp", entity: "user", entityId: params.id });
          return { ok: true };
        },
      });

      r.add({
        method: "get", path: "/audit", perm: "audit:read", summary: "Recent audit log entries", response: S.auditResponse,
        query: z.object({ limit: z.string().optional(), entity: z.string().optional(), entityId: z.string().optional(), before: z.string().optional() }),
        handler: ({ query }) => ({
          entries: audit.list({ limit: query.limit ? Number(query.limit) : undefined, entity: query.entity, entityId: query.entityId, before: query.before ? Number(query.before) : undefined }),
        }),
      });

      r.add({
        method: "get", path: "/audit/verify", perm: "audit:read", summary: "Verify the audit log hash chain", response: S.auditVerifyResponse,
        handler: () => audit.verify(),
      });

      r.add({
        method: "get", path: "/openapi.json", perm: "session", summary: "OpenAPI description of this API",
        handler: ({ c }) => c.json(buildOpenApi(ctx.app)),
      });
    },
  };
}

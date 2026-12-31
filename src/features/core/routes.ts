import { z } from "zod";
import type { AppContext } from "../../types.ts";
import type { Auth } from "../../auth.ts";
import { buildOpenApi, route } from "../../http.ts";
import { ROLES, permissionsFor } from "../../roles.ts";
import { forbiddenIf } from "./helpers.ts";
import { okResponse } from "../common-schemas.ts";
import * as S from "./schemas.ts";

const roleEnum = S.roleName;

export const COOKIE = "bo_session";

export const coreRoutes = (ctx: AppContext, auth: Auth, moduleNames: () => string[]) => ({
  "POST /api/auth/login": route({
    perm: null, summary: "Log in with email, password and (if enabled) an authentication code",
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
  }),

  "POST /api/auth/logout": route({
    perm: "session", summary: "Log out", response: okResponse,
    handler: ({ c, user }) => {
      auth.logout(user.sessionId);
      c.header("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
      ctx.audit.record({ userId: user.id, action: "auth.logout", entity: "user", entityId: user.id });
      return { ok: true };
    },
  }),

  "GET /api/auth/me": route({
    perm: "session", summary: "Current user, permissions and installed modules", response: S.meResponse,
    handler: ({ user }) => ({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      restricted: user.restricted,
      totpEnabled: auth.getUser(user.id)!.totpEnabled,
      permissions: permissionsFor(user.role),
      modules: moduleNames(),
    }),
  }),

  "POST /api/auth/change-password": route({
    perm: "session", summary: "Change your password (ends your other sessions)", response: okResponse,
    body: z.object({ current: z.string(), next: z.string() }),
    handler: async ({ user, body }) => {
      await auth.changePassword(user.id, body.current, body.next, user.sessionId);
      ctx.audit.record({ userId: user.id, action: "auth.password_changed", entity: "user", entityId: user.id });
      return { ok: true };
    },
  }),

  "POST /api/auth/totp/setup": route({
    perm: "session", summary: "Begin two-factor setup; returns the secret and otpauth URI", response: S.totpSetupResponse,
    handler: ({ user }) => auth.startTotp(user.id),
  }),

  "POST /api/auth/totp/enable": route({
    perm: "session", summary: "Confirm two-factor setup with a code", response: okResponse,
    body: z.object({ code: z.string().length(6) }),
    handler: ({ user, body }) => {
      auth.enableTotp(user.id, body.code);
      ctx.audit.record({ userId: user.id, action: "auth.totp_enabled", entity: "user", entityId: user.id });
      return { ok: true };
    },
  }),

  "GET /api/roles": route({
    perm: "users:read", summary: "Roles and their permission patterns", response: S.rolesResponse,
    handler: () => ({ roles: ROLES }),
  }),

  "GET /api/users": route({
    perm: "users:read", summary: "List staff users", response: S.usersResponse,
    handler: () => ({ users: auth.listUsers() }),
  }),

  "POST /api/users": route({
    perm: "users:admin", summary: "Create a staff user", status: 201, response: S.user,
    body: z.object({ email: z.email(), name: z.string().min(1).max(100), role: roleEnum, password: z.string().min(12).max(200) }),
    handler: async ({ user, body }) => {
      const created = await auth.createUser(body);
      ctx.audit.record({ userId: user.id, action: "user.create", entity: "user", entityId: created.id, detail: { role: created.role } });
      return created;
    },
  }),

  "PATCH /api/users/{id}": route({
    perm: "users:admin", summary: "Update a user (name, role, active, password reset)", response: S.user,
    params: z.object({ id: z.string() }),
    body: z.object({
      name: z.string().min(1).max(100).optional(), role: roleEnum.optional(),
      active: z.boolean().optional(), password: z.string().min(12).max(200).optional(),
    }),
    handler: async ({ user, params, body }) => {
      forbiddenIf(params.id === user.id && (body.role !== undefined || body.active === false), "You cannot change your own role or deactivate yourself");
      const updated = await auth.updateUser(params.id, body);
      ctx.audit.record({
        userId: user.id, action: "user.update", entity: "user", entityId: params.id,
        detail: { fields: Object.keys(body) },
      });
      return updated;
    },
  }),

  "POST /api/users/{id}/reset-totp": route({
    perm: "users:admin", summary: "Remove a user's two-factor secret", response: okResponse,
    params: z.object({ id: z.string() }),
    handler: ({ user, params }) => {
      auth.resetTotp(params.id);
      ctx.audit.record({ userId: user.id, action: "user.reset_totp", entity: "user", entityId: params.id });
      return { ok: true };
    },
  }),

  "GET /api/audit": route({
    perm: "audit:read", summary: "Recent audit log entries", response: S.auditResponse,
    query: z.object({ limit: z.string().optional(), entity: z.string().optional(), entityId: z.string().optional(), before: z.string().optional() }),
    handler: ({ query }) => ({
      entries: ctx.audit.list({ limit: query.limit ? Number(query.limit) : undefined, entity: query.entity, entityId: query.entityId, before: query.before ? Number(query.before) : undefined }),
    }),
  }),

  "GET /api/audit/verify": route({
    perm: "audit:read", summary: "Verify the audit log hash chain", response: S.auditVerifyResponse,
    handler: () => ctx.audit.verify(),
  }),

  "GET /api/openapi.json": route({
    perm: "session", summary: "OpenAPI description of this API",
    handler: ({ c }) => c.json(buildOpenApi(ctx.app)),
  }),
});

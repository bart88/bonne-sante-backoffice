import { randomUUID } from "node:crypto";
import type { AppContext, SessionUser } from "./types.ts";
import { HttpError, badRequest, conflict, notFound } from "./http.ts";
import { generateTotpSecret, randomToken, verifyTotp, totpUri } from "./crypto.ts";
import { ROLES } from "./roles.ts";

const ROLE_NAMES = Object.keys(ROLES);

export const authMigrations = [
  {
    id: "001_users_sessions",
    sql: `CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email_enc TEXT NOT NULL,
      email_bi TEXT NOT NULL UNIQUE,
      name_enc TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      totp_secret_enc TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_last_step INTEGER NOT NULL DEFAULT -1,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      restricted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX sessions_user ON sessions(user_id);
    CREATE TABLE webhook_events (
      source TEXT NOT NULL,
      event_id TEXT NOT NULL,
      received_at TEXT NOT NULL,
      PRIMARY KEY (source, event_id)
    );`,
  },
];

/** In-memory attempt limiter keyed by ip+email. Complements the per-account lockout stored in the database. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private max: number;
  private windowMs: number;
  constructor(max = 8, windowMs = 15 * 60_000) {
    this.max = max;
    this.windowMs = windowMs;
  }
  private recent(key: string, now: number): number[] {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    this.hits.set(key, list);
    return list;
  }
  blocked(key: string, now = Date.now()): boolean {
    return this.recent(key, now).length >= this.max;
  }
  fail(key: string, now = Date.now()): void {
    this.recent(key, now).push(now);
  }
  reset(key: string): void {
    this.hits.delete(key);
  }
}

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  totpEnabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export const MIN_PASSWORD = 12;
const MAX_FAILS = 10;
const LOCK_MS = 15 * 60_000;

export class Auth {
  private ctx: AppContext;
  readonly limiter = new RateLimiter();

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  private get db() { return this.ctx.db; }
  private get crypto() { return this.ctx.crypto; }

  private toRecord(r: any): UserRecord {
    return {
      id: r.id,
      email: this.crypto.decrypt(r.email_enc, `users.email.${r.id}`),
      name: this.crypto.decrypt(r.name_enc, `users.name.${r.id}`),
      role: r.role,
      active: !!r.active,
      totpEnabled: !!r.totp_enabled,
      createdAt: r.created_at,
      lastLoginAt: r.last_login_at,
    };
  }

  private checkPassword(pw: string) {
    if (pw.length < MIN_PASSWORD) throw badRequest(`Password must be at least ${MIN_PASSWORD} characters`, "weak_password");
  }

  listUsers(): UserRecord[] {
    return this.db.all("SELECT * FROM users ORDER BY created_at").map((r) => this.toRecord(r));
  }

  getUser(id: string): UserRecord | null {
    const r = this.db.get("SELECT * FROM users WHERE id = ?", id);
    return r ? this.toRecord(r) : null;
  }

  async createUser(input: { email: string; name: string; role: string; password: string }): Promise<UserRecord> {
    if (!ROLE_NAMES.includes(input.role)) throw badRequest("Unknown role", "bad_role");
    this.checkPassword(input.password);
    const email = input.email.trim().toLowerCase();
    const bi = this.crypto.blindIndex("users.email", email);
    if (this.db.get("SELECT 1 AS x FROM users WHERE email_bi = ?", bi)) throw conflict("A user with that email already exists", "email_taken");
    const id = randomUUID();
    const hash = await this.crypto.hashPassword(input.password);
    this.db.run(
      `INSERT INTO users (id, email_enc, email_bi, name_enc, role, password_hash, created_at) VALUES (?,?,?,?,?,?,?)`,
      id,
      this.crypto.encrypt(email, `users.email.${id}`),
      bi,
      this.crypto.encrypt(input.name.trim(), `users.name.${id}`),
      input.role,
      hash,
      new Date().toISOString(),
    );
    return this.getUser(id)!;
  }

  private activeOwners(excludeId?: string): number {
    const r = this.db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1 AND id != ?", excludeId ?? "",
    );
    return r?.n ?? 0;
  }

  async updateUser(id: string, patch: { name?: string; role?: string; active?: boolean; password?: string }): Promise<UserRecord> {
    const cur = this.getUser(id);
    if (!cur) throw notFound("User not found");
    if (patch.role && !ROLE_NAMES.includes(patch.role)) throw badRequest("Unknown role", "bad_role");
    const losesOwner = cur.role === "owner" && cur.active && ((patch.role && patch.role !== "owner") || patch.active === false);
    if (losesOwner && this.activeOwners(id) === 0) throw conflict("There must always be at least one active owner", "last_owner");
    this.db.tx(() => {
      if (patch.name !== undefined) this.db.run("UPDATE users SET name_enc = ? WHERE id = ?", this.crypto.encrypt(patch.name.trim(), `users.name.${id}`), id);
      if (patch.role !== undefined) this.db.run("UPDATE users SET role = ? WHERE id = ?", patch.role, id);
      if (patch.active !== undefined) this.db.run("UPDATE users SET active = ? WHERE id = ?", patch.active ? 1 : 0, id);
      if (patch.active === false || patch.role !== undefined || patch.password !== undefined) {
        this.db.run("DELETE FROM sessions WHERE user_id = ?", id);
      }
    });
    if (patch.password !== undefined) {
      this.checkPassword(patch.password);
      this.db.run("UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?", await this.crypto.hashPassword(patch.password), id);
    }
    return this.getUser(id)!;
  }

  resetTotp(id: string): void {
    if (!this.getUser(id)) throw notFound("User not found");
    this.db.run("UPDATE users SET totp_secret_enc = NULL, totp_enabled = 0, totp_last_step = -1 WHERE id = ?", id);
    this.db.run("DELETE FROM sessions WHERE user_id = ?", id);
  }

  // ---- login / sessions -------------------------------------------------------

  async login(emailIn: string, password: string, totp: string | undefined, ip: string) {
    const email = emailIn.trim().toLowerCase();
    const key = `${ip}|${email}`;
    if (this.limiter.blocked(key)) throw new HttpError(429, "too_many_attempts", "Too many attempts. Try again later.");
    const bi = this.crypto.blindIndex("users.email", email);
    const row = this.db.get<any>("SELECT * FROM users WHERE email_bi = ?", bi);
    const invalid = () => new HttpError(401, "invalid_credentials", "Invalid email or password");

    if (!row || !row.active) {
      await this.crypto.dummyVerify();
      this.limiter.fail(key);
      throw invalid();
    }
    if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
      throw new HttpError(429, "account_locked", "Account temporarily locked. Try again later.");
    }
    const ok = await this.crypto.verifyPassword(password, row.password_hash);
    const fail = () => {
      this.limiter.fail(key);
      const attempts = row.failed_attempts + 1;
      const lockedUntil = attempts >= MAX_FAILS ? new Date(Date.now() + LOCK_MS).toISOString() : null;
      this.db.run("UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?", lockedUntil ? 0 : attempts, lockedUntil, row.id);
      this.ctx.audit.record({ userId: row.id, action: "auth.login_failed", entity: "user", entityId: row.id });
      return invalid();
    };
    if (!ok) throw fail();

    let usedStep: number | null = null;
    if (row.totp_enabled) {
      if (!totp) throw new HttpError(401, "totp_required", "Enter your authentication code");
      const secret = this.crypto.decrypt(row.totp_secret_enc, `users.totp_secret.${row.id}`);
      usedStep = verifyTotp(secret, totp, Date.now(), row.totp_last_step);
      if (usedStep === null) throw fail();
    }

    this.limiter.reset(key);
    this.db.run(
      "UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, totp_last_step = ? WHERE id = ?",
      new Date().toISOString(), usedStep ?? row.totp_last_step, row.id,
    );
    const restricted = this.ctx.config.requireTotp && !row.totp_enabled && (row.role === "owner" || row.role === "manager");
    const token = this.createSession(row.id, restricted);
    this.ctx.audit.record({ userId: row.id, action: "auth.login", entity: "user", entityId: row.id });
    return { token, user: this.toRecord(row), restricted };
  }

  createSession(userId: string, restricted = false): string {
    const token = randomToken();
    const expires = new Date(Date.now() + this.ctx.config.sessionTtlHours * 3_600_000).toISOString();
    this.db.run(
      "INSERT INTO sessions (id, token_hash, user_id, created_at, expires_at, restricted) VALUES (?,?,?,?,?,?)",
      randomUUID(), this.crypto.hashToken(token), userId, new Date().toISOString(), expires, restricted ? 1 : 0,
    );
    return token;
  }

  resolveSession(token: string): SessionUser | null {
    const row = this.db.get<any>(
      `SELECT s.id AS sid, s.expires_at, s.restricted, u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
      this.crypto.hashToken(token),
    );
    if (!row || !row.active) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) {
      this.db.run("DELETE FROM sessions WHERE id = ?", row.sid);
      return null;
    }
    const rec = this.toRecord(row);
    return { id: rec.id, email: rec.email, name: rec.name, role: rec.role, sessionId: row.sid, restricted: !!row.restricted };
  }

  logout(sessionId: string): void {
    this.db.run("DELETE FROM sessions WHERE id = ?", sessionId);
  }

  purgeExpired(): void {
    this.db.run("DELETE FROM sessions WHERE expires_at < ?", new Date().toISOString());
  }

  async changePassword(userId: string, current: string, next: string, keepSessionId: string) {
    const row = this.db.get<any>("SELECT password_hash FROM users WHERE id = ?", userId);
    if (!row || !(await this.crypto.verifyPassword(current, row.password_hash))) throw new HttpError(401, "invalid_credentials", "Current password is incorrect");
    this.checkPassword(next);
    this.db.run("UPDATE users SET password_hash = ? WHERE id = ?", await this.crypto.hashPassword(next), userId);
    this.db.run("DELETE FROM sessions WHERE user_id = ? AND id != ?", userId, keepSessionId);
  }

  // ---- TOTP enrolment ---------------------------------------------------------

  startTotp(userId: string) {
    const user = this.getUser(userId)!;
    if (user.totpEnabled) throw conflict("Two-factor authentication is already enabled", "totp_already_enabled");
    const secret = generateTotpSecret();
    this.db.run("UPDATE users SET totp_secret_enc = ? WHERE id = ?", this.crypto.encrypt(secret, `users.totp_secret.${userId}`), userId);
    return { secret, uri: totpUri(secret, user.email) };
  }

  enableTotp(userId: string, code: string): void {
    const row = this.db.get<any>("SELECT totp_secret_enc, totp_last_step FROM users WHERE id = ?", userId);
    if (!row?.totp_secret_enc) throw badRequest("Start setup first", "totp_not_started");
    const secret = this.crypto.decrypt(row.totp_secret_enc, `users.totp_secret.${userId}`);
    const step = verifyTotp(secret, code, Date.now(), row.totp_last_step);
    if (step === null) throw badRequest("That code is not valid", "invalid_totp");
    this.db.run("UPDATE users SET totp_enabled = 1, totp_last_step = ? WHERE id = ?", step, userId);
    this.db.run("UPDATE sessions SET restricted = 0 WHERE user_id = ?", userId);
  }
}


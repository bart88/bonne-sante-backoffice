import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

export interface Config {
  env: "development" | "production" | "test";
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  masterKey: Buffer;
  masterKeyId: string;
  /** Stable key for blind indexes, audit chain, password pepper, backups. Required in production. */
  staticKey: Buffer | null;
  oldKeys: Record<string, Buffer>;
  backupKey: Buffer | null;
  secureCookies: boolean;
  sessionTtlHours: number;
  requireTotp: boolean;
  stubProviders: boolean;
  stripeWebhookSecret: string;
  metaAppSecret: string;
  metaVerifyToken: string;
  adminHost: string | null;
  hooksHost: string | null;
  trustProxy: boolean;
}

function b64Key(name: string, value: string): Buffer {
  const buf = Buffer.from(value, "base64");
  if (buf.length !== 32) {
    throw new Error(`${name} must be 32 bytes, base64 encoded (got ${buf.length} bytes). Run: npm run keygen`);
  }
  return buf;
}

function bool(v: string | undefined, dflt: boolean): boolean {
  if (v === undefined || v === "") return dflt;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}

export function loadConfig(
  overrides: Partial<Config> = {},
  env: NodeJS.ProcessEnv = process.env,
): Config {
  const nodeEnv = (env.NODE_ENV ?? "development") as Config["env"];
  const dataDir = overrides.dataDir ?? env.DATA_DIR ?? ".data";
  const isMemory = (overrides.dbPath ?? "") === ":memory:";
  if (!isMemory) mkdirSync(dataDir, { recursive: true });

  let masterKey = overrides.masterKey;
  if (!masterKey) {
    if (env.BACKOFFICE_MASTER_KEY) {
      masterKey = b64Key("BACKOFFICE_MASTER_KEY", env.BACKOFFICE_MASTER_KEY);
    } else if (nodeEnv === "production") {
      throw new Error("BACKOFFICE_MASTER_KEY is required in production (run: npm run keygen)");
    } else if (isMemory) {
      masterKey = randomBytes(32);
    } else {
      // Development convenience only: generate a key file next to the dev database.
      const keyPath = join(dataDir, "dev-master.key");
      if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32).toString("base64"), { mode: 0o600 });
      masterKey = b64Key("dev-master.key", readFileSync(keyPath, "utf8").trim());
    }
  }

  let staticKey = overrides.staticKey ?? null;
  if (!staticKey) {
    if (env.BACKOFFICE_STATIC_KEY) staticKey = b64Key("BACKOFFICE_STATIC_KEY", env.BACKOFFICE_STATIC_KEY);
    else if (nodeEnv === "production") throw new Error("BACKOFFICE_STATIC_KEY is required in production (run: npm run keygen)");
  }

  if (!staticKey && !isMemory && nodeEnv !== "production") {
    const p2 = join(dataDir, "dev-static.key");
    if (!existsSync(p2)) writeFileSync(p2, randomBytes(32).toString("base64"), { mode: 0o600 });
    staticKey = b64Key("dev-static.key", readFileSync(p2, "utf8").trim());
  }

  const oldKeys: Record<string, Buffer> = {};
  for (const part of (env.BACKOFFICE_OLD_KEYS ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const idx = part.indexOf(":");
    if (idx < 1) throw new Error("BACKOFFICE_OLD_KEYS entries must look like kid:base64");
    oldKeys[part.slice(0, idx)] = b64Key(`old key ${part.slice(0, idx)}`, part.slice(idx + 1));
  }

  const providers = env.PROVIDERS ?? "stub";
  if (providers !== "stub") {
    throw new Error(`PROVIDERS=${providers} is not implemented yet. Only "stub" is available.`);
  }

  return {
    env: nodeEnv,
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? "127.0.0.1",
    dataDir,
    dbPath: env.DB_PATH ?? join(dataDir, "backoffice.db"),
    masterKey,
    masterKeyId: env.BACKOFFICE_MASTER_KEY_ID ?? "k1",
    staticKey,
    oldKeys,
    backupKey: env.BACKOFFICE_BACKUP_KEY ? b64Key("BACKOFFICE_BACKUP_KEY", env.BACKOFFICE_BACKUP_KEY) : null,
    secureCookies: nodeEnv === "production",
    sessionTtlHours: Number(env.SESSION_TTL_HOURS ?? 12),
    requireTotp: bool(env.REQUIRE_TOTP, nodeEnv === "production"),
    stubProviders: true,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET ?? "whsec_stub",
    metaAppSecret: env.META_APP_SECRET ?? "stub_app_secret",
    metaVerifyToken: env.META_VERIFY_TOKEN ?? "stub_verify_token",
    adminHost: env.ADMIN_HOST || null,
    hooksHost: env.HOOKS_HOST || null,
    trustProxy: bool(env.TRUST_PROXY, false),
    ...overrides,
  };
}

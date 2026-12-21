import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";

/**
 * Field-level envelope encryption.
 *
 *   plaintext --AES-256-GCM(DEK, aad)--> data
 *   DEK       --AES-256-GCM(KEK, aad)--> wrapped DEK
 *
 * A fresh random DEK is generated per value. `aad` binds the ciphertext to its
 * location (table.column.rowId) so values cannot be swapped between rows.
 * The KEK and all other subkeys are derived from the master key with HKDF, and
 * the master key never lives in the database or in backups.
 *
 * Format:  v1:<keyId>:<b64 wrappedDek>:<b64 data>     (each blob = nonce|ciphertext|tag)
 */

const ALGO = "aes-256-gcm";

function seal(key: Buffer, plaintext: Buffer, aad: string): Buffer {
  const nonce = randomBytes(12);
  const c = createCipheriv(ALGO, key, nonce);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([nonce, ct, c.getAuthTag()]);
}

function open(key: Buffer, blob: Buffer, aad: string): Buffer {
  if (blob.length < 12 + 16) throw new Error("ciphertext too short");
  const nonce = blob.subarray(0, 12);
  const tag = blob.subarray(blob.length - 16);
  const ct = blob.subarray(12, blob.length - 16);
  const d = createDecipheriv(ALGO, key, nonce);
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

function derive(master: Buffer, info: string): Buffer {
  return Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), info, 32));
}

export class Crypto {
  readonly keyId: string;
  private kek: Buffer;
  private oldKeks = new Map<string, Buffer>();
  private blindKey: Buffer;
  private tokenKey: Buffer;
  private auditKey: Buffer;
  private pepper: Buffer;
  readonly backupKey: Buffer;

  /**
   * masterKey wraps the per-value data keys and CAN be rotated cheaply (see rewrap / scripts/rotate-key.ts).
   * staticKey derives everything that must stay stable across rotations: blind indexes, session token
   * hashes, the audit MAC chain, the password pepper and backups. If omitted it is derived from the
   * master key, which is only safe if you never rotate the master key (dev and tests).
   */
  constructor(
    masterKey: Buffer, keyId = "k1", oldKeys: Record<string, Buffer> = {},
    backupKey: Buffer | null = null, staticKey: Buffer | null = null,
  ) {
    if (masterKey.length !== 32) throw new Error("master key must be 32 bytes");
    if (staticKey && staticKey.length !== 32) throw new Error("static key must be 32 bytes");
    this.keyId = keyId;
    this.kek = derive(masterKey, "bonne-sante/kek/v1");
    const root = staticKey ?? masterKey;
    this.blindKey = derive(root, "bonne-sante/blind-index/v1");
    this.tokenKey = derive(root, "bonne-sante/session-token/v1");
    this.auditKey = derive(root, "bonne-sante/audit-chain/v1");
    this.pepper = derive(root, "bonne-sante/password-pepper/v1");
    this.backupKey = backupKey ?? derive(root, "bonne-sante/backup/v1");
    for (const [kid, k] of Object.entries(oldKeys)) this.oldKeks.set(kid, derive(k, "bonne-sante/kek/v1"));
  }

  private kekFor(kid: string): Buffer {
    if (kid === this.keyId) return this.kek;
    const k = this.oldKeks.get(kid);
    if (!k) throw new Error(`no key available for key id "${kid}"`);
    return k;
  }

  encrypt(plaintext: string, aad: string): string {
    const dek = randomBytes(32);
    const data = seal(dek, Buffer.from(plaintext, "utf8"), aad);
    const wrapped = seal(this.kek, dek, "dek:" + aad);
    return `v1:${this.keyId}:${wrapped.toString("base64")}:${data.toString("base64")}`;
  }

  decrypt(envelope: string, aad: string): string {
    const [v, kid, wrapped, data] = envelope.split(":");
    if (v !== "v1" || !kid || !wrapped || !data) throw new Error("malformed ciphertext");
    const dek = open(this.kekFor(kid), Buffer.from(wrapped, "base64"), "dek:" + aad);
    return open(dek, Buffer.from(data, "base64"), aad).toString("utf8");
  }

  encryptOpt(plaintext: string | null | undefined, aad: string): string | null {
    return plaintext === null || plaintext === undefined || plaintext === "" ? null : this.encrypt(plaintext, aad);
  }

  decryptOpt(envelope: string | null | undefined, aad: string): string | null {
    return envelope ? this.decrypt(envelope, aad) : null;
  }

  /** Re-wrap the DEK under the current key without touching the data ciphertext. */
  rewrap(envelope: string, aad: string): string {
    const [v, kid, wrapped, data] = envelope.split(":");
    if (v !== "v1" || !kid || !wrapped || !data) throw new Error("malformed ciphertext");
    if (kid === this.keyId) return envelope;
    const dek = open(this.kekFor(kid), Buffer.from(wrapped, "base64"), "dek:" + aad);
    const rewrapped = seal(this.kek, dek, "dek:" + aad);
    return `v1:${this.keyId}:${rewrapped.toString("base64")}:${data}`;
  }

  /** Deterministic keyed hash for exact-match lookups of encrypted values. */
  blindIndex(context: string, value: string): string {
    const normalised = value.trim().toLowerCase();
    return createHmac("sha256", this.blindKey).update(`${context}\0${normalised}`).digest("hex").slice(0, 32);
  }

  /** Normalise a phone number for blind indexing: digits only, AU 0-prefix to 61. */
  blindPhone(context: string, phone: string): string {
    let d = phone.replace(/[^\d+]/g, "");
    if (d.startsWith("+")) d = d.slice(1);
    else if (d.startsWith("0")) d = "61" + d.slice(1);
    return this.blindIndex(context, d);
  }

  /** Session tokens are stored only as keyed hashes. */
  hashToken(token: string): string {
    return createHmac("sha256", this.tokenKey).update(token).digest("hex");
  }

  auditMac(data: string): string {
    return createHmac("sha256", this.auditKey).update(data).digest("hex");
  }

  // ---- passwords -------------------------------------------------------

  private scrypt(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
    const peppered = createHmac("sha256", this.pepper).update(password).digest();
    return new Promise((resolve, reject) =>
      scrypt(peppered, salt, 32, { N: n, r, p, maxmem: 128 * n * r * 2 }, (err, key) => (err ? reject(err) : resolve(key))),
    );
  }

  async hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const N = 2 ** 15, r = 8, p = 1;
    const key = await this.scrypt(password, salt, N, r, p);
    return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${key.toString("base64")}`;
  }

  async verifyPassword(password: string, stored: string): Promise<boolean> {
    const [alg, n, r, p, salt, hash] = stored.split("$");
    if (alg !== "scrypt" || !n || !r || !p || !salt || !hash) return false;
    const key = await this.scrypt(password, Buffer.from(salt, "base64"), Number(n), Number(r), Number(p));
    const expected = Buffer.from(hash, "base64");
    return key.length === expected.length && timingSafeEqual(key, expected);
  }

  /** Burn comparable CPU time when the account does not exist (avoids user enumeration by timing). */
  async dummyVerify(): Promise<void> {
    await this.scrypt("x", Buffer.alloc(16), 2 ** 15, 8, 1);
  }

  // ---- backups ---------------------------------------------------------

  encryptBlob(plain: Buffer): Buffer {
    return seal(this.backupKey, plain, "backup:v1");
  }

  decryptBlob(blob: Buffer): Buffer {
    return open(this.backupKey, blob, "backup:v1");
  }
}

// ---- TOTP (RFC 6238, SHA-1, 6 digits, 30s) ---------------------------------

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, "").replace(/\s/g, "").toUpperCase()) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("invalid base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpCode(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", base32Decode(secretB32)).update(counter).digest();
  const offset = h[h.length - 1]! & 0x0f;
  const bin =
    ((h[offset]! & 0x7f) << 24) | (h[offset + 1]! << 16) | (h[offset + 2]! << 8) | h[offset + 3]!;
  return String(bin % 1_000_000).padStart(6, "0");
}

/** Returns the matched time step (for replay protection) or null. Accepts ±1 step of clock drift. */
export function verifyTotp(secretB32: string, code: string, nowMs = Date.now(), lastUsedStep = -1): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(nowMs / 30_000);
  for (const delta of [0, -1, 1]) {
    const step = current + delta;
    if (step <= lastUsedStep) continue;
    const expected = Buffer.from(totpCode(secretB32, step));
    const given = Buffer.from(code);
    if (expected.length === given.length && timingSafeEqual(expected, given)) return step;
  }
  return null;
}

export function totpUri(secretB32: string, account: string, issuer = "Bonne Sante Backoffice"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

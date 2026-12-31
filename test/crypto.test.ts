import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Crypto, base32Decode, base32Encode, totpCode, verifyTotp } from "../src/crypto.ts";

const key = () => randomBytes(32);

test("encrypt/decrypt round trip, fresh nonce and DEK each time", () => {
  const c = new Crypto(key());
  const a = c.encrypt("0400 000 001", "customers.phone.1");
  const b = c.encrypt("0400 000 001", "customers.phone.1");
  assert.notEqual(a, b);
  assert.ok(!a.includes("0400"));
  assert.equal(c.decrypt(a, "customers.phone.1"), "0400 000 001");
});

test("ciphertext is bound to its location (AAD)", () => {
  const c = new Crypto(key());
  const env = c.encrypt("secret", "customers.email.1");
  assert.throws(() => c.decrypt(env, "customers.email.2"));
  assert.throws(() => c.decrypt(env, "customers.phone.1"));
});

test("tampering is detected", () => {
  const c = new Crypto(key());
  const env = c.encrypt("secret", "t.c.1");
  const parts = env.split(":");
  const data = Buffer.from(parts[3]!, "base64");
  data[14]! ^= 1;
  parts[3] = data.toString("base64");
  assert.throws(() => c.decrypt(parts.join(":"), "t.c.1"));
});

test("a different master key cannot decrypt", () => {
  const env = new Crypto(key()).encrypt("secret", "t.c.1");
  assert.throws(() => new Crypto(key()).decrypt(env, "t.c.1"));
});

test("key rotation: old key reads, rewrap moves the DEK to the new key without touching data", () => {
  const oldMaster = key();
  const oldC = new Crypto(oldMaster, "k1");
  const env = oldC.encrypt("secret", "t.c.1");
  const newC = new Crypto(key(), "k2", { k1: oldMaster });
  assert.equal(newC.decrypt(env, "t.c.1"), "secret");
  const re = newC.rewrap(env, "t.c.1");
  assert.ok(re.startsWith("v1:k2:"));
  assert.equal(re.split(":")[3], env.split(":")[3]);
  assert.equal(newC.decrypt(re, "t.c.1"), "secret");
  // new key alone (no old keys) can read the rewrapped value
});

test("blind index is deterministic, normalised, and context separated", () => {
  const c = new Crypto(key());
  assert.equal(c.blindIndex("x.email", "A@B.com "), c.blindIndex("x.email", "a@b.com"));
  assert.notEqual(c.blindIndex("x.email", "a@b.com"), c.blindIndex("y.email", "a@b.com"));
  assert.notEqual(c.blindIndex("x.email", "a@b.com"), new Crypto(key()).blindIndex("x.email", "a@b.com"));
  assert.equal(c.blindPhone("p", "0400 000 001"), c.blindPhone("p", "+61 400 000 001"));
});

test("passwords: hash verifies, wrong password fails, hashes are salted", async () => {
  const c = new Crypto(key());
  const h1 = await c.hashPassword("hunter2hunter2");
  const h2 = await c.hashPassword("hunter2hunter2");
  assert.notEqual(h1, h2);
  assert.ok(await c.verifyPassword("hunter2hunter2", h1));
  assert.ok(!(await c.verifyPassword("hunter3hunter3", h1)));
  assert.ok(!(await new Crypto(key()).verifyPassword("hunter2hunter2", h1)), "pepper is derived from the master key");
});

test("backup blobs round trip and reject tampering", () => {
  const c = new Crypto(key());
  const blob = c.encryptBlob(Buffer.from("sqlite bytes"));
  assert.equal(c.decryptBlob(blob).toString(), "sqlite bytes");
  blob[20]! ^= 1;
  assert.throws(() => c.decryptBlob(blob));
});

test("base32 round trip", () => {
  const b = randomBytes(20);
  assert.deepEqual(base32Decode(base32Encode(b)), b);
});

test("TOTP matches the RFC 6238 SHA-1 test vector", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(totpCode(secret, Math.floor(59 / 30)), "287082");
  assert.equal(totpCode(secret, Math.floor(1111111109 / 30)), "081804");
});

test("TOTP verify: accepts drift of one step, rejects replay and bad codes", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  const now = 1_700_000_000_000;
  const step = Math.floor(now / 30_000);
  const code = totpCode(secret, step - 1);
  assert.equal(verifyTotp(secret, code, now), step - 1);
  assert.equal(verifyTotp(secret, code, now, step - 1), null, "replay of an already used step");
  assert.equal(verifyTotp(secret, "000000", now), null);
  assert.equal(verifyTotp(secret, totpCode(secret, step + 5), now), null);
});

test("with a static key, rotating the master key keeps blind indexes, passwords and audit MACs valid", async () => {
  const staticKey = key();
  const m1 = key();
  const a = new Crypto(m1, "k1", {}, null, staticKey);
  const b = new Crypto(key(), "k2", { k1: m1 }, null, staticKey);
  assert.equal(a.blindIndex("c", "x@y.z"), b.blindIndex("c", "x@y.z"));
  assert.equal(a.auditMac("row"), b.auditMac("row"));
  assert.equal(a.hashToken("t"), b.hashToken("t"));
  assert.ok(await b.verifyPassword("pw-long-enough", await a.hashPassword("pw-long-enough")));
  const blob = a.encryptBlob(Buffer.from("db"));
  assert.equal(b.decryptBlob(blob).toString(), "db");
});

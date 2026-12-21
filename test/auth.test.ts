import { test } from "node:test";
import assert from "node:assert/strict";
import { client, loggedIn, testApp, OWNER } from "./helpers.ts";
import { totpCode } from "../src/crypto.ts";

test("login works, /me returns permissions, logout invalidates the token", async () => {
  const b = await testApp();
  await b.auth.createUser(OWNER);
  const c = client(b);
  assert.equal((await c.req("GET", "/api/auth/me")).status, 401);
  const r = await c.login(OWNER.email, OWNER.password);
  assert.equal(r.status, 200);
  assert.ok(r.json.token);
  const me = await c.req("GET", "/api/auth/me");
  assert.equal(me.json.user.role, "owner");
  assert.deepEqual(me.json.modules.sort(), ["messaging", "orders", "printing", "production"]);
  assert.equal((await c.req("POST", "/api/auth/logout")).status, 200);
  assert.equal((await c.req("GET", "/api/auth/me")).status, 401);
});

test("wrong password and unknown user get the same response", async () => {
  const b = await testApp();
  await b.auth.createUser(OWNER);
  const c = client(b);
  const a = await c.login(OWNER.email, "wrong password here");
  const u = await c.login("nobody@example.test", "wrong password here");
  assert.equal(a.status, 401);
  assert.deepEqual(a.json, u.json);
});

test("repeated failures lock the attempt path (429)", async () => {
  const b = await testApp();
  await b.auth.createUser(OWNER);
  const c = client(b);
  let last = 0;
  for (let i = 0; i < 9; i++) last = (await c.login(OWNER.email, "wrong password " + i)).status;
  assert.equal(last, 429);
  // even the right password is refused while blocked
  assert.equal((await c.login(OWNER.email, OWNER.password)).status, 429);
});

test("TOTP: enrol, then login requires a valid fresh code", async () => {
  const b = await testApp();
  const c = await loggedIn(b, "owner", "t@example.test");
  const setup = await c.req("POST", "/api/auth/totp/setup");
  assert.equal(setup.status, 200);
  const secret = setup.json.secret as string;
  assert.equal((await c.req("POST", "/api/auth/totp/enable", { code: "000000" })).status, 400);
  const step = Math.floor(Date.now() / 30_000);
  assert.equal((await c.req("POST", "/api/auth/totp/enable", { code: totpCode(secret, step) })).status, 200);

  const c2 = client(b);
  const noCode = await c2.login("t@example.test", "correct horse battery");
  assert.equal(noCode.status, 401);
  assert.equal(noCode.json.error.code, "totp_required");
  assert.equal((await c2.login("t@example.test", "correct horse battery", "123456")).status, 401);
  // the step used to enable is burned: replaying it must fail, the next step works
  assert.equal((await c2.login("t@example.test", "correct horse battery", totpCode(secret, step))).status, 401);
  assert.equal((await c2.login("t@example.test", "correct horse battery", totpCode(secret, step + 1))).status, 200);
});

test("REQUIRE_TOTP: owners without 2FA get a restricted session", async () => {
  const b = await testApp({ requireTotp: true });
  const c = await loggedIn(b, "owner", "r@example.test");
  assert.equal((await c.req("GET", "/api/auth/me")).json.restricted, true);
  const blocked = await c.req("GET", "/api/users");
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error.code, "totp_enrollment_required");
  const { secret } = (await c.req("POST", "/api/auth/totp/setup")).json;
  await c.req("POST", "/api/auth/totp/enable", { code: totpCode(secret, Math.floor(Date.now() / 30_000)) });
  assert.equal((await c.req("GET", "/api/users")).status, 200);
});

test("roles: staff cannot manage users or read the audit log; owner can", async () => {
  const b = await testApp();
  const owner = await loggedIn(b, "owner");
  const staff = await loggedIn(b, "staff");
  assert.equal((await staff.req("GET", "/api/users")).status, 403);
  assert.equal((await staff.req("GET", "/api/audit")).status, 403);
  assert.equal((await owner.req("GET", "/api/users")).status, 200);
  assert.equal((await owner.req("GET", "/api/audit")).status, 200);
});

test("user admin: create, validation, deactivate ends sessions, last owner protected", async () => {
  const b = await testApp();
  const owner = await loggedIn(b, "owner");
  const weak = await owner.req("POST", "/api/users", { email: "n@example.test", name: "N", role: "staff", password: "short" });
  assert.equal(weak.status, 400);
  const made = await owner.req("POST", "/api/users", { email: "n@example.test", name: "N", role: "staff", password: "a long enough password" });
  assert.equal(made.status, 201);
  const staff = client(b);
  assert.equal((await staff.login("n@example.test", "a long enough password")).status, 200);
  assert.equal((await owner.req("PATCH", `/api/users/${made.json.id}`, { active: false })).status, 200);
  assert.equal((await staff.req("GET", "/api/auth/me")).status, 401);
  assert.equal((await client(b).login("n@example.test", "a long enough password")).status, 401);
  const me = (await owner.req("GET", "/api/auth/me")).json.user;
  assert.equal((await owner.req("PATCH", `/api/users/${me.id}`, { role: "staff" })).status, 403);
});

test("PII in the database file is ciphertext: no plaintext email or name anywhere in user rows", async () => {
  const b = await testApp();
  await b.auth.createUser(OWNER);
  const dump = JSON.stringify(b.ctx.db.all("SELECT * FROM users"));
  assert.ok(!dump.includes("owner@example.test"));
  assert.ok(!dump.includes("Olive"));
  assert.ok(!dump.includes(OWNER.password));
});

test("audit log is hash-chained and detects tampering", async () => {
  const b = await testApp();
  const owner = await loggedIn(b, "owner");
  await owner.req("POST", "/api/users", { email: "x@example.test", name: "X", role: "staff", password: "a long enough password" });
  assert.equal((await owner.req("GET", "/api/audit/verify")).json.ok, true);
  b.ctx.db.run("UPDATE audit_log SET action = 'something.else' WHERE seq = 1");
  const v = (await owner.req("GET", "/api/audit/verify")).json;
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, 1);
});

test("validation errors are 400 with field paths; unknown API routes are JSON 404", async () => {
  const b = await testApp();
  const owner = await loggedIn(b, "owner");
  const bad = await owner.req("POST", "/api/users", { email: "not-an-email", name: "", role: "god", password: "x" });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, "validation");
  assert.ok(bad.json.error.issues.length >= 3);
  const nf = await owner.req("GET", "/api/nope");
  assert.equal(nf.status, 404);
  assert.equal(nf.json.error.code, "not_found");
});

test("cookie sessions reject cross-origin writes (CSRF)", async () => {
  const b = await testApp();
  await b.auth.createUser(OWNER);
  const login = await b.app.request("/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json", host: "bo.test" },
    body: JSON.stringify({ email: OWNER.email, password: OWNER.password }),
  });
  const setCookie = login.headers.get("set-cookie")!;
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookie = setCookie.split(";")[0]!;
  const evil = await b.app.request("/api/auth/logout", { method: "POST", headers: { cookie, host: "bo.test", origin: "https://evil.test" } });
  assert.equal(evil.status, 403);
  const same = await b.app.request("/api/auth/logout", { method: "POST", headers: { cookie, host: "bo.test", origin: "http://bo.test" } });
  assert.equal(same.status, 200);
});

test("security headers and OpenAPI", async () => {
  const b = await testApp();
  const owner = await loggedIn(b, "owner");
  const h = await b.app.request("/health");
  assert.match(h.headers.get("content-security-policy")!, /default-src 'self'/);
  assert.equal(h.headers.get("x-content-type-options"), "nosniff");
  const spec = (await owner.req("GET", "/api/openapi.json")).json;
  assert.equal(spec.openapi, "3.1.0");
  assert.ok(spec.paths["/api/auth/login"].post);
  assert.ok(spec.paths["/api/users/{id}"].patch);
});

test("host separation: webhooks only on the hooks host, admin only on the admin host", async () => {
  const b = await testApp({ adminHost: "admin.test", hooksHost: "hooks.test" });
  assert.equal((await b.app.request("/api/auth/me", { headers: { host: "admin.test" } })).status, 401);
  assert.equal((await b.app.request("/api/auth/me", { headers: { host: "hooks.test" } })).status, 404);
  assert.equal((await b.app.request("/api/auth/me", { headers: { host: "other.test" } })).status, 404);
  assert.equal((await b.app.request("/hooks/stripe", { method: "POST", headers: { host: "admin.test" } })).status, 404);
  assert.equal((await b.app.request("/health", { headers: { host: "anything" } })).status, 200);
});

test("static files cannot escape the public directory", async () => {
  const b = await testApp();
  assert.equal((await b.app.request("/../package.json")).status, 404);
  assert.equal((await b.app.request("/%2e%2e/package.json")).status, 404);
  assert.equal((await b.app.request("/..%2fpackage.json")).status, 404);
});

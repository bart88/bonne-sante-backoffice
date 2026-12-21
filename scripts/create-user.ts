import { randomBytes } from "node:crypto";
import { buildApp } from "../src/app.ts";

// Usage: node scripts/create-user.ts --email a@b.c --name "Name" --role owner
// The password comes from NEW_USER_PASSWORD, or is generated and printed once.
const args = Object.fromEntries(
  process.argv.slice(2).reduce<string[][]>((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1] ?? ""]] : acc), []),
);
if (!args.email || !args.name || !args.role) {
  console.error('Usage: node scripts/create-user.ts --email <email> --name "<name>" --role owner|manager|staff|packer');
  process.exit(1);
}
const generated = !process.env.NEW_USER_PASSWORD;
const password = process.env.NEW_USER_PASSWORD ?? randomBytes(12).toString("base64url");
const built = buildApp();
await built.ready;
const user = await built.auth.createUser({ email: args.email, name: args.name, role: args.role, password });
built.ctx.audit.record({ action: "user.create", entity: "user", entityId: user.id, detail: { role: user.role, via: "cli" } });
console.log(`Created ${user.role} ${user.email}`);
if (generated) console.log(`Temporary password (shown once): ${password}`);
built.close();

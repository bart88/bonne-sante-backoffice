import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadConfig } from "../src/config.ts";
import { Crypto } from "../src/crypto.ts";
import { DatabaseSync } from "node:sqlite";

// Usage: node scripts/restore.ts <backup.db.enc> --to <path> [--force]
// Decrypts a backup (authenticated: a modified or wrong-key file is rejected) and verifies it is a
// healthy SQLite database before leaving it at <path>. Stop the server before restoring over a live DB.
const args = process.argv.slice(2);
const file = args[0];
const toIdx = args.indexOf("--to");
const to = toIdx > -1 ? args[toIdx + 1] : undefined;
if (!file || !to) {
  console.error("Usage: node scripts/restore.ts <backup.db.enc> --to <path> [--force]");
  process.exit(1);
}
if (existsSync(to) && !args.includes("--force")) {
  console.error(`${to} already exists. Pass --force to overwrite it.`);
  process.exit(1);
}
const config = loadConfig();
const crypto = new Crypto(config.masterKey, config.masterKeyId, config.oldKeys, config.backupKey, config.staticKey);
const plain = crypto.decryptBlob(readFileSync(file));
writeFileSync(to, plain, { mode: 0o600 });
const check = new DatabaseSync(to, { readOnly: true });
const res = check.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
check.close();
if (res.integrity_check !== "ok") {
  console.error("Restored file failed integrity_check");
  process.exit(2);
}
console.log(`Restored and verified: ${to}`);

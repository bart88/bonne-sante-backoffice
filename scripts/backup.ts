import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.ts";
import { Db } from "../src/db.ts";
import { Crypto } from "../src/crypto.ts";

// Usage: node scripts/backup.ts [--keep 14]
// Takes a consistent online snapshot (safe while the server runs), encrypts it with the backup key
// (AES-256-GCM) and writes it to BACKUP_DIR (default ./backups). Ship that directory off the host.
// The plaintext snapshot only exists briefly in the OS temp dir and is deleted straight away.
const keepIdx = process.argv.indexOf("--keep");
const keep = keepIdx > -1 ? Number(process.argv[keepIdx + 1]) : 14;
const config = loadConfig();
const crypto = new Crypto(config.masterKey, config.masterKeyId, config.oldKeys, config.backupKey, config.staticKey);
const outDir = process.env.BACKUP_DIR ?? "backups";
mkdirSync(outDir, { recursive: true });

const tmp = join(tmpdir(), `bo-snap-${randomUUID()}.db`);
const db = new Db(config.dbPath);
try {
  db.snapshotTo(tmp);
  const enc = crypto.encryptBlob(readFileSync(tmp));
  const name = `backup-${new Date().toISOString().replace(/[:.]/g, "-")}.db.enc`;
  writeFileSync(join(outDir, name), enc, { mode: 0o600 });
  console.log(`Backup written: ${join(outDir, name)} (${enc.length} bytes)`);
} finally {
  rmSync(tmp, { force: true });
  db.close();
}

const files = readdirSync(outDir).filter((f) => f.startsWith("backup-") && f.endsWith(".db.enc")).sort();
for (const old of files.slice(0, Math.max(0, files.length - keep))) {
  rmSync(join(outDir, old));
  console.log(`Pruned ${old}`);
}

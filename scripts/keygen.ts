import { randomBytes } from "node:crypto";

// Prints two fresh 32-byte keys. Store them in your secret manager, never in the database or git.
//  - MASTER wraps per-value data keys; rotate it with scripts/rotate-key.ts.
//  - STATIC derives blind indexes, the audit chain, the password pepper and backups. Back it up safely:
//    losing it makes backups unreadable and invalidates every password.
console.log(`BACKOFFICE_MASTER_KEY=${randomBytes(32).toString("base64")}`);
console.log(`BACKOFFICE_STATIC_KEY=${randomBytes(32).toString("base64")}`);

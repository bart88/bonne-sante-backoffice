import { randomBytes } from "node:crypto";

// Prints a fresh 32-byte key. Store it in your secret manager, never in the database or git.
console.log(`BACKOFFICE_MASTER_KEY=${randomBytes(32).toString("base64")}`);

import { buildApp } from "../src/app.ts";
import { rotateAll } from "../src/rotation.ts";

// Rotates the master key without touching data ciphertext: every per-value data key is re-wrapped under
// the new key. Procedure:
//   1. npm run backup
//   2. Generate a new master key (npm run keygen, use only the MASTER line).
//   3. Set BACKOFFICE_MASTER_KEY=<new>, BACKOFFICE_MASTER_KEY_ID=k2, BACKOFFICE_OLD_KEYS=k1:<old key>
//      (BACKOFFICE_STATIC_KEY stays exactly as it is.)
//   4. node scripts/rotate-key.ts
//   5. Once it reports 0 remaining, remove BACKOFFICE_OLD_KEYS.
const built = buildApp();
await built.ready;
const res = rotateAll(built.ctx, built.modules);
built.ctx.audit.record({ action: "crypto.rotate", detail: { ...res, keyId: built.ctx.crypto.keyId } });
console.log(`Re-wrapped ${res.rewrapped} values under key "${built.ctx.crypto.keyId}". Values still under an old key: ${res.remaining}.`);
built.close();

import { buildApp } from "../src/app.ts";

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
const { db, crypto } = built.ctx;
let rewrapped = 0, remaining = 0;
db.tx(() => {
  for (const m of built.modules) {
    for (const col of m.encrypted ?? []) {
      const idCol = col.idColumn ?? "id";
      const aadCol = col.column.replace(/_enc$/, "");
      const rows = db.all<{ id: string; v: string }>(`SELECT ${idCol} AS id, ${col.column} AS v FROM ${col.table} WHERE ${col.column} IS NOT NULL`);
      for (const r of rows) {
        const next = crypto.rewrap(r.v, `${col.table}.${aadCol}.${r.id}`);
        if (next !== r.v) {
          db.run(`UPDATE ${col.table} SET ${col.column} = ? WHERE ${idCol} = ?`, next, r.id);
          rewrapped++;
        }
      }
      remaining += db.all(`SELECT 1 FROM ${col.table} WHERE ${col.column} IS NOT NULL AND ${col.column} NOT LIKE ?`, `v1:${crypto.keyId}:%`).length;
    }
  }
});
built.ctx.audit.record({ action: "crypto.rotate", detail: { rewrapped, remaining, keyId: crypto.keyId } });
console.log(`Re-wrapped ${rewrapped} values under key "${crypto.keyId}". Values still under an old key: ${remaining}.`);
built.close();

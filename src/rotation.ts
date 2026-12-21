import type { AppContext, Module } from "./types.ts";

/** AAD for an encrypted column value: table.<column without _enc>.<row id>. */
export function aadFor(table: string, column: string, id: string): string {
  return `${table}.${column.replace(/_enc$/, "")}.${id}`;
}

/** Re-wraps every encrypted value under the current master key. Data ciphertext is untouched. */
export function rotateAll(ctx: AppContext, modules: Module[]): { rewrapped: number; remaining: number } {
  const { db, crypto } = ctx;
  let rewrapped = 0, remaining = 0;
  db.tx(() => {
    for (const m of modules) {
      for (const col of m.encrypted ?? []) {
        const idCol = col.idColumn ?? "id";
        const rows = db.all<{ id: string; v: string }>(`SELECT ${idCol} AS id, ${col.column} AS v FROM ${col.table} WHERE ${col.column} IS NOT NULL`);
        for (const r of rows) {
          const next = crypto.rewrap(r.v, aadFor(col.table, col.column, r.id));
          if (next !== r.v) {
            db.run(`UPDATE ${col.table} SET ${col.column} = ? WHERE ${idCol} = ?`, next, r.id);
            rewrapped++;
          }
        }
        remaining += db.all(`SELECT 1 FROM ${col.table} WHERE ${col.column} IS NOT NULL AND ${col.column} NOT LIKE ?`, `v1:${crypto.keyId}:%`).length;
      }
    }
  });
  return { rewrapped, remaining };
}

/** Decrypts every encrypted value (used by tests and by `npm run verify-encryption`). Throws on the first failure. */
export function verifyAllDecrypt(ctx: AppContext, modules: Module[]): number {
  let n = 0;
  for (const m of modules) {
    for (const col of m.encrypted ?? []) {
      const idCol = col.idColumn ?? "id";
      for (const r of ctx.db.all<{ id: string; v: string }>(`SELECT ${idCol} AS id, ${col.column} AS v FROM ${col.table} WHERE ${col.column} IS NOT NULL`)) {
        ctx.crypto.decrypt(r.v, aadFor(col.table, col.column, r.id));
        n++;
      }
    }
  }
  return n;
}

import type { Db } from "./db.ts";
import type { Crypto } from "./crypto.ts";

export const auditMigrations = [
  {
    id: "001_audit",
    sql: `CREATE TABLE audit_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      user_id TEXT,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id TEXT,
      detail TEXT,
      prev_hash TEXT NOT NULL,
      hash TEXT NOT NULL
    );
    CREATE INDEX audit_entity ON audit_log(entity, entity_id);`,
  },
];

export interface AuditEntry {
  userId?: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  /** Non-personal detail only (ids, statuses, counts). Never put names, emails, phones or addresses here. */
  detail?: Record<string, unknown>;
}

/** Append-only, hash-chained audit log. Each row's MAC covers the previous row's hash. */
export class Audit {
  private db: Db;
  private crypto: Crypto;

  constructor(db: Db, crypto: Crypto) {
    this.db = db;
    this.crypto = crypto;
  }

  record(e: AuditEntry): void {
    this.db.tx(() => {
      const last = this.db.get<{ hash: string }>("SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1");
      const prev = last?.hash ?? "genesis";
      const ts = new Date().toISOString();
      const detail = e.detail ? JSON.stringify(e.detail) : null;
      const payload = [prev, ts, e.userId ?? "", e.action, e.entity ?? "", e.entityId ?? "", detail ?? ""].join("|");
      const hash = this.crypto.auditMac(payload);
      this.db.run(
        "INSERT INTO audit_log (ts, user_id, action, entity, entity_id, detail, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?)",
        ts, e.userId ?? null, e.action, e.entity ?? null, e.entityId ?? null, detail, prev, hash,
      );
    });
  }

  list(opts: { limit?: number; entity?: string; entityId?: string; before?: number } = {}) {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.entity) { where.push("entity = ?"); params.push(opts.entity); }
    if (opts.entityId) { where.push("entity_id = ?"); params.push(opts.entityId); }
    if (opts.before) { where.push("seq < ?"); params.push(opts.before); }
    const sql = `SELECT seq, ts, user_id, action, entity, entity_id, detail FROM audit_log
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY seq DESC LIMIT ?`;
    return this.db.all(sql, ...params, Math.min(opts.limit ?? 100, 500));
  }

  /** Walks the whole chain and reports the first broken row, if any. */
  verify(): { ok: boolean; checked: number; brokenAt?: number } {
    const rows = this.db.all<{
      seq: number; ts: string; user_id: string | null; action: string; entity: string | null;
      entity_id: string | null; detail: string | null; prev_hash: string; hash: string;
    }>("SELECT * FROM audit_log ORDER BY seq ASC");
    let prev = "genesis";
    for (const r of rows) {
      const payload = [prev, r.ts, r.user_id ?? "", r.action, r.entity ?? "", r.entity_id ?? "", r.detail ?? ""].join("|");
      if (r.prev_hash !== prev || this.crypto.auditMac(payload) !== r.hash) {
        return { ok: false, checked: rows.length, brokenAt: r.seq };
      }
      prev = r.hash;
    }
    return { ok: true, checked: rows.length };
  }
}

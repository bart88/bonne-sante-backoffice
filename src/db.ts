import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

export type Row = Record<string, any>;

export interface Migration {
  id: string;
  sql: string;
}

/** Thin wrapper over node:sqlite with transactions, typed helpers and per-module migrations. */
export class Db {
  readonly raw: DatabaseSync;
  private txDepth = 0;

  constructor(path: string) {
    this.raw = new DatabaseSync(path);
    this.raw.exec("PRAGMA journal_mode = WAL");
    this.raw.exec("PRAGMA foreign_keys = ON");
    this.raw.exec("PRAGMA busy_timeout = 5000");
    this.raw.exec("PRAGMA synchronous = NORMAL");
    this.raw.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      module TEXT NOT NULL, id TEXT NOT NULL, applied_at TEXT NOT NULL,
      PRIMARY KEY (module, id)
    )`);
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as unknown as T[];
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as unknown as T | undefined;
  }

  run(sql: string, ...params: SQLInputValue[]): { changes: number; lastInsertRowid: number | bigint } {
    const r = this.raw.prepare(sql).run(...params);
    return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid };
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /** Run fn inside a transaction (nested calls join the outer one). Rolls back on throw. */
  tx<T>(fn: () => T): T {
    if (this.txDepth > 0) return fn();
    this.raw.exec("BEGIN IMMEDIATE");
    this.txDepth++;
    try {
      const out = fn();
      this.raw.exec("COMMIT");
      return out;
    } catch (err) {
      this.raw.exec("ROLLBACK");
      throw err;
    } finally {
      this.txDepth--;
    }
  }

  migrate(module: string, migrations: Migration[]): void {
    for (const m of migrations) {
      const done = this.get("SELECT 1 AS x FROM schema_migrations WHERE module = ? AND id = ?", module, m.id);
      if (done) continue;
      this.tx(() => {
        this.exec(m.sql);
        this.run("INSERT INTO schema_migrations (module, id, applied_at) VALUES (?, ?, ?)", module, m.id, new Date().toISOString());
      });
    }
  }

  /** Consistent online snapshot into a new file (used by backups). */
  snapshotTo(path: string): void {
    this.raw.exec(`VACUUM INTO '${path.replace(/'/g, "''")}'`);
  }

  close(): void {
    this.raw.close();
  }
}

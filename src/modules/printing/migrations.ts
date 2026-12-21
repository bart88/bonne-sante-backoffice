export const printingMigrations = [
  {
    id: "001_printing",
    sql: `
    CREATE TABLE print_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,              -- order | delivery | pickup | batch
      body_json TEXT NOT NULL,         -- layout only, no personal data
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX print_templates_kind ON print_templates(kind);

    CREATE TABLE printers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,              -- virtual | network | ble
      host TEXT,
      port INTEGER,
      is_default INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE print_jobs (
      id TEXT PRIMARY KEY,
      template_id TEXT,
      printer_id TEXT,
      kind TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      copies INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL,            -- queued | sent | failed
      error TEXT,                      -- error class only, never personal data
      payload_enc TEXT NOT NULL,       -- aad: print_jobs.payload.<id> (ESC/POS bytes, base64)
      preview_enc TEXT NOT NULL,       -- aad: print_jobs.preview.<id> (plain text)
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX print_jobs_created ON print_jobs(created_at);`,
  },
];

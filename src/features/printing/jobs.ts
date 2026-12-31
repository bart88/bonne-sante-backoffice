import { randomUUID } from "node:crypto";
import type { AppContext } from "../../types.ts";
import { notFound } from "../../http.ts";
import { sendRaw } from "./printers.ts";
import { escapeHtml } from "./template.ts";

export interface PrinterRow {
  id: string; name: string; kind: "virtual" | "network" | "ble"; host: string | null; port: number | null;
  is_default: number; active: number; created_at: string;
}

export function pickPrinter(ctx: AppContext, printerId?: string): PrinterRow {
  if (printerId) {
    const p = ctx.db.get<PrinterRow>("SELECT * FROM printers WHERE id = ?", printerId);
    if (!p) throw notFound("Printer not found");
    return p;
  }
  const p = ctx.db.get<PrinterRow>("SELECT * FROM printers WHERE active = 1 ORDER BY is_default DESC, created_at ASC LIMIT 1");
  if (!p) throw notFound("No active printer");
  return p;
}

/** Stores an encrypted job and delivers it according to the printer kind. */
export async function createJob(ctx: AppContext, a: {
  templateId: string | null; printer: PrinterRow; kind: string; entityId: string; copies: number;
  bytes: Buffer; text: string; userId: string;
}): Promise<{ id: string; status: string; error: string | null }> {
  const id = randomUUID();
  const now = new Date().toISOString();
  const payload = Buffer.concat(Array.from({ length: a.copies }, () => a.bytes));
  const status = a.printer.kind === "virtual" ? "sent" : "queued";
  ctx.db.run(
    `INSERT INTO print_jobs (id, template_id, printer_id, kind, entity_id, copies, status, error, payload_enc, preview_enc, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, a.templateId, a.printer.id, a.kind, a.entityId, a.copies, status, null,
    ctx.crypto.encrypt(payload.toString("base64"), `print_jobs.payload.${id}`),
    ctx.crypto.encrypt(a.text, `print_jobs.preview.${id}`),
    a.userId, now, now,
  );
  let error: string | null = null;
  let finalStatus = status;
  if (a.printer.kind === "network") {
    error = await sendRaw(a.printer.host!, a.printer.port ?? 9100, payload);
    finalStatus = error ? "failed" : "sent";
    ctx.db.run("UPDATE print_jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?", finalStatus, error, new Date().toISOString(), id);
  }
  ctx.audit.record({
    userId: a.userId, action: "print.job", entity: "print_job", entityId: id,
    detail: { kind: a.kind, entityId: a.entityId, printerId: a.printer.id, copies: a.copies, status: finalStatus },
  });
  return { id, status: finalStatus, error };
}

export interface JobRow {
  id: string; template_id: string | null; printer_id: string | null; kind: string; entity_id: string; copies: number;
  status: string; error: string | null; payload_enc: string; preview_enc: string; created_by: string | null; created_at: string; updated_at: string;
}

export const jobMeta = (j: JobRow) => ({
  id: j.id, templateId: j.template_id, printerId: j.printer_id, kind: j.kind, entityId: j.entity_id, copies: j.copies,
  status: j.status, error: j.error, createdAt: j.created_at, updatedAt: j.updated_at,
});

export const jobPayload = (ctx: AppContext, j: JobRow) =>
  Buffer.from(ctx.crypto.decrypt(j.payload_enc, `print_jobs.payload.${j.id}`), "base64");

export const jobPreview = (ctx: AppContext, j: JobRow) => {
  const text = ctx.crypto.decrypt(j.preview_enc, `print_jobs.preview.${j.id}`);
  return { text, html: `<pre class="ticket">${escapeHtml(text)}</pre>` };
};

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppContext } from "../../types.ts";
import { conflict, notFound, badRequest, route } from "../../http.ts";
import { PRINT_KINDS, buildData } from "./data.ts";
import type { PrintKind } from "./data.ts";
import { parseTemplateJson, render, templateSchema } from "./template.ts";
import type { Template } from "./template.ts";
import { createJob, jobMeta, jobPayload, jobPreview, pickPrinter } from "./jobs.ts";
import type { JobRow, PrinterRow } from "./jobs.ts";
import { okResponse } from "../common-schemas.ts";
import * as S from "./schemas.ts";

const kindEnum = z.enum(PRINT_KINDS);
const idParams = z.object({ id: z.string().min(1).max(64) });
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

const templateBody = z.object({ name: z.string().trim().min(1).max(80), kind: kindEnum, body: templateSchema, isDefault: z.boolean().optional() });
const printerBody = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["virtual", "network", "ble"]),
  host: z.string().trim().regex(HOSTNAME, "Invalid host").optional().nullable(),
  port: z.number().int().min(1).max(65535).optional().nullable(),
  isDefault: z.boolean().optional(),
  active: z.boolean().optional(),
}).refine((p) => p.kind !== "network" || !!p.host, { message: "host is required for network printers", path: ["host"] });

const previewBody = z.object({
  templateId: z.string().optional(),
  template: templateSchema.optional(),
  kind: kindEnum,
  entityId: z.string().min(1).max(64),
}).refine((b) => !(b.templateId && b.template), { message: "Give templateId or template, not both" });
const jobBody = z.object({
  templateId: z.string().optional(),
  kind: kindEnum,
  entityId: z.string().min(1).max(64),
  printerId: z.string().optional(),
  copies: z.number().int().min(1).max(10).optional(),
});
const jobsQuery = z.object({ limit: z.string().optional() });

const templateOut = (r: any) => ({ id: r.id, name: r.name, kind: r.kind, body: JSON.parse(r.body_json), isDefault: !!r.is_default, createdAt: r.created_at, updatedAt: r.updated_at });
const printerOut = (r: PrinterRow) => ({ id: r.id, name: r.name, kind: r.kind, host: r.host, port: r.port, isDefault: !!r.is_default, active: !!r.active });

function getTemplate(ctx: AppContext, id: string) {
  const r = ctx.db.get("SELECT * FROM print_templates WHERE id = ?", id);
  if (!r) throw notFound("Template not found");
  return r;
}

function getJob(ctx: AppContext, id: string): JobRow {
  const j = ctx.db.get<JobRow>("SELECT * FROM print_jobs WHERE id = ?", id);
  if (!j) throw notFound("Job not found");
  return j;
}

/** Resolves a stored or inline template for `kind`. Returns its id (if stored) and parsed body. */
function resolveTemplate(ctx: AppContext, kind: PrintKind, templateId?: string, inline?: Template): { id: string | null; template: Template } {
  if (inline) return { id: null, template: inline };
  if (templateId) {
    const r = getTemplate(ctx, templateId) as any;
    if (r.kind !== kind) throw badRequest("Template kind does not match", "kind_mismatch");
    return { id: r.id, template: parseTemplateJson(r.body_json) };
  }
  const r = ctx.db.get<any>("SELECT * FROM print_templates WHERE kind = ? ORDER BY is_default DESC, created_at ASC LIMIT 1", kind);
  if (!r) throw notFound("No template for this kind");
  return { id: r.id, template: parseTemplateJson(r.body_json) };
}

export const printingRoutes = (ctx: AppContext) => ({
  // ---- templates ----
  "GET /api/print/templates": route({
    perm: "printing:use", summary: "List print templates", response: S.templatesResponse,
    handler: () => ({
      templates: ctx.db.all("SELECT * FROM print_templates ORDER BY kind, name").map(templateOut),
    }),
  }),
  "GET /api/print/templates/{id}": route({
    perm: "printing:use", summary: "Get a print template", params: idParams, response: S.template,
    handler: ({ params }) => templateOut(getTemplate(ctx, params.id)),
  }),
  "POST /api/print/templates": route({
    perm: "printing:admin", summary: "Create a print template", body: templateBody, status: 201, response: S.template,
    handler: ({ body, user }) => {
      const id = randomUUID();
      const now = new Date().toISOString();
      ctx.db.tx(() => {
        if (body.isDefault) ctx.db.run("UPDATE print_templates SET is_default = 0 WHERE kind = ?", body.kind);
        ctx.db.run("INSERT INTO print_templates (id, name, kind, body_json, is_default, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
          id, body.name, body.kind, JSON.stringify(body.body), body.isDefault ? 1 : 0, now, now);
      });
      ctx.audit.record({ userId: user.id, action: "print.template.create", entity: "print_template", entityId: id, detail: { kind: body.kind } });
      return templateOut(getTemplate(ctx, id));
    },
  }),
  "PUT /api/print/templates/{id}": route({
    perm: "printing:admin", summary: "Update a print template", params: idParams, body: templateBody, response: S.template,
    handler: ({ params, body, user }) => {
      getTemplate(ctx, params.id);
      ctx.db.tx(() => {
        if (body.isDefault) ctx.db.run("UPDATE print_templates SET is_default = 0 WHERE kind = ?", body.kind);
        ctx.db.run("UPDATE print_templates SET name = ?, kind = ?, body_json = ?, is_default = ?, updated_at = ? WHERE id = ?",
          body.name, body.kind, JSON.stringify(body.body), body.isDefault ? 1 : 0, new Date().toISOString(), params.id);
      });
      ctx.audit.record({ userId: user.id, action: "print.template.update", entity: "print_template", entityId: params.id, detail: { kind: body.kind } });
      return templateOut(getTemplate(ctx, params.id));
    },
  }),
  "DELETE /api/print/templates/{id}": route({
    perm: "printing:admin", summary: "Delete a print template", params: idParams, response: okResponse,
    handler: ({ params, user }) => {
      getTemplate(ctx, params.id);
      ctx.db.run("DELETE FROM print_templates WHERE id = ?", params.id);
      ctx.audit.record({ userId: user.id, action: "print.template.delete", entity: "print_template", entityId: params.id });
      return { ok: true };
    },
  }),

  // ---- printers ----
  "GET /api/print/printers": route({
    perm: "printing:use", summary: "List printers", response: S.printersResponse,
    handler: () => ({
      printers: ctx.db.all<PrinterRow>("SELECT * FROM printers ORDER BY created_at").map(printerOut),
    }),
  }),
  "POST /api/print/printers": route({
    perm: "printing:admin", summary: "Create a printer", body: printerBody, status: 201, response: S.printer,
    handler: ({ body, user }) => {
      const id = randomUUID();
      ctx.db.tx(() => {
        if (body.isDefault) ctx.db.run("UPDATE printers SET is_default = 0");
        ctx.db.run("INSERT INTO printers (id, name, kind, host, port, is_default, active, created_at) VALUES (?,?,?,?,?,?,?,?)",
          id, body.name, body.kind, body.kind === "network" ? body.host! : null, body.kind === "network" ? (body.port ?? 9100) : null,
          body.isDefault ? 1 : 0, body.active === false ? 0 : 1, new Date().toISOString());
      });
      ctx.audit.record({ userId: user.id, action: "print.printer.create", entity: "printer", entityId: id, detail: { kind: body.kind } });
      return printerOut(pickPrinter(ctx, id));
    },
  }),
  "PUT /api/print/printers/{id}": route({
    perm: "printing:admin", summary: "Update a printer", params: idParams, body: printerBody, response: S.printer,
    handler: ({ params, body, user }) => {
      pickPrinter(ctx, params.id);
      ctx.db.tx(() => {
        if (body.isDefault) ctx.db.run("UPDATE printers SET is_default = 0");
        ctx.db.run("UPDATE printers SET name = ?, kind = ?, host = ?, port = ?, is_default = ?, active = ? WHERE id = ?",
          body.name, body.kind, body.kind === "network" ? body.host! : null, body.kind === "network" ? (body.port ?? 9100) : null,
          body.isDefault ? 1 : 0, body.active === false ? 0 : 1, params.id);
      });
      ctx.audit.record({ userId: user.id, action: "print.printer.update", entity: "printer", entityId: params.id, detail: { kind: body.kind } });
      return printerOut(pickPrinter(ctx, params.id));
    },
  }),
  "DELETE /api/print/printers/{id}": route({
    perm: "printing:admin", summary: "Delete a printer", params: idParams, response: okResponse,
    handler: ({ params, user }) => {
      pickPrinter(ctx, params.id);
      ctx.db.run("DELETE FROM printers WHERE id = ?", params.id);
      ctx.audit.record({ userId: user.id, action: "print.printer.delete", entity: "printer", entityId: params.id });
      return { ok: true };
    },
  }),

  // ---- preview ----
  "POST /api/print/preview": route({
    perm: "printing:use", summary: "Render a template for an order or batch without printing", body: previewBody, response: S.previewResponse,
    handler: ({ body, user }) => {
      const { template } = resolveTemplate(ctx, body.kind, body.templateId, body.template);
      const data = buildData(ctx, body.kind, body.entityId);
      const out = render(template, data);
      ctx.audit.record({ userId: user.id, action: "print.preview", entity: body.kind === "batch" ? "batch" : "order", entityId: body.entityId, detail: { kind: body.kind } });
      return { text: out.text, html: out.html, escposBase64: out.bytes.toString("base64") };
    },
  }),

  // ---- jobs ----
  "POST /api/print/jobs": route({
    perm: "printing:use", summary: "Render and print a ticket", body: jobBody, status: 201, response: S.jobCreated,
    handler: async ({ body, user }) => {
      const { id: templateId, template } = resolveTemplate(ctx, body.kind, body.templateId);
      const printer = pickPrinter(ctx, body.printerId);
      if (!printer.active) throw conflict("Printer is inactive", "printer_inactive");
      const out = render(template, buildData(ctx, body.kind, body.entityId));
      return createJob(ctx, {
        templateId, printer, kind: body.kind, entityId: body.entityId, copies: body.copies ?? 1,
        bytes: out.bytes, text: out.text, userId: user.id,
      });
    },
  }),
  "GET /api/print/jobs": route({
    perm: "printing:use", summary: "List recent print jobs", query: jobsQuery, response: S.jobsResponse,
    handler: ({ query }) => {
      const limit = Math.min(Math.max(Number(query.limit ?? 50) || 50, 1), 200);
      return { jobs: ctx.db.all<JobRow>("SELECT * FROM print_jobs ORDER BY created_at DESC, rowid DESC LIMIT ?", limit).map(jobMeta) };
    },
  }),
  "GET /api/print/jobs/{id}": route({
    perm: "printing:use", summary: "Get a print job with its preview", params: idParams, response: S.jobDetail,
    handler: ({ params, user }) => {
      const j = getJob(ctx, params.id);
      ctx.audit.record({ userId: user.id, action: "print.job.view", entity: "print_job", entityId: j.id });
      return { ...jobMeta(j), ...jobPreview(ctx, j) };
    },
  }),
  "GET /api/print/jobs/{id}/bytes": route({
    perm: "printing:use", summary: "Download the ESC/POS bytes (Bluetooth client)", params: idParams,
    handler: ({ params, user }) => {
      const j = getJob(ctx, params.id);
      ctx.audit.record({ userId: user.id, action: "print.job.bytes", entity: "print_job", entityId: j.id });
      return new Response(new Uint8Array(jobPayload(ctx, j)), { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
    },
  }),
  "POST /api/print/jobs/{id}/ack": route({
    perm: "printing:use", summary: "Client confirms a queued job was printed or failed",
    params: idParams, body: z.object({ ok: z.boolean() }), response: S.jobAckResponse,
    handler: ({ params, body, user }) => {
      const j = getJob(ctx, params.id);
      if (j.status !== "queued") throw conflict("Job is not waiting for a client", "not_queued");
      const status = body.ok ? "sent" : "failed";
      ctx.db.run("UPDATE print_jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?", status, body.ok ? null : "client_reported_failure", new Date().toISOString(), j.id);
      ctx.audit.record({ userId: user.id, action: "print.job.ack", entity: "print_job", entityId: j.id, detail: { status } });
      return { id: j.id, status };
    },
  }),
  "POST /api/print/jobs/{id}/reprint": route({
    perm: "printing:use", summary: "Print a job again from its stored bytes",
    params: idParams, body: z.object({ printerId: z.string().optional() }), status: 201, response: S.jobCreated,
    handler: async ({ params, body, user }) => {
      const j = getJob(ctx, params.id);
      const printer = pickPrinter(ctx, body.printerId ?? j.printer_id ?? undefined);
      const bytes = jobPayload(ctx, j);
      // stored payload already includes the original copies; reprint is a single copy of one ticket
      const single = j.copies > 1 ? bytes.subarray(0, bytes.length / j.copies) : bytes;
      return createJob(ctx, {
        templateId: j.template_id, printer, kind: j.kind, entityId: j.entity_id, copies: 1,
        bytes: Buffer.from(single), text: jobPreview(ctx, j).text, userId: user.id,
      });
    },
  }),
});

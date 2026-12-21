import { z } from "zod";
import { isoDateTime } from "../common-schemas.ts";
import { PRINT_KINDS } from "./data.ts";
import { templateSchema } from "./template.ts";

export const printKind = z.enum(PRINT_KINDS).meta({ id: "PrintKind" });
export const printerKind = z.enum(["virtual", "network", "ble"]).meta({ id: "PrinterKind" });
export const jobStatus = z.enum(["queued", "sent", "failed"]).meta({ id: "PrintJobStatus" });

export const template = z.object({
  id: z.string(), name: z.string(), kind: printKind,
  /** Layout blocks, see the template editor. */
  body: templateSchema,
  isDefault: z.boolean(), createdAt: isoDateTime, updatedAt: isoDateTime,
}).meta({ id: "PrintTemplate" });

export const templatesResponse = z.object({ templates: z.array(template) });

export const printer = z.object({
  id: z.string(), name: z.string(), kind: printerKind,
  host: z.string().nullable(), port: z.number().int().nullable(), isDefault: z.boolean(), active: z.boolean(),
}).meta({ id: "Printer" });

export const printersResponse = z.object({ printers: z.array(printer) });

/** Result of creating or re-printing a job. */
export const jobCreated = z.object({
  id: z.string(), status: jobStatus,
  /** Error class only (e.g. "ECONNREFUSED", "timeout"), never personal data. */
  error: z.string().nullable(),
});

export const job = z.object({
  id: z.string(), templateId: z.string().nullable(), printerId: z.string().nullable(), kind: printKind, entityId: z.string(),
  copies: z.number().int(), status: jobStatus, error: z.string().nullable(), createdAt: isoDateTime, updatedAt: isoDateTime,
}).meta({ id: "PrintJob" });

export const jobsResponse = z.object({ jobs: z.array(job) });

export const jobDetail = job.extend({ text: z.string(), html: z.string() });

export const jobAckResponse = z.object({ id: z.string(), status: jobStatus });

export const previewResponse = z.object({ text: z.string(), html: z.string(), escposBase64: z.string() });

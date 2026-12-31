import { z } from "zod";
import type { Align, Size } from "./escpos.ts";
import * as e from "./escpos.ts";

// ---- schema -------------------------------------------------------------------

const alignEnum = z.enum(["left", "center", "right"]);
const sizeEnum = z.enum(["normal", "wide", "tall", "double"]);
const str = (max: number) => z.string().max(max);

export type Block =
  | { type: "text"; text: string; align?: Align; bold?: boolean; size?: Size; invert?: boolean }
  | { type: "line"; char?: string }
  | { type: "kv"; left: string; right: string }
  | { type: "each"; over: string; block: Block[] }
  | { type: "qr"; data: string }
  | { type: "barcode"; data: string }
  | { type: "feed"; lines: number }
  | { type: "cut" };

export const blockSchema: z.ZodType<Block, Block> = z.lazy(() =>
  z.union([
    z.object({ type: z.literal("text"), text: str(500), align: alignEnum.optional(), bold: z.boolean().optional(), size: sizeEnum.optional(), invert: z.boolean().optional() }).strict(),
    z.object({ type: z.literal("line"), char: z.string().length(1).optional() }).strict(),
    z.object({ type: z.literal("kv"), left: str(200), right: str(200) }).strict(),
    z.object({ type: z.literal("each"), over: z.string().regex(/^[\w.]+$/).max(60), block: z.array(blockSchema).max(50) }).strict(),
    z.object({ type: z.literal("qr"), data: str(500) }).strict(),
    z.object({ type: z.literal("barcode"), data: str(100) }).strict(),
    z.object({ type: z.literal("feed"), lines: z.number().int().min(0).max(20) }).strict(),
    z.object({ type: z.literal("cut") }).strict(),
  ]),
);

export const templateSchema = z.object({
  widthChars: z.number().int().min(20).max(64),
  blocks: z.array(blockSchema).max(200),
}).strict();

export type Template = z.infer<typeof templateSchema>;

export function parseTemplateJson(json: string): Template {
  return templateSchema.parse(JSON.parse(json));
}

// ---- variable substitution ----------------------------------------------------

export type Data = Record<string, unknown>;

function lookup(path: string, scopes: Data[]): unknown {
  const parts = path.split(".");
  for (let i = scopes.length - 1; i >= 0; i--) {
    let cur: unknown = scopes[i];
    let ok = true;
    for (const p of parts) {
      if (cur !== null && typeof cur === "object" && p in (cur as object)) cur = (cur as Data)[p];
      else { ok = false; break; }
    }
    if (ok) return cur;
  }
  return undefined;
}

function asText(v: unknown): string {
  return typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "";
}

/** Replaces {{a.b}}; unknown variables render as empty. `allEmpty` is true when the string had variables and all were empty. */
export function substitute(src: string, scopes: Data[]): { text: string; allEmpty: boolean } {
  let vars = 0;
  let nonEmpty = 0;
  const text = src.replace(/\{\{\s*([\w.@]+)\s*\}\}/g, (_m, path: string) => {
    vars++;
    const v = asText(lookup(path, scopes));
    if (v.trim() !== "") nonEmpty++;
    return v;
  });
  return { text, allEmpty: vars > 0 && nonEmpty === 0 };
}

// ---- layout -------------------------------------------------------------------

type Op =
  | { k: "text"; text: string; align: Align; bold: boolean; size: Size; invert: boolean }
  | { k: "qr"; data: string }
  | { k: "barcode"; data: string }
  | { k: "feed"; n: number }
  | { k: "cut" };

const effWidth = (width: number, size: Size) => (size === "wide" || size === "double" ? Math.floor(width / 2) : width);

function layout(blocks: Block[], width: number, scopes: Data[], ops: Op[], depth = 0): void {
  if (depth > 4) return;
  for (const blk of blocks) {
    switch (blk.type) {
      case "text": {
        const { text, allEmpty } = substitute(blk.text, scopes);
        if (allEmpty) break;
        const size = blk.size ?? "normal";
        for (const line of text.split(/\r?\n/).flatMap((l) => e.wrap(e.transliterate(l), effWidth(width, size)))) {
          ops.push({ k: "text", text: line, align: blk.align ?? "left", bold: blk.bold ?? false, size, invert: blk.invert ?? false });
        }
        break;
      }
      case "line":
        ops.push({ k: "text", text: e.transliterate(blk.char ?? "-").slice(0, 1).repeat(width), align: "left", bold: false, size: "normal", invert: false });
        break;
      case "kv": {
        const l = substitute(blk.left, scopes);
        const r = substitute(blk.right, scopes);
        if (l.allEmpty || r.allEmpty) break;
        const left = e.transliterate(l.text).trim();
        const right = e.transliterate(r.text).trim().slice(0, width);
        const room = Math.max(1, width - right.length - (right ? 1 : 0));
        const parts = e.wrap(left, room);
        if (parts.length === 0) parts.push("");
        parts.forEach((p, i) => {
          const isLast = i === parts.length - 1;
          const line = isLast && right ? p.padEnd(width - right.length, " ") + right : p;
          ops.push({ k: "text", text: line, align: "left", bold: false, size: "normal", invert: false });
        });
        break;
      }
      case "each": {
        const list = lookup(blk.over, scopes);
        if (!Array.isArray(list)) break;
        list.slice(0, 500).forEach((item, i) => {
          const scope: Data = item !== null && typeof item === "object" ? { ...(item as Data), "@index": i + 1 } : { "@index": i + 1, "@item": item };
          layout(blk.block, width, [...scopes, scope], ops, depth + 1);
        });
        break;
      }
      case "qr": {
        const d = e.transliterate(substitute(blk.data, scopes).text);
        if (d) ops.push({ k: "qr", data: d });
        break;
      }
      case "barcode": {
        const d = e.transliterate(substitute(blk.data, scopes).text);
        if (d) ops.push({ k: "barcode", data: d });
        break;
      }
      case "feed": ops.push({ k: "feed", n: blk.lines }); break;
      case "cut": ops.push({ k: "cut" }); break;
    }
  }
}

// ---- outputs ------------------------------------------------------------------

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function padFor(text: string, align: Align, width: number): string {
  if (align === "center") return " ".repeat(Math.max(0, Math.floor((width - text.length) / 2))) + text;
  if (align === "right") return " ".repeat(Math.max(0, width - text.length)) + text;
  return text;
}

export interface Rendered {
  bytes: Buffer;
  text: string;
  /** Escaped, monospace-friendly HTML fragment. All customer data is HTML-escaped. */
  html: string;
}

/** One template, three outputs: ESC/POS bytes, plain-text preview, escaped HTML preview. */
export function render(template: Template, data: Data): Rendered {
  const width = template.widthChars;
  const ops: Op[] = [];
  layout(template.blocks, width, [data], ops);

  const bytes: Buffer[] = [e.init()];
  const textLines: string[] = [];
  const htmlLines: string[] = [];

  for (const op of ops) {
    switch (op.k) {
      case "text": {
        const seq: Buffer[] = [e.align(op.align)];
        if (op.bold) seq.push(e.bold(true));
        if (op.size !== "normal") seq.push(e.size(op.size));
        if (op.invert) seq.push(e.invert(true));
        seq.push(Buffer.from(op.text, "ascii"), e.lf());
        if (op.invert) seq.push(e.invert(false));
        if (op.size !== "normal") seq.push(e.size("normal"));
        if (op.bold) seq.push(e.bold(false));
        bytes.push(...seq);
        const eff = effWidth(width, op.size);
        const shown = padFor(op.text, op.align, eff).replace(/\s+$/, "");
        textLines.push(shown);
        let h = escapeHtml(shown);
        if (op.invert) h = `<span class="inv">${h}</span>`;
        if (op.size !== "normal") h = `<span class="size-${op.size}">${h}</span>`;
        if (op.bold) h = `<b>${h}</b>`;
        htmlLines.push(h);
        break;
      }
      case "qr":
        bytes.push(e.align("center"), e.qr(op.data), e.lf(), e.align("left"));
        textLines.push(padFor(`[QR: ${op.data}]`, "center", width));
        htmlLines.push(`<span class="code">${escapeHtml(padFor(`[QR: ${op.data}]`, "center", width))}</span>`);
        break;
      case "barcode":
        bytes.push(e.align("center"), e.barcode128(op.data), e.lf(), e.align("left"));
        textLines.push(padFor(`[BARCODE: ${op.data}]`, "center", width));
        htmlLines.push(`<span class="code">${escapeHtml(padFor(`[BARCODE: ${op.data}]`, "center", width))}</span>`);
        break;
      case "feed":
        bytes.push(e.feed(op.n));
        for (let i = 0; i < op.n; i++) { textLines.push(""); htmlLines.push(""); }
        break;
      case "cut": {
        bytes.push(e.cut());
        const mark = "- ".repeat(Math.max(1, Math.floor((width - 7) / 4))).trim();
        const line = padFor(`${mark} cut ${mark}`.slice(0, width), "center", width).trimEnd();
        textLines.push(line);
        htmlLines.push(`<span class="cut">${escapeHtml(line)}</span>`);
        break;
      }
    }
  }

  return {
    bytes: Buffer.concat(bytes),
    text: textLines.join("\n") + "\n",
    html: `<pre class="ticket">${htmlLines.join("\n")}</pre>`,
  };
}

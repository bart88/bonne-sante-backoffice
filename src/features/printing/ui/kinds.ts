import type { components } from "../../../ui/api/types";

export type PrintKind = components["schemas"]["PrintKind"];
export type PrinterKind = components["schemas"]["PrinterKind"];
export type Printer = components["schemas"]["Printer"];
export type PrintTemplate = components["schemas"]["PrintTemplate"];
export type TemplateBody = PrintTemplate["body"];

export const KINDS: readonly { id: PrintKind; label: string }[] = [
  { id: "order", label: "Order ticket" },
  { id: "delivery", label: "Delivery ticket" },
  { id: "pickup", label: "Pickup ticket" },
  { id: "batch", label: "Batch label" },
];
export const kindLabel = (k: string): string => KINDS.find((x) => x.id === k)?.label ?? k;
export const asKind = (v: string): PrintKind => KINDS.find((x) => x.id === v)?.id ?? "order";

export const PRINTER_KINDS: readonly { id: PrinterKind; label: string }[] = [
  { id: "virtual", label: "Virtual (on-screen)" },
  { id: "network", label: "Network (Wi-Fi/LAN)" },
  { id: "ble", label: "Bluetooth (BLE)" },
];
export const asPrinterKind = (v: string): PrinterKind => PRINTER_KINDS.find((x) => x.id === v)?.id ?? "virtual";
export const PRINTER_BADGE: Record<PrinterKind, "info" | "ok" | "warn"> = { virtual: "info", network: "ok", ble: "warn" };

export const SAMPLE_TEMPLATE: TemplateBody = {
  widthChars: 42,
  blocks: [
    { type: "text", text: "BONNE SANTE", align: "center", bold: true, size: "double" },
    { type: "text", text: "{{number}}", align: "center", bold: true },
    { type: "line" },
    { type: "kv", left: "Customer", right: "{{customerName}}" },
    { type: "each", over: "lines", block: [{ type: "text", text: "{{label}}" }] },
    { type: "feed", lines: 3 },
    { type: "cut" },
  ],
};

export const BLOCK_REFERENCE: readonly { type: string; description: string; example: string }[] = [
  { type: "text", description: "Prints text. Optional: align (left|center|right), bold, size (normal|wide|tall|double), invert.", example: '{ "type": "text", "text": "Hello {{customerName}}", "align": "center", "bold": true }' },
  { type: "line", description: "A full-width rule. Optional char (one character).", example: '{ "type": "line", "char": "=" }' },
  { type: "kv", description: "Left text and right-aligned value on one line.", example: '{ "type": "kv", "left": "Total", "right": "{{total}}" }' },
  { type: "each", description: "Repeats nested blocks for every item of a list (over = variable name).", example: '{ "type": "each", "over": "lines", "block": [{ "type": "text", "text": "{{label}}" }] }' },
  { type: "qr", description: "A QR code.", example: '{ "type": "qr", "data": "{{number}}" }' },
  { type: "barcode", description: "A barcode.", example: '{ "type": "barcode", "data": "{{number}}" }' },
  { type: "feed", description: "Blank lines (0 to 20).", example: '{ "type": "feed", "lines": 3 }' },
  { type: "cut", description: "Cut the paper.", example: '{ "type": "cut" }' },
];

/** Structural check only (the server validates every block); narrows `unknown` from JSON.parse. */
export function isTemplateBody(v: unknown): v is TemplateBody {
  return typeof v === "object" && v !== null && "widthChars" in v && typeof v.widthChars === "number" && "blocks" in v && Array.isArray(v.blocks);
}

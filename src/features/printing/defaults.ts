import type { Template } from "./template.ts";
import type { PrintKind } from "./data.ts";

const W = 42;

export const DEFAULT_TEMPLATES: { name: string; kind: PrintKind; body: Template }[] = [
  {
    name: "Order ticket", kind: "order",
    body: {
      widthChars: W,
      blocks: [
        { type: "text", text: "BONNE SANTE", align: "center", bold: true },
        { type: "text", text: "{{number}}", align: "center", bold: true, size: "double" },
        { type: "text", text: "{{fulfilment}}", align: "center", invert: true },
        { type: "line" },
        { type: "text", text: "{{customer.name}}", bold: true },
        { type: "text", text: "{{customer.phone}}" },
        { type: "text", text: "{{address}}" },
        { type: "line" },
        { type: "each", over: "lines", block: [
          { type: "text", text: "{{qty}} x {{name}}", bold: true },
          { type: "text", text: "   {{variant}}" },
          { type: "text", text: "   {{options}}" },
          { type: "text", text: "   Batch: {{batches}}" },
        ] },
        { type: "line" },
        { type: "kv", left: "Delivery", right: "{{deliveryFeeFormatted}}" },
        { type: "kv", left: "Total", right: "{{totalFormatted}}" },
        { type: "kv", left: "Payment", right: "{{paymentStatus}}" },
        { type: "text", text: "Notes: {{notes}}" },
        { type: "text", text: "Printed {{printedAt}}", align: "center" },
        { type: "feed", lines: 3 },
        { type: "cut" },
      ],
    },
  },
  {
    name: "Delivery slip", kind: "delivery",
    body: {
      widthChars: W,
      blocks: [
        { type: "text", text: "DELIVERY {{number}}", align: "center", bold: true, size: "wide" },
        { type: "line" },
        { type: "text", text: "{{customer.name}}", bold: true },
        { type: "text", text: "{{customer.phone}}" },
        { type: "text", text: "{{address}}", bold: true },
        { type: "line" },
        { type: "text", text: "{{itemsSummary}}" },
        { type: "text", text: "Notes: {{notes}}" },
        { type: "kv", left: "Payment", right: "{{paymentStatus}}" },
        { type: "feed", lines: 3 },
        { type: "cut" },
      ],
    },
  },
  {
    name: "Pickup slip", kind: "pickup",
    body: {
      widthChars: W,
      blocks: [
        { type: "text", text: "PICKUP {{number}}", align: "center", bold: true, size: "wide" },
        { type: "line" },
        { type: "text", text: "{{customer.name}}", bold: true },
        { type: "each", over: "lines", block: [{ type: "text", text: "{{label}}" }] },
        { type: "line" },
        { type: "kv", left: "Payment", right: "{{paymentStatus}}" },
        { type: "kv", left: "Ready", right: "{{readyAt}}" },
        { type: "feed", lines: 3 },
        { type: "cut" },
      ],
    },
  },
  {
    name: "Batch label", kind: "batch",
    body: {
      widthChars: W,
      blocks: [
        { type: "text", text: "{{productName}}", align: "center", bold: true, size: "double" },
        { type: "line" },
        { type: "kv", left: "Batch", right: "{{batchNumber}}" },
        { type: "kv", left: "Made", right: "{{madeOn}}" },
        { type: "kv", left: "Best before", right: "{{bestBefore}}" },
        { type: "kv", left: "Quantity", right: "{{quantity}}" },
        { type: "qr", data: "{{batchNumber}}" },
        { type: "barcode", data: "{{batchNumber}}" },
        { type: "feed", lines: 3 },
        { type: "cut" },
      ],
    },
  },
];

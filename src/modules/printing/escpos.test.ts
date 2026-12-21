import { test } from "node:test";
import assert from "node:assert/strict";
import { render, templateSchema, substitute } from "./template.ts";
import type { Template } from "./template.ts";
import * as e from "./escpos.ts";

const tpl = (blocks: Template["blocks"], widthChars = 42): Template => templateSchema.parse({ widthChars, blocks });
const has = (buf: Buffer, bytes: number[]) => buf.includes(Buffer.from(bytes));

test("output starts with ESC @ and ends with the partial cut", () => {
  const out = render(tpl([{ type: "text", text: "hi" }, { type: "cut" }]), {});
  assert.deepEqual([...out.bytes.subarray(0, 2)], [0x1b, 0x40]);
  assert.deepEqual([...out.bytes.subarray(-4)], [0x1d, 0x56, 66, 3]);
});

test("align, bold, size and invert sequences are emitted and reset", () => {
  const out = render(tpl([{ type: "text", text: "X", align: "center", bold: true, size: "double", invert: true }]), {});
  const expected = Buffer.concat([
    Buffer.from([0x1b, 0x40]),
    Buffer.from([0x1b, 0x61, 1]), Buffer.from([0x1b, 0x45, 1]), Buffer.from([0x1d, 0x21, 0x11]), Buffer.from([0x1d, 0x42, 1]),
    Buffer.from("X"), Buffer.from([0x0a]),
    Buffer.from([0x1d, 0x42, 0]), Buffer.from([0x1d, 0x21, 0x00]), Buffer.from([0x1b, 0x45, 0]),
  ]);
  assert.deepEqual(out.bytes, expected);
  assert.ok(has(render(tpl([{ type: "text", text: "a", align: "right" }]), {}).bytes, [0x1b, 0x61, 2]));
  assert.ok(has(render(tpl([{ type: "text", text: "a", size: "wide" }]), {}).bytes, [0x1d, 0x21, 0x10]));
  assert.ok(has(render(tpl([{ type: "text", text: "a", size: "tall" }]), {}).bytes, [0x1d, 0x21, 0x01]));
});

test("feed uses ESC d n", () => {
  assert.ok(has(render(tpl([{ type: "feed", lines: 4 }]), {}).bytes, [0x1b, 0x64, 4]));
});

test("QR block: model, size, EC, store (len+3), print", () => {
  const out = render(tpl([{ type: "qr", data: "ABC" }]), {}).bytes;
  const store = Buffer.from([0x1d, 0x28, 0x6b, 6, 0, 0x31, 0x50, 0x30, 0x41, 0x42, 0x43]);
  assert.ok(out.includes(store));
  assert.ok(has(out, [0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]));
  assert.ok(has(out, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 6]));
  assert.ok(has(out, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]));
  assert.ok(out.indexOf(store) < out.indexOf(Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30])));
});

test("CODE128 barcode: GS k 73 n {B data", () => {
  const out = render(tpl([{ type: "barcode", data: "261221-ORG-01" }]), {}).bytes;
  const data = "{B261221-ORG-01";
  assert.ok(out.includes(Buffer.concat([Buffer.from([0x1d, 0x6b, 73, data.length]), Buffer.from(data)])));
});

test("text is transliterated to ASCII", () => {
  assert.equal(e.transliterate("Café “quoted” 3×2 – ok… ñ"), 'Cafe "quoted" 3x2 - ok... n');
  assert.equal(e.transliterate("日本"), "??");
  const out = render(tpl([{ type: "text", text: "Crème brûlée ×2" }]), {});
  assert.ok(out.bytes.includes(Buffer.from("Creme brulee x2")));
  for (const b of out.bytes.subarray(0)) assert.ok(b < 0x80);
});

test("long text wraps at widthChars, hard-breaking long words", () => {
  const out = render(tpl([{ type: "text", text: "aaaa bbbb cccc dddd eeee" }], 20), {});
  assert.deepEqual(out.text.trimEnd().split("\n"), ["aaaa bbbb cccc dddd", "eeee"]);
  assert.deepEqual(e.wrap("x".repeat(25), 10), ["x".repeat(10), "x".repeat(10), "xxxxx"]);
  for (const l of render(tpl([{ type: "text", text: "word ".repeat(40) }], 30), {}).text.split("\n")) assert.ok(l.length <= 30);
  // wide text has half the columns
  const wide = render(tpl([{ type: "text", text: "x".repeat(30), size: "wide" }], 20), {});
  assert.deepEqual(wide.text.trimEnd().split("\n").map((l) => l.length), [10, 10, 10]);
});

test("kv pads left and right to widthChars and wraps a long left", () => {
  const out = render(tpl([{ type: "kv", left: "Total", right: "$12.00" }], 24), {});
  assert.equal(out.text.split("\n")[0], "Total             $12.00");
  assert.equal(out.text.split("\n")[0]!.length, 24);
  const long = render(tpl([{ type: "kv", left: "A very long item name that wraps", right: "$5.00" }], 24), {}).text.split("\n");
  assert.ok(long.every((l) => l.length <= 24));
  assert.ok(long.some((l) => l.endsWith("$5.00")));
});

test("each repeats child blocks per element with item scope falling back to root", () => {
  const out = render(tpl([{ type: "each", over: "lines", block: [{ type: "text", text: "{{qty}} x {{name}} for {{customer}}" }] }]), {
    customer: "Ann", lines: [{ qty: 2, name: "Meatloaf" }, { qty: 1, name: "Dental" }],
  });
  assert.deepEqual(out.text.trimEnd().split("\n"), ["2 x Meatloaf for Ann", "1 x Dental for Ann"]);
  assert.equal(render(tpl([{ type: "each", over: "nothing", block: [{ type: "text", text: "x" }] }]), {}).text, "\n");
});

test("missing variables render empty; all-empty text blocks are skipped", () => {
  assert.deepEqual(substitute("a{{missing.deep}}b", [{}]), { text: "ab", allEmpty: true });
  const out = render(tpl([{ type: "text", text: "Notes: {{notes}}" }, { type: "text", text: "{{nope}}" }, { type: "text", text: "static" }]), { notes: "x" });
  assert.deepEqual(out.text.trimEnd().split("\n"), ["Notes: x", "static"]);
  assert.equal(render(tpl([{ type: "text", text: "Notes: {{notes}}" }]), {}).text.trim(), "");
});

test("HTML preview escapes customer data", () => {
  const evil = `<script>alert("x")</script> & 'q'`;
  const out = render(tpl([{ type: "text", text: "{{name}}", bold: true }, { type: "qr", data: "{{name}}" }]), { name: evil });
  assert.ok(!out.html.includes("<script>"));
  assert.ok(out.html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;"));
  assert.ok(out.html.startsWith('<pre class="ticket">'));
  assert.ok(out.html.includes("<b>"));
  assert.ok(!out.html.includes("style="));
});

test("center and right alignment pad the text preview", () => {
  const out = render(tpl([{ type: "text", text: "ab", align: "center" }, { type: "text", text: "ab", align: "right" }], 20), {});
  assert.deepEqual(out.text.split("\n").slice(0, 2), [" ".repeat(9) + "ab", " ".repeat(18) + "ab"]);
});

test("template validation rejects unknown blocks, bad widths and extra keys", () => {
  assert.throws(() => templateSchema.parse({ widthChars: 42, blocks: [{ type: "image", src: "x" }] }));
  assert.throws(() => templateSchema.parse({ widthChars: 19, blocks: [] }));
  assert.throws(() => templateSchema.parse({ widthChars: 65, blocks: [] }));
  assert.throws(() => templateSchema.parse({ widthChars: 42, blocks: [{ type: "text", text: "x", bogus: 1 }] }));
  assert.throws(() => templateSchema.parse({ widthChars: 42, blocks: [{ type: "each", over: "lines", block: [{ type: "nope" }] }] }));
  assert.doesNotThrow(() => templateSchema.parse({ widthChars: 20, blocks: [{ type: "cut" }] }));
  assert.doesNotThrow(() => templateSchema.parse({ widthChars: 64, blocks: [] }));
});

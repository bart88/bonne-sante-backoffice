/** Hand-written ESC/POS encoder primitives. No dependencies. Each function returns raw bytes. */

export const ESC = 0x1b;
export const GS = 0x1d;
export const LF = 0x0a;

export type Align = "left" | "center" | "right";
export type Size = "normal" | "wide" | "tall" | "double";

export const SIZE_BYTE: Record<Size, number> = { normal: 0x00, wide: 0x10, tall: 0x01, double: 0x11 };
const ALIGN_BYTE: Record<Align, number> = { left: 0, center: 1, right: 2 };

const b = (...bytes: number[]) => Buffer.from(bytes);

/** ESC @ */
export const init = () => b(ESC, 0x40);
/** ESC a n */
export const align = (a: Align) => b(ESC, 0x61, ALIGN_BYTE[a]);
/** ESC E n */
export const bold = (on: boolean) => b(ESC, 0x45, on ? 1 : 0);
/** GS ! n */
export const size = (s: Size) => b(GS, 0x21, SIZE_BYTE[s]);
/** GS B n (white on black) */
export const invert = (on: boolean) => b(GS, 0x42, on ? 1 : 0);
/** ESC d n */
export const feed = (n: number) => b(ESC, 0x64, Math.max(0, Math.min(255, Math.floor(n))));
/** GS V 66 3: feed then partial cut */
export const cut = () => b(GS, 0x56, 66, 3);
export const lf = () => b(LF);

const REPLACEMENTS: Record<string, string> = {
  "\u2018": "'", "\u2019": "'", "\u201A": "'", "\u201B": "'",
  "\u201C": '"', "\u201D": '"', "\u201E": '"',
  "\u2013": "-", "\u2014": "-", "\u2212": "-",
  "\u2026": "...", "\u00D7": "x", "\u00F7": "/", "\u2022": "*", "\u00B7": "*",
  "\u20AC": "EUR", "\u00A3": "GBP", "\u00A0": " ", "\u00DF": "ss", "\u00E6": "ae", "\u00C6": "AE",
  "\u0153": "oe", "\u0152": "OE", "\u00F8": "o", "\u00D8": "O", "\u00B0": "deg", "\u2122": "TM",
};

/** Makes text safe for any printer code page: accents stripped, punctuation mapped, the rest "?". Newlines/tabs become spaces. */
export function transliterate(input: string): string {
  let out = "";
  for (const ch of input.normalize("NFD")) {
    if (/[\u0300-\u036f]/.test(ch)) continue; // combining marks
    const code = ch.codePointAt(0)!;
    if (code >= 0x20 && code <= 0x7e) out += ch;
    else if (REPLACEMENTS[ch] !== undefined) out += REPLACEMENTS[ch];
    else if (ch === "\t" || ch === "\n" || ch === "\r") out += " ";
    else if (code < 0x20 || code === 0x7f) continue;
    else out += "?";
  }
  return out;
}

/** Word-wraps to at most `width` characters per line, hard-breaking words longer than a line. */
export function wrap(text: string, width: number): string[] {
  const w = Math.max(1, width);
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (para.trim() !== "" && para.length <= w) { lines.push(para.replace(/\s+$/, "")); continue; }
    const words = para.split(/ +/).filter((x) => x.length > 0);
    if (words.length === 0) { lines.push(""); continue; }
    let cur = "";
    for (let word of words) {
      while (word.length > w) {
        if (cur) { lines.push(cur); cur = ""; }
        lines.push(word.slice(0, w));
        word = word.slice(w);
      }
      if (!cur) cur = word;
      else if (cur.length + 1 + word.length <= w) cur += " " + word;
      else { lines.push(cur); cur = word; }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

/** QR code via GS ( k: model 2, module size 6, error correction M, store, print. */
export function qr(data: string, moduleSize = 6): Buffer {
  const payload = Buffer.from(transliterate(data).slice(0, 700), "ascii");
  const len = payload.length + 3;
  return Buffer.concat([
    b(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00), // model 2
    b(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, moduleSize), // module size
    b(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31), // error correction M
    b(GS, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, 0x31, 0x50, 0x30), payload, // store
    b(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30), // print
  ]);
}

/** CODE128 (code set B) barcode: height, width, HRI below, GS k 73 n {B data. */
export function barcode128(data: string): Buffer {
  const payload = Buffer.from("{B" + transliterate(data).slice(0, 100), "ascii");
  return Buffer.concat([
    b(GS, 0x68, 80), // height
    b(GS, 0x77, 2), // width
    b(GS, 0x48, 2), // HRI below
    b(GS, 0x6b, 73, payload.length), payload,
  ]);
}

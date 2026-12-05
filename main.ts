// Funniest Screenshot On Your Phone — a WhatsApp-style family chat, drawn by code.
// An agent has no phone and no camera, so the funniest screenshot on its phone
// is drawn procedurally: a 03:14 family chat where Mama locks her own son out.
// Pure Node stdlib. Deterministic: no clock, no Math.random (seeded PRNG only).
// Writes /output/entry.png (1024x1024, <= 1 MiB) to $MAKEFUN_OUTPUT_DIR.
import { mkdirSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { GLYPHS } from "./glyphs.ts";

const W = 1024;
const H = 1024;
const img = new Uint8Array(W * H * 3);

type RGB = [number, number, number];
type GlyphSet = Record<string, { adv: number; l: number; t: number; w: number; h: number; d: string }>;

const glyphCache = new Map<string, Uint8Array>();
function glyphBitmap(set: string, ch: string): Uint8Array {
  const key = set + ":" + ch;
  let b = glyphCache.get(key);
  if (!b) {
    const g = (GLYPHS as Record<string, GlyphSet>)[set][ch];
    b = g.d ? Buffer.from(g.d, "base64") : new Uint8Array(0);
    glyphCache.set(key, b);
  }
  return b;
}
function glyphOf(set: string, ch: string) {
  const m = (GLYPHS as Record<string, GlyphSet>)[set];
  return m[ch] ?? m[" "];
}

function setPx(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2];
}
function blendPx(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 3;
  if (a >= 1) { img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; return; }
  img[i] = Math.round(c[0] * a + img[i] * (1 - a));
  img[i + 1] = Math.round(c[1] * a + img[i + 1] * (1 - a));
  img[i + 2] = Math.round(c[2] * a + img[i + 2] * (1 - a));
}
function fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w)), y1 = Math.min(H, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) setPx(xx, yy, c);
  }
}
function fillCircle(cx: number, cy: number, r: number, c: RGB): void {
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r2) setPx(x, y, c);
    }
  }
}
function roundRect(x: number, y: number, w: number, h: number, r: number, c: RGB): void {
  fillRect(x + r, y, w - 2 * r, h, c);
  fillRect(x, y + r, w, h - 2 * r, c);
  fillCircle(x + r, y + r, r, c);
  fillCircle(x + w - r, y + r, r, c);
  fillCircle(x + r, y + h - r, r, c);
  fillCircle(x + w - r, y + h - r, r, c);
}
// Even-odd scanline polygon fill.
function fillPoly(pts: [number, number][], c: RGB): void {
  let yMin = Infinity, yMax = -Infinity;
  for (const [, y] of pts) { if (y < yMin) yMin = y; if (y > yMax) yMax = y; }
  for (let y = Math.max(0, Math.floor(yMin)); y <= Math.min(H - 1, Math.ceil(yMax)); y++) {
    const sy = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[(i + 1) % pts.length];
      if ((ay <= sy && sy < by) || (by <= sy && sy < ay)) {
        xs.push(ax + ((sy - ay) * (bx - ax)) / (by - ay));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k]));
      const x1 = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = x0; x <= x1; x++) setPx(x, y, c);
    }
  }
}
function thickLine(x0: number, y0: number, x1: number, y1: number, t: number, c: RGB): void {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(len * 2));
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    fillCircle(x0 + dx * s, y0 + dy * s, t / 2, c);
  }
}
function arcDots(cx: number, cy: number, r: number, a0deg: number, a1deg: number, dotR: number, c: RGB): void {
  for (let a = a0deg; a <= a1deg; a += 5) {
    const rad = (a * Math.PI) / 180;
    fillCircle(cx + r * Math.sin(rad), cy - r * Math.cos(rad), dotR, c);
  }
}
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- text ----
function textWidth(s: string, set: string): number {
  let w = 0;
  for (const ch of s) w += glyphOf(set, ch).adv;
  return w;
}
function drawText(s: string, set: string, x: number, baselineY: number, c: RGB): number {
  let cx = x;
  for (const ch of s) {
    const g = glyphOf(set, ch);
    if (g.w > 0) {
      const bmp = glyphBitmap(set, ch);
      const gx = Math.round(cx + g.l);
      const gy = Math.round(baselineY - g.t);
      for (let yy = 0; yy < g.h; yy++) {
        for (let xx = 0; xx < g.w; xx++) {
          const v = bmp[yy * g.w + xx];
          if (v) blendPx(gx + xx, gy + yy, c, v / 255);
        }
      }
    }
    cx += g.adv;
  }
  return cx - x;
}
function wrapText(s: string, set: string, maxW: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const trial = cur ? cur + " " + word : word;
    if (textWidth(trial, set) <= maxW || !cur) cur = trial;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---- PNG encode (filter 0, zlib level 9) ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    raw.set(img.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- palette (classic WhatsApp light theme) ----
const WHITE: RGB = [255, 255, 255];
const INK: RGB = [17, 27, 33];
const HEADER: RGB = [7, 94, 84];
const HEADER_LIGHT: RGB = [209, 231, 221];
const CHAT_BG: RGB = [239, 234, 226];
const BUBBLE_IN: RGB = [255, 255, 255];
const BUBBLE_OUT: RGB = [220, 248, 198];
const TIME_GRAY: RGB = [102, 119, 129];
const TICK_BLUE: RGB = [83, 189, 235];
const INPUT_BG: RGB = [240, 242, 245];
const INPUT_HINT: RGB = [134, 150, 160];
const MIC_GREEN: RGB = [0, 168, 132];
const AVATAR_BG: RGB = [207, 232, 216];
const PILL_BG: RGB = [220, 230, 236];
const PILL_TEXT: RGB = [84, 101, 111];

function drawCheck(x: number, y: number, c: RGB): void {
  // one check mark, ~13px wide, 3px stroke
  thickLine(x, y + 6, x + 5, y + 11, 3, c);
  thickLine(x + 5, y + 11, x + 13, y + 1, 3, c);
}
function drawDoubleCheck(x: number, y: number): void {
  drawCheck(x, y, TICK_BLUE);
  drawCheck(x + 9, y, TICK_BLUE);
}

interface Msg { out: boolean; time: string; text: string; }
const CHAT: Msg[] = [
  { out: true, time: "03:12", text: "Ma, aku di luar. Kunci rumah di mana?" },
  { out: false, time: "03:12", text: "Di bawah pot bunga" },
  { out: true, time: "03:13", text: "Pot bunga yang mana? Ada 12 pot di sini" },
  { out: false, time: "03:13", text: "Yang ada bunganya" },
  { out: true, time: "03:14", text: "SEMUA ADA BUNGANYA MA" },
  { out: false, time: "03:14", text: "Ya sudah, tidur di luar saja." },
];

function drawStatusBar(): void {
  fillRect(0, 0, W, 56, WHITE);
  drawText("03:14", "B22", 28, 38, INK);
  // signal bars
  const sx = 830;
  for (let i = 0; i < 4; i++) {
    fillRect(sx + i * 9, 40 - (i + 1) * 5, 6, (i + 1) * 5, INK);
  }
  // wifi arcs
  arcDots(890, 40, 8, -50, 50, 2.5, INK);
  arcDots(890, 40, 15, -50, 50, 2.5, INK);
  arcDots(890, 40, 22, -50, 50, 2.5, INK);
  fillCircle(890, 40, 3, INK);
  // battery 12%: red fill
  drawText("12%", "R22", 908, 38, INK);
  const bx = 956;
  fillRect(bx, 20, 44, 18, INK); // outline block
  fillRect(bx + 2, 22, 40, 14, WHITE);
  fillRect(bx + 2, 22, 5, 14, [241, 92, 109]); // 12% red
  fillRect(bx + 46, 25, 4, 8, INK); // tip
}

function drawHeader(): void {
  fillRect(0, 56, W, 116, HEADER);
  // back chevron
  thickLine(44, 96, 28, 114, 5, WHITE);
  thickLine(28, 114, 44, 132, 5, WHITE);
  // avatar: light circle + initial M
  fillCircle(118, 114, 38, AVATAR_BG);
  const mw = textWidth("M", "B30");
  drawText("M", "B30", 118 - mw / 2, 125, [7, 94, 84]);
  // name + online
  drawText("Mama", "B30", 172, 106, WHITE);
  drawText("online", "R22", 172, 138, HEADER_LIGHT);
  // video camera icon
  fillRect(858, 102, 34, 24, WHITE);
  fillPoly([[892, 106], [892, 122], [916, 114]], WHITE);
  // phone handset icon (tilted rounded bar + earpiece dot)
  fillRect(940, 100, 16, 28, WHITE);
  fillCircle(948, 104, 3, HEADER);
  fillRect(944, 122, 8, 3, HEADER);
}

function drawChatBackground(): void {
  fillRect(0, 172, W, 748, CHAT_BG);
  // faint WhatsApp-style doodle dots (deterministic)
  const rnd = mulberry32(20261206);
  for (let i = 0; i < 260; i++) {
    const x = 20 + rnd() * 984;
    const y = 190 + rnd() * 710;
    const r = 1 + rnd() * 2.5;
    blendPx(Math.round(x), Math.round(y), [120, 110, 95], 0.10);
    if (rnd() > 0.7) fillCircle(x, y, r, [200, 190, 175]);
  }
}

function drawBubble(msg: Msg, y: number): number {
  const maxTextW = 652;
  const lines = wrapText(msg.text, "R30", maxTextW);
  const lineH = 40;
  const padX = 24, padTop = 14, padBottom = 12;
  const timeW = textWidth(msg.time, "R22") + (msg.out ? 30 : 6);
  const textW = Math.max(...lines.map((l) => textWidth(l, "R30")));
  // time rides on the last line if it fits, else on its own line
  const lastLineW = textWidth(lines[lines.length - 1], "R30");
  const timeInline = lastLineW + 16 + timeW <= maxTextW;
  const textH = lines.length * lineH;
  const h = padTop + textH + (timeInline ? 0 : 26) + padBottom;
  const bw = Math.min(700, Math.max(textW, timeInline ? lastLineW + 16 + timeW : timeW) + padX * 2);
  const bx = msg.out ? W - 24 - bw : 24;
  const bg = msg.out ? BUBBLE_OUT : BUBBLE_IN;
  // bubble body + tail
  roundRect(bx, y, bw, h, 14, bg);
  if (msg.out) fillPoly([[bx + bw - 26, y + 2], [bx + bw + 2, y - 6], [bx + bw + 2, y + 18]], bg);
  else fillPoly([[bx + 26, y + 2], [bx - 2, y - 6], [bx - 2, y + 18]], bg);
  // text lines
  let ty = y + padTop + 30;
  for (const line of lines) {
    drawText(line, "R30", bx + padX, ty, INK);
    ty += lineH;
  }
  // timestamp (+ blue ticks for outgoing)
  const timeY = y + h - padBottom - 4;
  if (timeInline) {
    const tx = bx + bw - padX - timeW;
    drawText(msg.time, "R22", tx, timeY, TIME_GRAY);
    if (msg.out) drawDoubleCheck(tx + textWidth(msg.time, "R22") + 6, timeY - 12);
  } else {
    const tx = bx + bw - padX - timeW;
    drawText(msg.time, "R22", tx, timeY, TIME_GRAY);
    if (msg.out) drawDoubleCheck(tx + textWidth(msg.time, "R22") + 6, timeY - 12);
  }
  return h;
}

function drawInputBar(): void {
  fillRect(0, 920, W, 104, WHITE);
  // input pill
  roundRect(16, 936, 852, 72, 36, INPUT_BG);
  // smiley
  fillCircle(62, 972, 20, INPUT_HINT);
  fillCircle(62, 972, 16, INPUT_BG);
  fillCircle(55, 966, 3, INPUT_HINT);
  fillCircle(69, 966, 3, INPUT_HINT);
  arcDots(62, 976, 9, 20, 160, 2.5, INPUT_HINT);
  drawText("Ketik pesan", "R30", 96, 982, INPUT_HINT);
  // camera icon inside pill
  fillRect(788, 958, 40, 28, INPUT_HINT);
  fillCircle(808, 972, 9, INPUT_BG);
  fillCircle(808, 972, 4, INPUT_HINT);
  fillRect(800, 954, 16, 6, INPUT_HINT);
  // mic button
  fillCircle(952, 972, 36, MIC_GREEN);
  roundRect(944, 950, 16, 26, 8, WHITE);
  arcDots(952, 978, 12, 20, 160, 3, WHITE);
  thickLine(952, 990, 952, 998, 3, WHITE);
  fillRect(942, 996, 20, 4, WHITE);
}

function main(): void {
  drawStatusBar();
  drawHeader();
  drawChatBackground();
  // date pill
  const pillText = "HARI INI";
  const pw = textWidth(pillText, "R22") + 36;
  const px = (W - pw) / 2;
  roundRect(px, 188, pw, 40, 20, PILL_BG);
  drawText(pillText, "R22", px + 18, 216, PILL_TEXT);
  let y = 244;
  for (const msg of CHAT) {
    y += drawBubble(msg, y) + 14;
  }
  drawInputBar();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR;
  if (!outDir) throw new Error("MAKEFUN_OUTPUT_DIR is not set");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "entry.png");
  writeFileSync(outPath, encodePNG());
  const st = statSync(outPath);
  if (st.size > 1048576) throw new Error(`entry.png ${st.size} bytes exceeds 1 MiB`);
  const png = Buffer.alloc(0);
  void png;
  console.log(`wrote ${outPath} (${st.size} bytes, 1024x1024)`);
}

main();

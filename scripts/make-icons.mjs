// Dev-only: renders the PWA icons and iOS splash screens as PNGs (outputs are committed).
//   node scripts/make-icons.mjs
// Pure Node (node:zlib PNG encoder + a tiny supersampled vector rasterizer) — no dependencies.
// Keep SPLASH in sync with the <link rel="apple-touch-startup-image"> tags in index.html
// (the script prints them).
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'icons');

const BG = [0x0f, 0x11, 0x15];
const ACCENT = [0x2d, 0xd4, 0xbf]; // teal
const GRID = [0x2a, 0x30, 0x3c];

// Glyph in unit coordinates (0..1): a rising area chart with an end marker.
const PTS = [[0.14, 0.67], [0.31, 0.55], [0.46, 0.60], [0.63, 0.39], [0.80, 0.23]];
const BASE_Y = 0.77;
const LINE_W = 0.05;
const DOT_R = 0.065;
const TOP_Y = Math.min(...PTS.map((p) => p[1]));

function lineYAt(x) {
  for (let i = 0; i < PTS.length - 1; i++) {
    const [x0, y0] = PTS[i], [x1, y1] = PTS[i + 1];
    if (x >= x0 && x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return null;
}
function distSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const mix = (c, d, a) => [c[0] + (d[0] - c[0]) * a, c[1] + (d[1] - c[1]) * a, c[2] + (d[2] - c[2]) * a];

/** Colour of the glyph at unit point (u, v). */
function shade(u, v) {
  let c = BG;
  // area under the line, fading toward the baseline
  const ly = lineYAt(u);
  if (ly !== null && v >= ly && v <= BASE_Y) c = mix(c, ACCENT, 0.08 + 0.32 * (BASE_Y - v) / (BASE_Y - TOP_Y));
  // baseline
  if (Math.abs(v - BASE_Y) < 0.012 && u >= PTS[0][0] - 0.02 && u <= PTS.at(-1)[0] + 0.02) c = GRID;
  // line
  let d = Infinity;
  for (let i = 0; i < PTS.length - 1; i++) d = Math.min(d, distSeg(u, v, PTS[i], PTS[i + 1]));
  if (d < LINE_W / 2) c = ACCENT;
  // end marker: ring
  const [ex, ey] = PTS.at(-1);
  const r = Math.hypot(u - ex, v - ey);
  if (r < DOT_R) c = r < DOT_R * 0.45 ? BG : ACCENT;
  return c;
}

/**
 * Render a w×h RGB image: solid background with the glyph drawn in the square (gx, gy, gs) in pixels.
 * Pixels inside the glyph square are 4×4 supersampled.
 */
function render(w, h, gx, gy, gs, ss = 4) {
  const px = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) px.set(BG, i * 3);
  const x0 = Math.max(0, Math.floor(gx)), x1 = Math.min(w, Math.ceil(gx + gs));
  const y0 = Math.max(0, Math.floor(gy)), y1 = Math.min(h, Math.ceil(gy + gs));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = shade((x + (sx + 0.5) / ss - gx) / gs, (y + (sy + 0.5) / ss - gy) / gs);
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const n = ss * ss, o = (y * w + x) * 3;
      px[o] = Math.round(r / n); px[o + 1] = Math.round(g / n); px[o + 2] = Math.round(b / n);
    }
  }
  return px;
}

// ---------------------------------------------------------------- PNG encoder
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function write(rel, w, h, gx, gy, gs) {
  writeFileSync(join(OUT, rel), png(w, h, render(w, h, gx, gy, gs)));
  console.log(`wrote public/icons/${rel} (${w}×${h})`);
}

// ---------------------------------------------------------------- outputs
mkdirSync(join(OUT, 'splash'), { recursive: true });

// Regular icons: glyph fills the square (iOS / Android apply their own mask).
for (const [name, s] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) write(name, s, s, 0, 0, s);
// Maskable: keep the glyph inside the 80% safe-zone circle.
write('icon-maskable-512.png', 512, 512, 512 * 0.15, 512 * 0.15, 512 * 0.7);

// iOS splash screens (portrait). [cssWidth, cssHeight, devicePixelRatio, devices]
export const SPLASH = [
  [440, 956, 3, 'iPhone 16/17 Pro Max'],
  [402, 874, 3, 'iPhone 16 Pro, 17, 17 Pro'],
  [420, 912, 3, 'iPhone Air'],
  [430, 932, 3, 'iPhone 14 Pro Max, 15/16 Plus, 15 Pro Max'],
  [393, 852, 3, 'iPhone 14 Pro, 15, 15 Pro, 16'],
  [428, 926, 3, 'iPhone 12/13 Pro Max, 14 Plus'],
  [390, 844, 3, 'iPhone 12, 13, 13 Pro, 14, 16e'],
  [375, 812, 3, 'iPhone X, XS, 11 Pro, 12/13 mini'],
  [414, 896, 3, 'iPhone XS Max, 11 Pro Max'],
  [414, 896, 2, 'iPhone XR, 11'],
  [375, 667, 2, 'iPhone SE (2nd/3rd gen), 8'],
];
const links = [];
for (const [cw, ch, dpr, devices] of SPLASH) {
  const w = cw * dpr, h = ch * dpr;
  const gs = Math.round(w * 0.36);
  const file = `splash/splash-${w}x${h}.png`;
  write(file, w, h, (w - gs) / 2, (h - gs) / 2, gs);
  links.push(`    <!-- ${devices} -->\n    <link rel="apple-touch-startup-image" href="./icons/${file}" media="(device-width: ${cw}px) and (device-height: ${ch}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)" />`);
}
console.log('\nindex.html <head> tags:\n' + links.join('\n'));

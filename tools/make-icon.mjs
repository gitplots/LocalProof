// Generates renderer/icon.png and renderer/icon.ico (a green disc with a white check): node tools/make-icon.mjs
// The shape is drawn on a 64-unit grid and rendered at 256 px so Desktop and Start menu shortcuts look sharp.
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const S = 256, K = S / 64, px = Buffer.alloc(S * S * 4);
const set = (x, y, r, g, b, a) => { const i = (y * S + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a; };
const distSeg = (x, y, x1, y1, x2, y2) => {
  const dx = x2 - x1, dy = y2 - y1, t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
};
const clamp01 = v => Math.max(0, Math.min(1, v));
for (let py = 0; py < S; py++) for (let pxl = 0; pxl < S; pxl++) {
  const x = (pxl + 0.5) / K - 0.5, y = (py + 0.5) / K - 0.5; // position on the 64-unit grid
  const d = Math.hypot(x - 31.5, y - 31.5);
  if (d > 30) continue;
  const edge = clamp01((30 - d) * K);
  const c = clamp01((3.6 - Math.min(distSeg(x, y, 18, 33, 28, 43), distSeg(x, y, 28, 43, 46, 22))) * K); // 1 inside the check
  set(pxl, py, Math.round(31 + (255 - 31) * c), Math.round(111 + (255 - 111) * c), Math.round(92 + (255 - 92) * c), Math.round(255 * edge));
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y++) px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);

// .ico holding the PNG (Windows Vista and later read PNG icons); 0 in the size bytes means 256.
const ico = Buffer.alloc(22);
ico.writeUInt16LE(0, 0); ico.writeUInt16LE(1, 2); ico.writeUInt16LE(1, 4);
ico[6] = 0; ico[7] = 0; ico[8] = 0; ico[9] = 0; ico.writeUInt16LE(1, 10); ico.writeUInt16LE(32, 12);
ico.writeUInt32LE(png.length, 14); ico.writeUInt32LE(22, 18);

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'renderer');
fs.writeFileSync(path.join(dir, 'icon.png'), png);
fs.writeFileSync(path.join(dir, 'icon.ico'), Buffer.concat([ico, png]));
console.log('wrote icon.png and icon.ico', png.length);

// Generates cover.png (800x534) for gladys-sweden-crisis-alerts: plain Node, no
// dependency. A warning triangle, a radio with its waves and a map pin on a
// blue-to-yellow gradient (the colours of a generic warning, no logo: no
// right on the Krisinformation.se logo is granted).
// Usage: node scripts/cover.mjs cover.png
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const W = 800;
const H = 534;
const px = Buffer.alloc(W * H * 3);
const set = (x, y, [r, g, b], a = 1) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = px[i] * (1 - a) + r * a;
  px[i + 1] = px[i + 1] * (1 - a) + g * a;
  px[i + 2] = px[i + 2] * (1 - a) + b * a;
};
const skyAt = (x, y) => {
  const t = (x / W) * 0.7 + (y / H) * 0.3;
  return [20 + 30 * t, 60 + 40 * t, 120 + 40 * t];
};
for (let y = 0; y < H; y += 1) {
  for (let x = 0; x < W; x += 1) {
    set(x, y, skyAt(x, y));
  }
}
const white = [255, 255, 255];
const dark = [28, 38, 64];
const disc = (cx, cy, r, color, alpha = 1) => {
  for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y += 1) {
    for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x += 1) {
      const a = Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy) + 0.5));
      if (a > 0) set(x, y, color, a * alpha);
    }
  }
};
const box = (x0, y0, x1, y1, r, color, alpha = 1) => {
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const cx = Math.min(Math.max(x, x0 + r), x1 - r);
      const cy = Math.min(Math.max(y, y0 + r), y1 - r);
      const a = Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy) + 0.5));
      if (a > 0) set(x, y, color, a * alpha);
    }
  }
};
const line = (x0, y0, x1, y1, width, color) => {
  const minX = Math.floor(Math.min(x0, x1) - width);
  const maxX = Math.ceil(Math.max(x0, x1) + width);
  const minY = Math.floor(Math.min(y0, y1) - width);
  const maxY = Math.ceil(Math.max(y0, y1) + width);
  const len2 = (x1 - x0) ** 2 + (y1 - y0) ** 2 || 1;
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / len2));
      const d = Math.hypot(x - (x0 + t * (x1 - x0)), y - (y0 + t * (y1 - y0)));
      const a = Math.max(0, Math.min(1, width / 2 - d + 0.5));
      if (a > 0) set(x, y, color, a);
    }
  }
};

const yellow = [250, 205, 40];
const black = [25, 25, 30];
const red = [225, 60, 60];

disc(400, 270, 260, white, 0.05);

// A warning triangle with an exclamation mark.
const triangle = (cx, top, size, color) => {
  const h = size * 0.87;
  for (let y = top; y < top + h; y += 1) {
    const half = ((y - top) / h) * (size / 2);
    for (let x = Math.floor(cx - half); x <= cx + half; x += 1) set(x, y, color);
  }
};
triangle(250, 120, 300, yellow);
triangle(250, 165, 210, dark);
triangle(250, 180, 180, yellow);
box(240, 230, 260, 330, 6, black);
disc(250, 355, 12, black);

// A radio with its waves (the official channel to follow).
box(470, 300, 690, 430, 16, white, 0.95);
disc(530, 365, 38, dark);
disc(530, 365, 14, white);
for (let k = 0; k < 4; k += 1) box(600, 330 + k * 20, 670, 338 + k * 20, 3, dark, 0.8);
line(500, 300, 560, 230, 5, white);
for (const r of [40, 70, 100]) {
  for (let a = -0.9; a <= 0.9; a += 0.01) {
    disc(
      560 + r * Math.cos(a - Math.PI / 2) * 0.9,
      230 + r * Math.sin(a - Math.PI / 2) * 0.9,
      2.5,
      white,
      0.9,
    );
  }
}

// A map pin (a county).
disc(700, 170, 40, red);
for (let y = 175; y < 250; y += 1) {
  const half = 36 * (1 - (y - 175) / 75);
  for (let x = Math.floor(700 - half); x <= 700 + half; x += 1) set(x, y, red);
}
disc(700, 170, 16, white);
// PNG encoding.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y += 1) {
  raw[y * (W * 3 + 1)] = 0;
  px.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(process.argv[2] ?? 'cover.png', png);
console.log('cover', png.length, 'bytes');

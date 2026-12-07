#!/usr/bin/env node
// Writes icon.png: a 24×24 rising bar chart drawn on a 12×12 grid of 2×2 blocks, colour #F4F4F4 on
// transparent, which satisfies the Even Hub icon rules by construction. Then re-checks the rules
// the way the CLI does (raster scan, every unconsumed lit pixel starts a full 2×2 block).
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GRID = [
  '............',
  '..........#.',
  '..........#.',
  '.......#..#.',
  '.......#..#.',
  '....#..#..#.',
  '....#..#..#.',
  '.#..#..#..#.',
  '.#..#..#..#.',
  '.#..#..#..#.',
  '############',
  '............',
];

const W = 24;
const px = new Uint8Array(W * W * 4);
GRID.forEach((row, gy) =>
  [...row].forEach((ch, gx) => {
    if (ch !== '#') return;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const i = ((gy * 2 + dy) * W + gx * 2 + dx) * 4;
      px.set([0xf4, 0xf4, 0xf4, 0xff], i);
    }
  }),
);

// Validate like `evenhub` does before upload.
const lit = (x, y) => x < W && y < W && px[(y * W + x) * 4 + 3] === 255;
for (let i = 0; i < W * W; i++) {
  const a = px[i * 4 + 3];
  if (a !== 0 && !(a === 255 && px[i * 4] === 0xf4 && px[i * 4 + 1] === 0xf4 && px[i * 4 + 2] === 0xf4)) throw new Error(`bad colour at ${i % W},${(i / W) | 0}`);
}
const used = new Set();
for (let y = 0; y < W; y++)
  for (let x = 0; x < W; x++) {
    if (!lit(x, y) || used.has(`${x},${y}`)) continue;
    if (x === W - 1 || y === W - 1 || !lit(x + 1, y) || !lit(x, y + 1) || !lit(x + 1, y + 1)) throw new Error(`incomplete 2×2 block at ${x},${y}`);
    for (const k of [`${x},${y}`, `${x + 1},${y}`, `${x},${y + 1}`, `${x + 1},${y + 1}`]) used.add(k);
  }

// Minimal PNG encoder (RGBA, 8-bit, no interlace).
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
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
ihdr.writeUInt32BE(W, 4);
ihdr.set([8, 6, 0, 0, 0], 8);
const raw = Buffer.alloc(W * (W * 4 + 1));
for (let y = 0; y < W; y++) {
  raw[y * (W * 4 + 1)] = 0; // filter: none
  Buffer.from(px.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
]);
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'icon.png');
writeFileSync(out, png);
console.log(`icon.png written (${png.length} bytes, ${used.size / 4} blocks, rules OK)`);

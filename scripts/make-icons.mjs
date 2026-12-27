import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";

const root = resolve(process.cwd());
const outDir = join(root, "assets/icons");
mkdirSync(outDir, { recursive: true });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let k = 0; k < 8; k += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const name = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([length, name, data, crc]);
}

function encodePng(width, height, painter) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = painter(x / width, y / height, x, y);
      const offset = row + 1 + x * 4;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
      raw[offset + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (edge0, edge1, value) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const mixColor = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const rgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16)
];
const toRgba = (color, alpha = 1) => [
  Math.round(clamp01(color[0] / 255) * 255),
  Math.round(clamp01(color[1] / 255) * 255),
  Math.round(clamp01(color[2] / 255) * 255),
  Math.round(clamp01(alpha) * 255)
];

const NIGHT_DEEP = rgb("#080d18");
const NIGHT_MID = rgb("#142238");
const NIGHT_LIGHT = rgb("#2b4b7c");
const CREAM = rgb("#fff6e8");
const AMBER = rgb("#ffc95c");
const ORANGE = rgb("#ff7c51");
const TEAL = rgb("#8be7dd");

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function cover(distance, halfWidth, feather = 0.012) {
  return 1 - smoothstep(halfWidth - feather, halfWidth + feather, distance);
}

function roundedAlpha(u, v, radius) {
  const dx = Math.max(Math.abs(u - 0.5) - (0.5 - radius), 0);
  const dy = Math.max(Math.abs(v - 0.5) - (0.5 - radius), 0);
  return 1 - smoothstep(radius - 0.006, radius + 0.006, Math.hypot(dx, dy));
}

function iconBackground(u, v, x, y) {
  const gradient = clamp01(u * 0.35 + v * 0.65);
  let color = mixColor(NIGHT_DEEP, NIGHT_MID, gradient);
  const cool = Math.exp(-(((u - 0.82) ** 2) * 3.2 + ((v - 0.14) ** 2) * 3.6) * 4.4);
  color = mixColor(color, NIGHT_LIGHT, cool * 0.65);
  const warm = Math.exp(-(((u - 0.16) ** 2) * 3.0 + ((v - 0.92) ** 2) * 3.4) * 5);
  color = mixColor(color, ORANGE, warm * 0.52);
  const ripple = Math.sin((u * 1.1 + v * 1.4) * Math.PI * 2) * 0.5 + 0.5;
  color = mixColor(color, TEAL, ripple * 0.025);
  return color;
}

function iconArtwork(u, v, x, y, { maskable = false } = {}) {
  let color = iconBackground(u, v, x, y);
  let alpha = 1;
  if (!maskable) {
    alpha = roundedAlpha(u, v, 0.215);
  }
  const scale = maskable ? 0.78 : 0.92;
  const kx = (u - 0.5) / scale + 0.5;
  const ky = (v - 0.5) / scale + 0.5;
  const half = 0.054;
  const feather = 0.01;
  const kShape = (px, py) =>
    Math.min(
      segmentDistance(px, py, 0.32, 0.235, 0.32, 0.765),
      segmentDistance(px, py, 0.345, 0.5, 0.655, 0.285),
      segmentDistance(px, py, 0.345, 0.5, 0.7, 0.76)
    );
  const shadow = cover(kShape(kx - 0.014, ky + 0.022), half + 0.016, feather);
  color = mixColor(color, [0, 0, 0], shadow * 0.34);
  const ink = cover(kShape(kx, ky), half, feather);
  color = mixColor(color, CREAM, ink);
  const dotDistance = Math.hypot(kx - 0.742, ky - 0.22);
  const dot = cover(dotDistance, 0.052, 0.012);
  color = mixColor(color, AMBER, dot);
  const barDistance = segmentDistance(kx, ky, 0.315, 0.838, 0.575, 0.838);
  const bar = cover(barDistance, 0.016, 0.01);
  color = mixColor(color, mixColor(AMBER, ORANGE, 0.35), bar);
  if (!maskable) {
    color = mixColor(color, [0, 0, 0], smoothstep(0.72, 1.02, Math.hypot(u - 0.5, v - 0.45)) * 0.14);
  }
  return toRgba(color, alpha);
}

const GLYPHS = {
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "00110", "00110"],
  "/": ["00001", "00001", "00010", "00100", "01000", "10000", "10000"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10101", "10011", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"]
};

function buildTextMask(text, cell, x0, y0, width, height) {
  const mask = new Uint8Array(width * height);
  let cursorX = x0;
  for (const char of text) {
    const glyph = GLYPHS[char] || GLYPHS[" "];
    for (let row = 0; row < 7; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        if (glyph[row][col] !== "1") continue;
        const startX = cursorX + col * cell;
        const startY = y0 + row * cell;
        for (let yy = startY; yy < startY + cell; yy += 1) {
          if (yy < 0 || yy >= height) continue;
          for (let xx = startX; xx < startX + cell; xx += 1) {
            if (xx < 0 || xx >= width) continue;
            mask[yy * width + xx] = 1;
          }
        }
      }
    }
    cursorX += cell * 6;
  }
  return mask;
}

function sample(mask, x, y, width, height) {
  if (x < 0 || y < 0 || x >= width || y >= height) return 0;
  return mask[y * width + x];
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function makeOgPainter() {
  const width = 1200;
  const height = 630;
  const topMask = buildTextMask("TEXT IN. FILM OUT.", 7, 96, 108, width, height);
  const bigMask = buildTextMask("KINETEXT", 18, 92, 184, width, height);
  const bottomMask = buildTextMask("WRITE / DIRECT / EXPORT", 6, 94, 468, width, height);
  const triA = [1000, 192];
  const triB = [1000, 302];
  const triC = [1094, 247];
  const inTriangle = (x, y, ox = 0, oy = 0) =>
    pointInTriangle(x + ox, y + oy, triA[0], triA[1], triB[0], triB[1], triC[0], triC[1]);

  return (u, v, x, y) => {
    let color = mixColor(NIGHT_DEEP, NIGHT_MID, clamp01(u * 0.32 + v * 0.68));
    const cool = Math.exp(-(((u - 0.83) ** 2) * 3.1 + ((v - 0.12) ** 2) * 3.8) * 4.2);
    color = mixColor(color, NIGHT_LIGHT, cool * 0.72);
    const warm = Math.exp(-(((u - 0.1) ** 2) * 2.8 + ((v - 0.98) ** 2) * 3.3) * 5);
    color = mixColor(color, ORANGE, warm * 0.48);
    const teal = Math.exp(-(((u - 0.96) ** 2) * 3.4 + ((v - 0.9) ** 2) * 4.2) * 5.5);
    color = mixColor(color, TEAL, teal * 0.24);

    if (y >= 340 && y < 348) {
      if (x >= 96 && x < 592) {
        color = mixColor(color, AMBER, 0.96);
      } else if (x >= 592 && x < 1104) {
        const segment = ((x - 592) % 24) < 13 ? 0.3 : 0;
        color = mixColor(color, CREAM, segment);
      }
    }

    if (inTriangle(x, y, 8, 9)) {
      color = mixColor(color, [0, 0, 0], 0.34);
    }
    if (inTriangle(x, y)) {
      const triColor = mixColor(AMBER, ORANGE, clamp01((y - 192) / 110) * 0.8);
      color = mixColor(color, triColor, 1);
    }

    if (sample(bigMask, x - 8, y - 9, width, height)) {
      color = mixColor(color, [0, 0, 0], 0.36);
    }
    if (sample(bigMask, x, y, width, height)) {
      const depth = clamp01((y - 184) / 126);
      color = mixColor(color, mixColor(CREAM, AMBER, depth * 0.16), 1);
    }
    if (sample(topMask, x, y, width, height)) {
      color = mixColor(color, AMBER, 1);
    }
    if (sample(bottomMask, x, y, width, height)) {
      color = mixColor(color, TEAL, 1);
    }

    const vignette = smoothstep(0.5, 1.12, Math.hypot(u - 0.5, v - 0.5) * 1.28);
    color = mixColor(color, [0, 0, 0], vignette * 0.3);
    return toRgba(color, 1);
  };
}

function write(name, width, height, painter) {
  const png = encodePng(width, height, painter);
  writeFileSync(join(outDir, name), png);
  console.log(`Wrote assets/icons/${name} · ${width}×${height} · ${(png.length / 1024).toFixed(1)} KB`);
}

write("icon-192.png", 192, 192, (u, v, x, y) => iconArtwork(u, v, x, y));
write("icon-512.png", 512, 512, (u, v, x, y) => iconArtwork(u, v, x, y));
write("icon-maskable-512.png", 512, 512, (u, v, x, y) => iconArtwork(u, v, x, y, { maskable: true }));
write("og.png", 1200, 630, makeOgPainter());

console.log("Icons ready.");

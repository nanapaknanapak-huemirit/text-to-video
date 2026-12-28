import { getTheme } from "./themes.js";
import { layoutScene } from "./layout.js";
import { findSceneAt } from "./timeline.js";
import { songBpm } from "./song.js";
import { clamp, createRng, hashString } from "./rng.js";

const TAU = Math.PI * 2;
const EASE_SOFT = 0.5;

export async function loadFonts() {
  if (typeof document === "undefined" || !document.fonts) return;
  const requests = [
    '400 64px "Space Grotesk"',
    '600 64px "Space Grotesk"',
    '700 64px "Space Grotesk"',
    '400 64px "Instrument Serif"',
    'italic 400 64px "Instrument Serif"'
  ];
  await Promise.allSettled(requests.map((font) => document.fonts.load(font)));
  try {
    await document.fonts.ready;
  } catch {
    return;
  }
}

function easeOutCubic(value) {
  const t = clamp(value, 0, 1);
  return 1 - (1 - t) ** 3;
}

function easeOutBack(value) {
  const t = clamp(value, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
}

function pseudo(seed) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function colorWithAlpha(hex, alpha) {
  const value = String(hex || "").trim();
  const match = /^#([0-9a-f]{6})$/i.exec(value);
  if (match) {
    const number = parseInt(match[1], 16);
    return `rgba(${(number >> 16) & 255}, ${(number >> 8) & 255}, ${number & 255}, ${alpha})`;
  }
  const short = /^#([0-9a-f]{3})$/i.exec(value);
  if (short) {
    const r = parseInt(short[1][0] + short[1][0], 16);
    const g = parseInt(short[1][1] + short[1][1], 16);
    const b = parseInt(short[1][2] + short[1][2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return value;
}

function roundedRectPath(ctx, x, y, width, height, radius) {
  const w = Math.max(0, width);
  const h = Math.max(0, height);
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function createGrainPattern(ctx) {
  const size = 160;
  const tile = document.createElement("canvas");
  tile.width = size;
  tile.height = size;
  const tileCtx = tile.getContext("2d");
  const image = tileCtx.createImageData(size, size);
  const rng = createRng(0xc0ffee);
  for (let index = 0; index < image.data.length; index += 4) {
    const bright = rng() > 0.5;
    const value = bright ? 255 : 0;
    image.data[index] = value;
    image.data[index + 1] = value;
    image.data[index + 2] = value;
    image.data[index + 3] = Math.floor(rng() * 70);
  }
  tileCtx.putImageData(image, 0, 0);
  return ctx.createPattern(tile, "repeat");
}

function drawGrain(ctx, width, height, pattern, alpha) {
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function glowBlob(ctx, cx, cy, radius, rgb, alpha) {
  const gradient = ctx.createRadialGradient(cx, cy, radius * 0.04, cx, cy, radius);
  gradient.addColorStop(0, `rgba(${rgb}, ${alpha})`);
  gradient.addColorStop(0.55, `rgba(${rgb}, ${alpha * 0.35})`);
  gradient.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
}

function drawVignette(ctx, width, height, innerAlpha, outerAlpha) {
  const gradient = ctx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    Math.min(width, height) * 0.16,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.78
  );
  gradient.addColorStop(0, `rgba(0, 0, 0, ${innerAlpha})`);
  gradient.addColorStop(1, `rgba(0, 0, 0, ${outerAlpha})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

function buildAssets(themeId, seed) {
  const rng = createRng(seed);
  if (themeId === "paper") {
    return {
      specks: Array.from({ length: 70 }, () => ({
        x: rng(),
        y: rng(),
        r: 0.6 + rng() * 2.4,
        alpha: 0.06 + rng() * 0.12
      }))
    };
  }
  if (themeId === "sunset") {
    return {
      dust: Array.from({ length: 34 }, () => ({
        x: rng(),
        y: rng(),
        r: 0.6 + rng() * 2.2,
        speed: 0.3 + rng() * 0.9,
        phase: rng() * TAU,
        alpha: 0.16 + rng() * 0.34
      }))
    };
  }
  if (themeId === "neon") {
    const colors = ["#d7ff3f", "#3df2ff", "#ff3d8d"];
    return {
      sparks: Array.from({ length: 26 }, () => ({
        x: rng(),
        y: rng(),
        len: 2 + rng() * 5,
        speed: 0.4 + rng() * 1.1,
        phase: rng() * TAU,
        alpha: 0.25 + rng() * 0.5,
        color: colors[Math.floor(rng() * colors.length)]
      }))
    };
  }
  if (themeId === "noir") {
    return {
      specks: Array.from({ length: 38 }, () => ({
        x: rng(),
        y: rng(),
        r: 0.5 + rng() * 1.7,
        speed: 0.2 + rng() * 0.7,
        phase: rng() * TAU,
        alpha: 0.08 + rng() * 0.22
      }))
    };
  }
  return {
    stars: Array.from({ length: 70 }, () => ({
      x: rng(),
      y: rng(),
      size: 0.6 + rng() * 2,
      speed: 0.4 + rng() * 1.2,
      phase: rng() * TAU,
      alpha: 0.25 + rng() * 0.55
    }))
  };
}

function drawAurora(ctx, options) {
  const { W, H, t, seed, assets, grain } = options;
  const minDim = Math.min(W, H);
  const scale = minDim / 1080;
  const base = ctx.createLinearGradient(0, 0, W, H);
  base.addColorStop(0, "#040812");
  base.addColorStop(0.5, "#0a0f24");
  base.addColorStop(1, "#190b2b");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  const blobs = [
    {
      x: 0.18 + 0.08 * Math.sin(t * 0.24 + seed * 0.7),
      y: 0.26 + 0.06 * Math.cos(t * 0.2 + seed * 0.4),
      r: 0.7 + 0.05 * Math.sin(t * 0.17 + seed),
      rgb: "83, 230, 214",
      alpha: 0.42
    },
    {
      x: 0.86 + 0.06 * Math.cos(t * 0.19 + seed * 0.5),
      y: 0.7 + 0.06 * Math.sin(t * 0.16 + seed * 0.9),
      r: 0.78 + 0.06 * Math.cos(t * 0.13 + seed),
      rgb: "124, 92, 255",
      alpha: 0.4
    },
    {
      x: 0.12 + 0.05 * Math.sin(t * 0.14 + seed * 1.3),
      y: 0.93 + 0.03 * Math.cos(t * 0.11 + seed),
      r: 0.46,
      rgb: "255, 180, 84",
      alpha: 0.22
    }
  ];
  for (const blob of blobs) {
    glowBlob(ctx, W * blob.x, H * blob.y, minDim * blob.r, blob.rgb, blob.alpha);
  }
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "#e9f4ff";
  for (const star of assets.stars) {
    const alpha = star.alpha * (0.55 + 0.45 * Math.sin(t * star.speed + star.phase));
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.beginPath();
    ctx.arc(star.x * W, star.y * H, Math.max(0.6, star.size * scale), 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  drawVignette(ctx, W, H, 0, 0.55);
  drawGrain(ctx, W, H, grain, 0.32);
}

function drawPaper(ctx, options) {
  const { W, H, t, seed, assets, theme, grain, index } = options;
  const minDim = Math.min(W, H);
  const scale = minDim / 1080;
  const pad = minDim * 0.09;
  ctx.fillStyle = theme.colors.bg;
  ctx.fillRect(0, 0, W, H);

  const light = ctx.createRadialGradient(W * 0.22, H * 0.12, 0, W * 0.22, H * 0.12, Math.max(W, H) * 0.95);
  light.addColorStop(0, "rgba(255, 253, 247, 0.85)");
  light.addColorStop(0.6, "rgba(255, 250, 240, 0.3)");
  light.addColorStop(1, "rgba(255, 250, 240, 0)");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, W, H);

  const spacing = minDim * 0.085;
  const offset = (t * 2.2 * scale) % spacing;
  ctx.save();
  ctx.strokeStyle = "rgba(28, 25, 21, 0.055)";
  ctx.lineWidth = Math.max(1, 1.2 * scale);
  ctx.beginPath();
  for (let y = -spacing + offset; y < H + spacing; y += spacing) {
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
  }
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.font = `400 ${Math.round(minDim * 0.6)}px "Instrument Serif", Georgia, serif`;
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.lineWidth = Math.max(1.5, 2.2 * scale);
  ctx.strokeStyle = "rgba(28, 25, 21, 0.075)";
  const number = String(index + 1).padStart(2, "0");
  const nx = W - pad * 0.35 + Math.sin(t * 0.2 + seed) * minDim * 0.01;
  const ny = H - pad * 0.35;
  ctx.strokeText(number, nx, ny);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "rgba(28, 25, 21, 0.16)";
  for (const speck of assets.specks) {
    ctx.globalAlpha = speck.alpha;
    ctx.beginPath();
    ctx.arc(speck.x * W, speck.y * H, Math.max(0.5, speck.r * scale), 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  drawGrain(ctx, W, H, grain, 0.26);
}

function drawNeon(ctx, options) {
  const { W, H, t, seed, assets, grain } = options;
  const minDim = Math.min(W, H);
  const scale = minDim / 1080;
  ctx.fillStyle = "#07070b";
  ctx.fillRect(0, 0, W, H);

  const sway = Math.sin(t * 0.28 + seed) * 0.03;
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  glowBlob(ctx, W * (0.16 + sway), H * 0.22, minDim * 0.72, "61, 242, 255", 0.32);
  glowBlob(ctx, W * (0.86 - sway * 0.7), H * 0.6, minDim * 0.78, "255, 61, 141", 0.3);
  ctx.restore();

  const horizon = H * 0.66;
  ctx.save();
  ctx.strokeStyle = "rgba(61, 242, 255, 0.18)";
  ctx.lineWidth = Math.max(1, 1.3 * scale);
  ctx.beginPath();
  const vx = W / 2;
  for (let index = -8; index <= 8; index += 1) {
    ctx.moveTo(vx + index * W * 0.018, horizon);
    ctx.lineTo(vx + index * W * 0.16, H);
  }
  for (let index = 1; index <= 11; index += 1) {
    const fraction = (index / 11) ** 2.1;
    const y = horizon + (H - horizon) * fraction;
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
  }
  ctx.stroke();

  ctx.strokeStyle = "rgba(255, 61, 141, 0.28)";
  ctx.beginPath();
  ctx.moveTo(vx + W * 0.04, horizon);
  ctx.lineTo(vx + W * 0.34, H);
  ctx.moveTo(vx - W * 0.05, horizon);
  ctx.lineTo(vx - W * 0.28, H);
  ctx.stroke();

  const scanY = (((t * 0.08 + seed * 0.013) % 1) + 1) % 1 * H;
  const scan = ctx.createLinearGradient(0, scanY - 42 * scale, 0, scanY + 42 * scale);
  scan.addColorStop(0, "rgba(215, 255, 63, 0)");
  scan.addColorStop(0.5, "rgba(215, 255, 63, 0.16)");
  scan.addColorStop(1, "rgba(215, 255, 63, 0)");
  ctx.fillStyle = scan;
  ctx.fillRect(0, scanY - 42 * scale, W, 84 * scale);
  ctx.restore();

  ctx.save();
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  for (const spark of assets.sparks) {
    const x = (((spark.x + Math.sin(t * spark.speed + spark.phase) * 0.02) % 1) + 1) % 1 * W;
    const y = ((((spark.y - t * 0.008 * spark.speed) % 1) + 1) % 1) * H;
    const length = spark.len * scale;
    const alpha = spark.alpha * (0.5 + 0.5 * Math.sin(t * spark.speed * 2 + spark.phase));
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.strokeStyle = spark.color;
    ctx.beginPath();
    ctx.moveTo(x - length, y);
    ctx.lineTo(x + length, y);
    ctx.moveTo(x, y - length);
    ctx.lineTo(x, y + length);
    ctx.stroke();
  }
  ctx.restore();

  drawVignette(ctx, W, H, 0, 0.58);
  drawGrain(ctx, W, H, grain, 0.34);
}

function drawSunset(ctx, options) {
  const { W, H, t, seed, assets, grain } = options;
  const minDim = Math.min(W, H);
  const scale = minDim / 1080;
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#24103f");
  sky.addColorStop(0.36, "#6f1d58");
  sky.addColorStop(0.68, "#d43f4a");
  sky.addColorStop(0.88, "#f37a42");
  sky.addColorStop(1, "#ffb35c");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  const cx = W * (0.7 + 0.03 * Math.sin(t * 0.12 + seed));
  const cy = H * (0.35 + 0.012 * Math.sin(t * 0.1 + seed * 0.7));
  const radius = minDim * 0.265;

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  glowBlob(ctx, cx, cy, radius * 1.9, "255, 190, 110", 0.4);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.clip();
  const sunGradient = ctx.createLinearGradient(0, cy - radius, 0, cy + radius);
  sunGradient.addColorStop(0, "#fff1ad");
  sunGradient.addColorStop(0.5, "#ffb85c");
  sunGradient.addColorStop(1, "#ff5e58");
  ctx.fillStyle = sunGradient;
  const bands = 34;
  for (let index = 0; index < bands; index += 1) {
    const fraction = index / bands;
    const y0 = cy - radius + 2 * radius * fraction;
    const height = (2 * radius) / bands + 0.6;
    if (fraction > 0.46) {
      const fade = (fraction - 0.46) / 0.54;
      const gap = radius * (0.012 + fade * 0.11);
      if (gap > height * 0.4) {
        const drawHeight = Math.max(0.5, height - gap);
        ctx.fillRect(cx - radius, y0, 2 * radius, drawHeight);
        continue;
      }
    }
    ctx.fillRect(cx - radius, y0, 2 * radius, height);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = "rgba(36, 14, 48, 0.62)";
  ctx.lineWidth = Math.max(1.2, 1.7 * scale);
  ctx.lineCap = "round";
  for (let index = 0; index < 3; index += 1) {
    const bx = W * (0.12 + 0.07 * index + 0.012 * Math.sin(t * 0.2 + index));
    const by = H * (0.2 + 0.035 * index + 0.01 * Math.cos(t * 0.17 + index * 1.3));
    const size = minDim * (0.017 - index * 0.002);
    ctx.beginPath();
    ctx.moveTo(bx - size, by);
    ctx.quadraticCurveTo(bx - size * 0.35, by - size * 0.65, bx, by);
    ctx.quadraticCurveTo(bx + size * 0.35, by - size * 0.65, bx + size, by);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "rgba(42, 17, 66, 0.82)";
  ctx.beginPath();
  ctx.moveTo(0, H * 0.78);
  ctx.bezierCurveTo(W * 0.22, H * 0.72, W * 0.36, H * 0.82, W * 0.52, H * 0.78);
  ctx.bezierCurveTo(W * 0.7, H * 0.73, W * 0.84, H * 0.81, W, H * 0.76);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(24, 8, 40, 0.92)";
  ctx.beginPath();
  ctx.moveTo(0, H * 0.86);
  ctx.bezierCurveTo(W * 0.2, H * 0.8, W * 0.38, H * 0.9, W * 0.56, H * 0.86);
  ctx.bezierCurveTo(W * 0.72, H * 0.82, W * 0.88, H * 0.9, W, H * 0.85);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "#ffe8c2";
  for (const dust of assets.dust) {
    const y = ((((dust.y - t * dust.speed * 0.012) % 1) + 1) % 1) * H;
    ctx.globalAlpha = clamp(dust.alpha * (0.6 + 0.4 * Math.sin(t * 0.9 + dust.phase)), 0, 1);
    ctx.beginPath();
    ctx.arc(dust.x * W, y, Math.max(0.6, dust.r * scale), 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  drawGrain(ctx, W, H, grain, 0.26);
}

function drawNoir(ctx, options) {
  const { W, H, t, seed, assets, grain } = options;
  const minDim = Math.min(W, H);
  const scale = minDim / 1080;
  ctx.fillStyle = "#0e0e0d";
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  const haze = ctx.createRadialGradient(W * 0.5, H * 0.48, 0, W * 0.5, H * 0.48, Math.max(W, H) * 0.62);
  haze.addColorStop(0, "rgba(244, 240, 230, 0.1)");
  haze.addColorStop(1, "rgba(244, 240, 230, 0)");
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, W, H);

  const span = Math.max(W, H);
  const beam = (pivotX, pivotY, angle, width, length, alpha) => {
    ctx.save();
    ctx.translate(pivotX, pivotY);
    ctx.rotate(angle);
    const gradient = ctx.createLinearGradient(0, 0, 0, length);
    gradient.addColorStop(0, `rgba(255, 248, 232, ${alpha})`);
    gradient.addColorStop(0.55, `rgba(255, 248, 232, ${alpha * 0.3})`);
    gradient.addColorStop(1, "rgba(255, 248, 232, 0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(-width * 0.14, 0);
    ctx.lineTo(width * 0.14, 0);
    ctx.lineTo(width, length);
    ctx.lineTo(-width, length);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  beam(W * 0.5, -H * 0.28, 0.1 + Math.sin(t * 0.16 + seed * 0.3) * 0.16, span * 0.72, H * 1.45, 0.22);
  beam(W * 0.12, -H * 0.32, -0.28 + Math.sin(t * 0.12 + seed) * 0.12, span * 0.5, H * 1.35, 0.12);
  beam(W * 0.9, -H * 0.3, 0.32 + Math.sin(t * 0.13 + seed * 1.4) * 0.12, span * 0.5, H * 1.35, 0.12);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "#f4f0e6";
  for (const speck of assets.specks) {
    const x = ((((speck.x + Math.sin(t * 0.13 + speck.phase) * 0.015) % 1) + 1) % 1) * W;
    const y = ((((speck.y - t * speck.speed * 0.008) % 1) + 1) % 1) * H;
    ctx.globalAlpha = clamp(speck.alpha, 0, 1);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.5, speck.r * scale), 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  const tick = Math.floor(t * 9);
  for (let index = 0; index < 3; index += 1) {
    if (pseudo(seed * 0.07 + index * 17.3 + tick * 3.1) < 0.62) continue;
    const x = pseudo(seed * 0.13 + index * 31.7 + tick * 7.9) * W;
    const width = Math.max(1, (0.8 + pseudo(tick + index * 5.3) * 1.2) * scale);
    const alpha = 0.06 + pseudo(tick * 1.7 + index + seed * 0.2) * 0.06;
    ctx.fillStyle = `rgba(255, 248, 232, ${alpha})`;
    ctx.fillRect(x, 0, width, H);
  }

  drawVignette(ctx, W, H, 0, 0.62);
  drawGrain(ctx, W, H, grain, 0.5);
}

function drawBackground(ctx, options) {
  switch (options.theme.id) {
    case "paper":
      drawPaper(ctx, options);
      break;
    case "neon":
      drawNeon(ctx, options);
      break;
    case "sunset":
      drawSunset(ctx, options);
      break;
    case "noir":
      drawNoir(ctx, options);
      break;
    default:
      drawAurora(ctx, options);
  }
}

function paintToken(ctx, token, theme, alpha, options = {}) {
  if (alpha <= 0.001) return;
  const dx = options.dx || 0;
  const dy = options.dy || 0;
  const scale = options.scale ?? 1;
  const fs = options.fontSize;
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  if (scale !== 1) {
    ctx.translate(token.centerX, token.y);
    ctx.scale(scale, scale);
    ctx.translate(-token.centerX, -token.y);
  }
  const x = token.x + dx;
  const y = token.y + dy;
  ctx.font = token.font;
  ctx.textBaseline = "middle";
  ctx.textAlign = token.anchor;
  ctx.direction = token.dir;
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  if (token.accent && theme.accentStyle === "highlight") {
    const padX = fs * 0.15;
    const left = token.anchor === "left" ? x - padX : x - token.width - padX;
    const height = fs * 1.04;
    ctx.fillStyle = theme.colors.accent;
    roundedRectPath(ctx, left, y - height / 2, token.width + padX * 2, height, fs * (theme.highlightRadius ?? 0.2));
    ctx.fill();
    if (theme.shadow) {
      ctx.shadowColor = theme.shadow;
      ctx.shadowBlur = fs * 0.12;
      ctx.shadowOffsetY = fs * 0.03;
    }
    ctx.fillStyle = theme.colors.onAccent;
    ctx.fillText(token.text, x, y + fs * 0.01);
  } else {
    ctx.fillStyle = token.accent ? theme.colors.accent : theme.colors.ink;
    if (theme.shadow) {
      ctx.shadowColor = theme.shadow;
      ctx.shadowBlur = fs * 0.2;
      ctx.shadowOffsetY = fs * 0.035;
    }
    ctx.fillText(token.text, x, y + fs * 0.01);
  }
  ctx.restore();
}

function drawSceneText(ctx, options) {
  const { layout, theme, local, duration, style } = options;
  const tokens = layout.tokens;
  if (!tokens.length) return;
  const fs = layout.fontSize;
  const count = tokens.length;
  const lineCount = layout.lines.length;
  const fadeIn = Math.min(0.42, Math.max(0.2, duration * 0.22));
  const fadeOut = Math.min(0.34, Math.max(0.16, duration * 0.18));
  const sceneAlpha = Math.min(
    easeOutCubic(clamp(local / fadeIn, 0, 1)),
    easeOutCubic(clamp((duration - local) / fadeOut, 0, 1))
  );
  if (sceneAlpha <= 0.001) return;

  const startAt = 0.05;
  const entryWindow = Math.min(Math.max(duration * 0.4, 0.6), 1.35);
  const tokenStagger = count > 1 ? clamp(entryWindow / (count - 1), 0.03, 0.075) : 0;
  const lineStagger = lineCount > 1 ? clamp(entryWindow / (lineCount - 1), 0.05, 0.16) : 0;

  if (style === "mask") {
    for (const line of layout.lines) {
      const progress = easeOutCubic(clamp((local - startAt - line.index * lineStagger) / 0.52, 0, 1));
      if (progress <= 0) continue;
      const alpha = sceneAlpha * clamp(progress * 1.6, 0, 1);
      if (progress < 1) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, line.y - layout.lineStep / 2, layout.width, layout.lineStep);
        ctx.clip();
        const dy = (1 - progress) * layout.lineStep * 1.04;
        for (const token of line.tokens) paintToken(ctx, token, theme, alpha, { dy, fontSize: fs });
        ctx.restore();
      } else {
        for (const token of line.tokens) paintToken(ctx, token, theme, alpha, { fontSize: fs });
      }
    }
    return;
  }

  if (style === "type") {
    const typeStagger = count > 1 ? clamp(0.85 / (count - 1), 0.018, 0.055) : 0;
    let lastVisible = null;
    for (const token of tokens) {
      if (local >= startAt + token.index * typeStagger) {
        paintToken(ctx, token, theme, sceneAlpha, { fontSize: fs });
        lastVisible = token;
      }
    }
    const allShownAt = startAt + (count - 1) * typeStagger;
    if (lastVisible && local < allShownAt + 0.3) {
      const caretWidth = Math.max(2, fs * 0.055);
      const caretHeight = fs * 0.94;
      const caretX = lastVisible.anchor === "left"
        ? lastVisible.x + lastVisible.width + fs * 0.09
        : lastVisible.x - lastVisible.width - fs * 0.09 - caretWidth;
      ctx.save();
      ctx.globalAlpha = clamp(sceneAlpha, 0, 1);
      ctx.fillStyle = theme.colors.accent;
      roundedRectPath(ctx, caretX, lastVisible.y - caretHeight / 2, caretWidth, caretHeight, caretWidth * 0.35);
      ctx.fill();
      ctx.restore();
    }
    return;
  }

  for (const token of tokens) {
    const progress = easeOutCubic(clamp((local - startAt - token.index * tokenStagger) / 0.5, 0, 1));
    if (progress <= 0) continue;
    const alpha = sceneAlpha * clamp(progress * 1.7, 0, 1);
    if (style === "slide") {
      const direction = layout.dir === "rtl" ? 1 : -1;
      paintToken(ctx, token, theme, alpha, { dx: (1 - progress) * fs * 0.72 * direction, fontSize: fs });
    } else if (style === "pop") {
      paintToken(ctx, token, theme, alpha, { scale: 0.64 + 0.36 * easeOutBack(progress), fontSize: fs });
    } else {
      paintToken(ctx, token, theme, alpha, { dy: (1 - progress) * fs * 0.58, fontSize: fs });
    }
  }
}

function drawSongPulse(ctx, options) {
  const { W, H, theme, time, bpm } = options;
  if (!bpm) return;
  const minDim = Math.min(W, H);
  const beat = 60 / bpm;
  const phase = ((time % beat) + beat) % beat / beat;
  const pulse = (1 - phase) ** 2;
  const inset = minDim * 0.032;
  ctx.save();
  ctx.strokeStyle = colorWithAlpha(theme.colors.accent, 0.1 + 0.24 * pulse);
  ctx.lineWidth = Math.max(2, minDim * 0.0035);
  roundedRectPath(ctx, inset, inset, W - inset * 2, H - inset * 2, minDim * 0.04);
  ctx.stroke();
  ctx.restore();
}

function drawSongVisualizer(ctx, options) {
  const { W, H, theme, time, bpm, seed, pad, scale, barHeight } = options;
  const minDim = Math.min(W, H);
  const bars = W > H ? 30 : 20;
  const visualWidth = Math.min(W - pad * 2, minDim * (W > H ? 0.5 : 0.6));
  const maxHeight = Math.max(8, minDim * 0.038);
  const baseY = H - pad - barHeight - Math.max(8, 15 * scale);
  const gap = visualWidth / (bars * 3.4);
  const barWidth = Math.max(1.4, visualWidth / bars - gap);
  const step = barWidth + gap;
  const startX = W * 0.5 - (bars * step - gap) / 2;
  const beat = 60 / bpm;
  const phase = ((time % beat) + beat) % beat / beat;
  const pulse = (1 - phase) ** 2;
  const frame = Math.floor(time * 6);
  ctx.save();
  for (let index = 0; index < bars; index += 1) {
    const envelope = 0.5 + 0.5 * Math.sin((index / (bars - 1)) * Math.PI);
    const wobble = 0.5 + 0.5 * Math.sin(time * (1.6 + (index % 5) * 0.18) + index * 1.93 + pseudo(seed + index) * 6.28);
    const flicker = pseudo(seed * 0.37 + index * 3.1 + frame * 0.71);
    const energy = (0.68 + 0.32 * pulse) * (0.42 + 0.58 * (wobble * 0.62 + flicker * 0.38)) * envelope;
    const height = Math.max(2, maxHeight * energy);
    const x = startX + index * step;
    ctx.fillStyle = colorWithAlpha(theme.colors.accent, 0.28 + 0.5 * energy);
    roundedRectPath(ctx, x, baseY - height, barWidth, height, barWidth / 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawHud(ctx, options) {
  const { W, H, theme, timeline, time, activeIndex, song, section, title, seed } = options;
  const minDim = Math.min(W, H);
  const scale = minDim / 1080;
  const pad = minDim * 0.09;
  const labelSize = Math.max(10, Math.round(19 * scale));
  const songMode = Boolean(song?.enabled);
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.direction = "ltr";
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.globalAlpha = 1;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${(2.2 * scale).toFixed(2)}px`;
  ctx.font = `600 ${labelSize}px "Space Grotesk", "Segoe UI", sans-serif`;
  const labelY = pad + labelSize * 0.2;

  if (songMode) {
    const bpm = songBpm(song.genres);
    const sectionLabel = String(section || "").trim().toUpperCase() || "SONG";
    ctx.textAlign = "left";
    ctx.fillStyle = theme.colors.muted;
    ctx.fillText(`${sectionLabel}  ·  ${bpm} BPM`, pad, labelY);
    ctx.textAlign = "right";
    ctx.fillStyle = theme.colors.ink;
    ctx.globalAlpha = 0.9;
    const titleText = String(title || "").trim().toUpperCase() || "KINETEXT";
    ctx.fillText(titleText, W - pad, labelY, Math.max(labelSize * 6, W - pad * 2 - labelSize * 9));
  } else {
    ctx.textAlign = "left";
    ctx.fillStyle = theme.colors.muted;
    ctx.fillText(
      `SCENE ${String(activeIndex + 1).padStart(2, "0")} / ${String(timeline.scenes.length).padStart(2, "0")}`,
      pad,
      labelY
    );
    ctx.textAlign = "right";
    ctx.fillStyle = theme.colors.ink;
    ctx.globalAlpha = 0.9;
    ctx.fillText("KINETEXT", W - pad, labelY);
  }
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
  ctx.globalAlpha = 1;

  const count = timeline.scenes.length;
  const gap = Math.max(3, 7 * scale);
  const usable = W - pad * 2 - gap * (count - 1);
  const barHeight = Math.max(2, Math.round(4 * scale));
  const y = H - pad - barHeight;
  if (songMode) {
    drawSongVisualizer(ctx, {
      W,
      H,
      theme,
      time,
      bpm: songBpm(song.genres),
      seed: Math.max(1, Math.round(Number(seed) || 1)),
      pad,
      scale,
      barHeight
    });
  }
  const total = Math.max(timeline.total, 0.001);
  let x = pad;
  for (const entry of timeline.scenes) {
    const width = Math.max(barHeight * 1.5, usable * (entry.duration / total));
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = theme.colors.ink;
    roundedRectPath(ctx, x, y, width, barHeight, barHeight / 2);
    ctx.fill();
    let filled = 0;
    if (entry.index < activeIndex) filled = 1;
    else if (entry.index === activeIndex) filled = clamp((time - entry.start) / Math.max(entry.duration, 0.001), 0, 1);
    if (filled > 0) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = theme.colors.accent;
      roundedRectPath(ctx, x, y, Math.max(barHeight, width * filled), barHeight, barHeight / 2);
      ctx.fill();
    }
    x += width + gap;
  }
  ctx.restore();
}

export function createFilmRenderer(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  const layoutCache = new Map();
  const assetCache = new Map();
  let grainPattern = null;

  function ensureGrain() {
    if (!grainPattern) grainPattern = createGrainPattern(ctx);
    return grainPattern;
  }

  function measure(text, font) {
    ctx.font = font;
    return ctx.measureText(text).width;
  }

  function getAssets(themeId, seed) {
    const key = `${themeId}|${seed}`;
    if (assetCache.has(key)) return assetCache.get(key);
    if (assetCache.size > 180) assetCache.clear();
    const assets = buildAssets(themeId, seed);
    assetCache.set(key, assets);
    return assets;
  }

  function getLayout(scene, theme, width, height) {
    const key = `${theme.id}|${width}x${height}|${scene.id}|${hashString(scene.text)}`;
    if (layoutCache.has(key)) return layoutCache.get(key);
    if (layoutCache.size > 180) layoutCache.clear();
    const layout = layoutScene(scene.text, theme, { width, height, measure });
    layoutCache.set(key, layout);
    return layout;
  }

  function draw(project, timeline, time) {
    const W = canvas.width;
    const H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.filter = "none";
    ctx.lineWidth = 1;
    if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
    ctx.clearRect(0, 0, W, H);

    const theme = getTheme(project.theme);
    if (!timeline || !timeline.scenes.length) {
      const gradient = ctx.createLinearGradient(0, 0, W, H);
      gradient.addColorStop(0, "#070b16");
      gradient.addColorStop(1, "#190b2b");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, W, H);
      return;
    }

    const total = timeline.total;
    const t = clamp(Number(time) || 0, 0, Math.max(0, total - 0.0001));
    const entry = findSceneAt(timeline, t);
    if (!entry) return;
    const seed = Math.max(1, Math.round(Number(project.seed) || 1)) * 1009 + entry.index * 97;
    const assets = getAssets(theme.id, seed);
    drawBackground(ctx, {
      W,
      H,
      theme,
      t,
      local: t - entry.start,
      seed,
      assets,
      index: entry.index,
      count: timeline.scenes.length,
      grain: ensureGrain()
    });

    const songMode = Boolean(project.song?.enabled);
    if (songMode) {
      drawSongPulse(ctx, {
        W,
        H,
        theme,
        time: t,
        bpm: songBpm(project.song.genres)
      });
    }

    const layout = getLayout(entry.scene, theme, W, H);
    if (layout && !layout.empty) {
      const style = !entry.scene.animation || entry.scene.animation === "auto" ? theme.animation : entry.scene.animation;
      drawSceneText(ctx, {
        layout,
        theme,
        local: t - entry.start,
        duration: entry.duration,
        sceneIndex: entry.index,
        style
      });
    }

    const local = t - entry.start;
    const edge = Math.min(local, Math.max(0, entry.duration - local));
    const dip = (1 - clamp(edge / 0.24, 0, 1)) * 0.92;
    if (dip > 0.001) {
      ctx.save();
      ctx.globalAlpha = dip;
      ctx.fillStyle = theme.colors.bg;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    drawHud(ctx, {
      W,
      H,
      theme,
      timeline,
      time: t,
      activeIndex: entry.index,
      song: project.song,
      section: entry.scene.section,
      title: project.title,
      seed: project.seed
    });
  }

  return {
    canvas,
    ctx,
    draw,
    invalidateLayouts() {
      layoutCache.clear();
    }
  };
}

export { colorWithAlpha, EASE_SOFT };

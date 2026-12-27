import { parseSceneText } from "./script.js";

export const FONT_STACKS = Object.freeze({
  sans: '"Space Grotesk", "Trebuchet MS", "Segoe UI", sans-serif',
  serif: '"Instrument Serif", Georgia, "Times New Roman", serif'
});

export function fontFor(theme, size, options = {}) {
  const rounded = Math.max(1, Math.round(size * 100) / 100);
  const family = FONT_STACKS[theme.font] || FONT_STACKS.sans;
  const weight = options.accent ? (theme.accentWeight ?? theme.weight ?? 400) : (theme.weight ?? 400);
  const style = options.accent && theme.italicAccent ? "italic" : "normal";
  return `${style} ${weight} ${rounded}px ${family}`;
}

function layoutAtSize(parsed, theme, size, wrapWidth, measure) {
  const baseFont = fontFor(theme, size);
  const accentFont = fontFor(theme, size, { accent: true });
  const spaceWidth = measure(" ", baseFont);
  const tokens = parsed.words.map((word, index) => {
    const text = theme.uppercase ? word.text.toUpperCase() : word.text;
    const font = word.accent ? accentFont : baseFont;
    return {
      index,
      text,
      raw: word.text,
      accent: Boolean(word.accent),
      font,
      width: measure(text, font)
    };
  });

  const groups = [];
  let current = { tokens: [], width: 0 };
  for (const token of tokens) {
    const gap = current.tokens.length ? spaceWidth : 0;
    if (current.tokens.length && current.width + gap + token.width > wrapWidth) {
      groups.push(current);
      current = { tokens: [], width: 0 };
    }
    const usedGap = current.tokens.length ? spaceWidth : 0;
    current.tokens.push({ ...token, offset: current.width + usedGap });
    current.width += usedGap + token.width;
  }
  if (current.tokens.length) groups.push(current);

  const lineStep = size * (theme.lineHeight || 1.06);
  const maxLineWidth = groups.reduce((widest, line) => Math.max(widest, line.width), 0);
  return {
    size,
    baseFont,
    accentFont,
    spaceWidth,
    lines: groups,
    lineStep,
    blockHeight: lineStep * groups.length,
    maxLineWidth
  };
}

function emptyLayout(width, height, theme) {
  const minDim = Math.min(width, height);
  return {
    empty: true,
    width,
    height,
    minDim,
    pad: minDim * 0.09,
    fontSize: 0,
    lineStep: 0,
    blockHeight: 0,
    blockTop: 0,
    lines: [],
    tokens: [],
    dir: "ltr",
    align: theme?.align === "center" ? "center" : "start"
  };
}

export function layoutScene(sceneText, theme, geometry) {
  const { width, height, measure } = geometry;
  const parsed = typeof sceneText === "string" ? parseSceneText(sceneText) : sceneText;
  if (!parsed || !Array.isArray(parsed.words) || !parsed.words.length) return emptyLayout(width, height, theme);
  if (typeof measure !== "function") throw new TypeError("layoutScene needs a measure(text, font) function");

  const minDim = Math.min(width, height);
  const pad = minDim * 0.09;
  const top = pad + minDim * 0.065;
  const bottom = height - pad - minDim * 0.065;
  const usableHeight = Math.max(1, bottom - top);
  const availableHeight = usableHeight * 0.9;
  const contentWidth = Math.max(1, width - pad * 2);
  const maxSize = Math.max(12, Math.round(minDim * 0.105));
  const minSize = Math.max(10, Math.round(minDim * 0.05));
  const step = Math.max(1, Math.round(minDim * 0.004));

  let chosen = null;
  for (let size = maxSize; size >= minSize; size -= step) {
    const attempt = layoutAtSize(parsed, theme, size, contentWidth, measure);
    if (attempt.maxLineWidth <= contentWidth + 0.5 && attempt.blockHeight <= availableHeight) {
      chosen = attempt;
      break;
    }
  }
  if (!chosen) chosen = layoutAtSize(parsed, theme, minSize, contentWidth, measure);

  const dir = parsed.direction === "rtl" ? "rtl" : "ltr";
  const align = theme.align === "center" ? "center" : "start";
  const blockHeight = chosen.blockHeight;
  const blockTop = top + (usableHeight - blockHeight) / 2;

  const lines = chosen.lines.map((line, lineIndex) => {
    const centerY = blockTop + lineIndex * chosen.lineStep + chosen.lineStep / 2;
    let lineAnchor = pad;
    if (dir === "ltr") {
      lineAnchor = align === "center" ? (width - line.width) / 2 : pad;
    } else {
      lineAnchor = align === "center" ? (width + line.width) / 2 : width - pad;
    }
    const lineTokens = line.tokens.map((token) => {
      const x = dir === "ltr" ? lineAnchor + token.offset : lineAnchor - token.offset;
      const centerX = dir === "ltr" ? x + token.width / 2 : x - token.width / 2;
      return {
        ...token,
        x,
        y: centerY,
        anchor: dir === "ltr" ? "left" : "right",
        centerX,
        dir,
        lineIndex
      };
    });
    return { index: lineIndex, tokens: lineTokens, width: line.width, y: centerY, anchorX: lineAnchor };
  });

  return {
    empty: false,
    width,
    height,
    minDim,
    pad,
    fontSize: chosen.size,
    lineStep: chosen.lineStep,
    lineHeight: theme.lineHeight || 1.06,
    blockHeight,
    blockTop,
    lines,
    tokens: lines.flatMap((line) => line.tokens),
    dir,
    align,
    spaceWidth: chosen.spaceWidth,
    contentWidth,
    baseFont: chosen.baseFont,
    accentFont: chosen.accentFont
  };
}

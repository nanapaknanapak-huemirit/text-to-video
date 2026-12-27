import test from "node:test";
import assert from "node:assert/strict";
import { fontFor, layoutScene } from "../assets/js/layout.js";
import { getTheme } from "../assets/js/themes.js";

function fakeMeasure(text, font) {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  const size = match ? Number(match[1]) : 16;
  return [...text].length * size * (text === " " ? 0.28 : 0.56);
}

const portrait = { width: 1080, height: 1920, measure: fakeMeasure };
const landscape = { width: 1920, height: 1080, measure: fakeMeasure };
const square = { width: 1080, height: 1080, measure: fakeMeasure };

test("fontFor builds theme fonts and italic accent faces", () => {
  const paper = getTheme("paper");
  assert.equal(fontFor(paper, 72), 'normal 400 72px "Instrument Serif", Georgia, "Times New Roman", serif');
  assert.equal(fontFor(paper, 72, { accent: true }), 'italic 400 72px "Instrument Serif", Georgia, "Times New Roman", serif');
  const aurora = getTheme("aurora");
  assert.equal(fontFor(aurora, 48), 'normal 600 48px "Space Grotesk", "Trebuchet MS", "Segoe UI", sans-serif');
  assert.match(fontFor(aurora, 48, { accent: true }), /^normal 700 48px/);
});

test("layoutScene returns an empty layout for blank text", () => {
  const layout = layoutScene("  *  ", getTheme("aurora"), portrait);
  assert.equal(layout.empty, true);
  assert.deepEqual(layout.tokens, []);
  assert.equal(layout.fontSize, 0);
});

test("short text is large, left aligned and inside the safe area", () => {
  const theme = getTheme("aurora");
  const layout = layoutScene("Make it move.", theme, portrait);
  assert.equal(layout.empty, false);
  assert.equal(layout.dir, "ltr");
  assert.equal(layout.align, "start");
  assert.equal(layout.fontSize, 113);
  assert.equal(layout.tokens.length, 3);
  assert.equal(layout.tokens[0].anchor, "left");
  assert.ok(Math.abs(layout.tokens[0].x - 1080 * 0.09) < 1e-6);
  assert.ok(layout.blockTop >= 1080 * 0.09 + 1080 * 0.065 - 1e-6);
  assert.ok(layout.blockTop + layout.blockHeight <= 1920 - 1080 * 0.09 - 1080 * 0.065 + 1e-6);
});

test("long text shrinks to fit and wraps across lines", () => {
  const theme = getTheme("aurora");
  const short = layoutScene("Make it move.", theme, portrait);
  const longText = "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo twentythree twentyfour";
  const long = layoutScene(longText, theme, portrait);
  assert.ok(long.lines.length > 1);
  assert.ok(long.fontSize < short.fontSize);
  assert.ok(long.fontSize >= Math.round(1080 * 0.05));
  assert.equal(long.tokens.length, 24);
  assert.deepEqual(long.tokens.map((token) => token.index), Array.from({ length: 24 }, (_, index) => index));
  for (const token of long.tokens) {
    const left = token.anchor === "left" ? token.x : token.x - token.width;
    const right = token.anchor === "left" ? token.x + token.width : token.x;
    assert.ok(left >= 1080 * 0.09 - 1);
    assert.ok(right <= 1080 - 1080 * 0.09 + 1);
  }
  assert.ok(long.blockTop >= 1080 * 0.09 + 1080 * 0.065 - 1e-6);
  assert.ok(long.blockTop + long.blockHeight <= 1920 - 1080 * 0.09 - 1080 * 0.065 + 1e-6);
});

test("RTL scenes are anchored from the right and keep logical word order", () => {
  const layout = layoutScene("שלום עולם טוב", getTheme("aurora"), portrait);
  assert.equal(layout.dir, "rtl");
  assert.ok(layout.tokens.every((token) => token.anchor === "right"));
  assert.ok(Math.abs(layout.tokens[0].x - (1080 - 1080 * 0.09)) < 1e-6);
  assert.ok(layout.tokens[1].x < layout.tokens[0].x);
  assert.ok(layout.tokens[2].x < layout.tokens[1].x);
  for (const token of layout.tokens) assert.ok(token.x - token.width >= 1080 * 0.09 - 1);
});

test("centred neon layout uppercases, centres and weights accents", () => {
  const theme = getTheme("neon");
  const layout = layoutScene("make *it* loud", theme, landscape);
  assert.equal(layout.align, "center");
  assert.deepEqual(layout.tokens.map((token) => token.text), ["MAKE", "IT", "LOUD"]);
  assert.equal(layout.tokens[1].accent, true);
  assert.match(layout.tokens[0].font, /^normal 700 \d+(\.\d+)?px/);
  assert.match(layout.tokens[1].font, /^normal 700 \d+(\.\d+)?px/);
  const left = Math.min(...layout.tokens.map((token) => token.x));
  const right = Math.max(...layout.tokens.map((token) => token.x + token.width));
  assert.ok(Math.abs((left + right) / 2 - 1920 / 2) < 1e-6);
});

test("paper theme uses italic accents and square layouts stay within bounds", () => {
  const theme = getTheme("paper");
  const layout = layoutScene("A *bright* idea.", theme, square);
  const accent = layout.tokens.find((token) => token.text === "bright");
  assert.match(accent.font, /^italic 400 /);
  assert.match(layout.tokens[0].font, /^normal 400 /);
  const pad = 1080 * 0.09;
  for (const token of layout.tokens) {
    const right = token.anchor === "left" ? token.x + token.width : token.x;
    assert.ok(token.x >= pad - 1);
    assert.ok(right <= 1080 - pad + 1);
  }
});

test("layoutScene throws without a measure function", () => {
  assert.throws(() => layoutScene("Hello", getTheme("aurora"), { width: 1080, height: 1920 }), /measure/);
});

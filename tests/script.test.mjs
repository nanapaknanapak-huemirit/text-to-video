import test from "node:test";
import assert from "node:assert/strict";
import {
  autoDurationForText,
  countWords,
  detectDirection,
  makeScene,
  normalizeNarrationMeta,
  normalizeSceneText,
  normalizeScriptText,
  parseEmphasis,
  parseSceneText,
  parseScript,
  stripEmphasis
} from "../assets/js/script.js";

function idSequence() {
  let next = 0;
  return () => `scene-${(next += 1)}`;
}

test("parseEmphasis marks single and multi-word highlights and drops stars", () => {
  assert.deepEqual(parseEmphasis("Make *every word* count."), [
    { text: "Make", accent: false },
    { text: "every", accent: true },
    { text: "word", accent: true },
    { text: "count.", accent: false }
  ]);
  assert.deepEqual(parseEmphasis("*Hello*, world"), [
    { text: "Hello,", accent: true },
    { text: "world", accent: false }
  ]);
  assert.deepEqual(parseEmphasis("*glow forever"), [
    { text: "glow", accent: true },
    { text: "forever", accent: true }
  ]);
  assert.equal(stripEmphasis("A *bright* idea."), "A bright idea.");
  assert.equal(countWords("One *two three* four"), 4);
});

test("parseSceneText detects direction and returns clean display text", () => {
  const rtl = parseSceneText("*שלום* עולם");
  assert.equal(rtl.direction, "rtl");
  assert.equal(rtl.text, "שלום עולם");
  assert.equal(rtl.words.length, 2);
  assert.equal(rtl.words[0].accent, true);

  assert.equal(parseSceneText("Hello שלום").direction, "ltr");
  assert.equal(parseSceneText("123 — שלום").direction, "rtl");
  assert.equal(parseSceneText("... 123").direction, "ltr");
  assert.equal(detectDirection("مرحبا بالعالم"), "rtl");
});

test("normalize helpers collapse whitespace and keep script paragraphs", () => {
  assert.equal(normalizeScriptText("\uFEFFOne   two\r\n\r\n\r\nThree  four  \r\n"), "One two\n\nThree four");
  assert.equal(normalizeSceneText("  one\n\n two   three  "), "one two three");
  assert.equal(normalizeSceneText("x".repeat(900)).length, 600);
});

test("parseScript splits explicit blank-line scenes and keeps ids from the factory", () => {
  const scenes = parseScript("First line.\n\nSecond *scene* here.\n\nThird.", { idFactory: idSequence() });
  assert.deepEqual(scenes.map((scene) => scene.id), ["scene-1", "scene-2", "scene-3"]);
  assert.deepEqual(scenes.map((scene) => scene.text), ["First line.", "Second *scene* here.", "Third."]);
  assert.ok(scenes.every((scene) => scene.durationMode === "auto" && scene.animation === "auto" && scene.narration === null));
  assert.deepEqual(parseScript("   \n\n  "), []);
});

test("parseScript auto-splits a long single block into readable scenes without losing words", () => {
  const sentences = [
    "This is sentence number one with a few extra words.",
    "This is sentence number two with a few extra words.",
    "This is sentence number three with a few extra words.",
    "This is sentence number four with a few extra words.",
    "This is sentence number five with a few extra words.",
    "This is sentence number six with a few extra words."
  ];
  const script = sentences.join(" ");
  const scenes = parseScript(script, { idFactory: idSequence() });
  assert.ok(scenes.length > 1);
  assert.equal(scenes.map((scene) => scene.text).join(" "), script);
  for (const scene of scenes) assert.ok(countWords(scene.text) <= 16);
  assert.equal(new Set(scenes.map((scene) => scene.id)).size, scenes.length);
});

test("parseScript splits an overlong sentence at clauses or words and leaves a short single block alone", () => {
  const short = parseScript("Just one short scene.", { idFactory: idSequence() });
  assert.equal(short.length, 1);
  assert.equal(short[0].text, "Just one short scene.");

  const longSentence = Array.from({ length: 40 }, (_, index) => `word${index + 1}`).join(" ");
  const scenes = parseScript(`${longSentence}.`, { idFactory: idSequence() });
  assert.ok(scenes.length >= 3);
  assert.ok(scenes.every((scene) => countWords(scene.text) <= 16));
  assert.equal(scenes.map((scene) => scene.text).join(" "), `${longSentence}.`);
});

test("parseScript rebalances more than forty scenes down to the scene limit", () => {
  const blocks = Array.from({ length: 60 }, (_, index) => `Scene number ${index + 1}.`);
  const scenes = parseScript(blocks.join("\n\n"), { idFactory: idSequence() });
  assert.equal(scenes.length, 40);
  assert.equal(scenes.map((scene) => scene.text).join(" "), blocks.join(" "));
  assert.equal(new Set(scenes.map((scene) => scene.id)).size, 40);
});

test("parseScript enforces the script character limit", () => {
  const text = Array.from({ length: 120 }, (_, index) => `Line ${index + 1}.`).join(" ");
  const scenes = parseScript(text, { idFactory: idSequence() });
  assert.ok(scenes.length <= 40);
  assert.ok(scenes.every((scene) => scene.text.length <= 600));
});

test("autoDurationForText is deterministic and bounded", () => {
  assert.equal(autoDurationForText(""), 2.4);
  assert.equal(autoDurationForText("Hello."), 2.2);
  const medium = autoDurationForText("A calm line with exactly eight words here.");
  assert.ok(medium > 2.2 && medium < 12);
  assert.equal(medium, autoDurationForText("A calm line with exactly eight words here."));
  const long = autoDurationForText(Array.from({ length: 80 }, (_, index) => `word${index}`).join(" "));
  assert.equal(long, 12);
});

test("makeScene clamps fixed duration, validates animation and narration metadata", () => {
  const scene = makeScene("  Hello   there.  ", {
    id: "s1",
    durationMode: "fixed",
    duration: 999,
    animation: "pop",
    narration: { name: "  My take  ", duration: 999 }
  });
  assert.equal(scene.id, "s1");
  assert.equal(scene.text, "Hello there.");
  assert.equal(scene.durationMode, "fixed");
  assert.equal(scene.duration, 20);
  assert.equal(scene.animation, "pop");
  assert.deepEqual(scene.narration, { name: "My take", duration: 30.2 });

  const fallback = makeScene("Hi", { durationMode: "fixed", duration: 0, animation: "unknown", narration: { duration: -1 } });
  assert.equal(fallback.duration, 1);
  assert.equal(fallback.animation, "auto");
  assert.equal(fallback.narration, null);
  assert.equal(normalizeNarrationMeta(null), null);
  assert.equal(normalizeNarrationMeta({ duration: 2.34567, name: "" }).duration, 2.35);
});

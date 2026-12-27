import test from "node:test";
import assert from "node:assert/strict";
import {
  countNarratedScenes,
  createDefaultProject,
  normalizeProject,
  serializeProject,
  slugify,
  updateSceneText
} from "../assets/js/state.js";
import { SAMPLE_SCRIPTS } from "../assets/js/samples.js";
import { parseScript } from "../assets/js/script.js";

test("createDefaultProject builds the sample film with safe defaults", () => {
  const project = createDefaultProject();
  assert.equal(project.version, 1);
  assert.equal(project.theme, "aurora");
  assert.equal(project.ratio, "9:16");
  assert.equal(project.seed, 7);
  assert.equal(project.music.mood, "warm");
  assert.equal(project.music.volume, 0.42);
  assert.equal(project.voiceVolume, 1);
  assert.equal(project.title, SAMPLE_SCRIPTS[0].title);
  assert.equal(project.script, SAMPLE_SCRIPTS[0].text);
  assert.equal(project.scenes.length, parseScript(SAMPLE_SCRIPTS[0].text).length);
  assert.ok(project.scenes.length >= 4);
});

test("normalizeProject falls back safely for invalid or missing values", () => {
  const project = normalizeProject({
    version: 1,
    title: "  My film  ",
    script: "Hello there.",
    ratio: "4:3",
    theme: "not-a-theme",
    seed: "nope",
    music: { mood: "polka", volume: 9 },
    voiceVolume: -4
  });
  assert.equal(project.title, "My film");
  assert.equal(project.script, "Hello there.");
  assert.equal(project.ratio, "9:16");
  assert.equal(project.theme, "aurora");
  assert.equal(project.seed, 7);
  assert.equal(project.music.mood, "warm");
  assert.equal(project.music.volume, 1);
  assert.equal(project.voiceVolume, 0);
  assert.equal(project.scenes.length, 1);
  assert.equal(project.scenes[0].text, "Hello there.");
});

test("normalizeProject uses the sample defaults for non-object input", () => {
  for (const input of [null, undefined, 5, "text", []]) {
    const project = normalizeProject(input);
    assert.equal(project.script, SAMPLE_SCRIPTS[0].text);
    assert.ok(project.scenes.length >= 4);
  }
});

test("normalizeProject preserves an intentionally empty storyboard", () => {
  const project = normalizeProject({ version: 1, script: "", title: "", scenes: [] });
  assert.deepEqual(project.scenes, []);
  assert.equal(project.script, "");
  assert.equal(project.title, "");
});

test("normalizeProject sanitizes scenes, deduplicates ids and keeps narration metadata", () => {
  const project = normalizeProject({
    version: 1,
    script: "One.",
    scenes: [
      { id: "same", text: "First *scene*", durationMode: "fixed", duration: 100, animation: "pop", narration: { name: "Take", duration: 3 } },
      { id: "same", text: "Second scene", durationMode: "weird", duration: -9, animation: "spin", narration: "nope" },
      "Third scene",
      { id: "kept", text: "Fourth" }
    ]
  });
  assert.equal(project.scenes.length, 4);
  assert.equal(new Set(project.scenes.map((scene) => scene.id)).size, 4);
  assert.equal(project.scenes[0].id, "same");
  assert.equal(project.scenes[0].duration, 20);
  assert.deepEqual(project.scenes[0].narration, { name: "Take", duration: 3 });
  assert.equal(project.scenes[1].durationMode, "auto");
  assert.equal(project.scenes[1].animation, "auto");
  assert.equal(project.scenes[1].narration, null);
  assert.notEqual(project.scenes[1].id, "same");
  assert.equal(project.scenes[2].text, "Third scene");
  assert.equal(project.scenes[3].id, "kept");
});

test("normalizeProject limits scenes, script length and scene text length", () => {
  const scenes = Array.from({ length: 60 }, (_, index) => ({ id: `s${index}`, text: `Scene ${index}` }));
  const project = normalizeProject({ version: 1, script: "x".repeat(9000), scenes: [{ text: "y".repeat(1200) }].concat(scenes) });
  assert.equal(project.script.length, 4000);
  assert.equal(project.scenes.length, 40);
  assert.equal(project.scenes[0].text.length, 600);
});

test("serializeProject round-trips a valid project", () => {
  const project = createDefaultProject();
  project.scenes[0].narration = { name: "Take 1", duration: 2.5 };
  const restored = normalizeProject(JSON.parse(serializeProject(project)));
  assert.deepEqual(restored, project);
});

test("updateSceneText normalizes text and ignores unknown ids", () => {
  const project = createDefaultProject();
  const id = project.scenes[0].id;
  const scene = updateSceneText(project, id, "  A   new\nline  ");
  assert.equal(scene.text, "A new line");
  assert.equal(updateSceneText(project, "missing", "x"), null);
});

test("slugify creates safe file names for any title", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
  assert.equal(slugify("  Café déjà vu  "), "cafe-deja-vu");
  assert.equal(slugify("שלום עולם"), "film");
  assert.equal(slugify(""), "film");
  assert.equal(slugify(undefined), "film");
  assert.ok(slugify("a".repeat(200)).length <= 40);
});

test("countNarratedScenes counts only scenes with narration metadata", () => {
  const project = createDefaultProject();
  assert.equal(countNarratedScenes(project), 0);
  project.scenes[0].narration = { name: "Take 1", duration: 2 };
  assert.equal(countNarratedScenes(project), 1);
});
